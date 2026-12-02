import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createEvoCanvasServer } from "../com.github.copilot/extensions/copilot-evo/canvas-server.mjs";

function writeObservedSession(sessionStateDir, sessionId, events) {
  const dir = path.join(sessionStateDir, sessionId);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "workspace.yaml"),
    `id: ${sessionId}\nrepository: acme/web-app\n`,
    "utf8"
  );
  fs.writeFileSync(
    path.join(dir, "events.jsonl"),
    `${events.map((e) => JSON.stringify(e)).join("\n")}\n`,
    "utf8"
  );
}

function createBareSharedRemote(tmpRoot) {
  const remoteDir = path.join(tmpRoot, "remote-shared.git");
  const seedDir = path.join(tmpRoot, "seed-shared");
  fs.mkdirSync(remoteDir, { recursive: true });
  fs.mkdirSync(seedDir, { recursive: true });
  execFileSync("git", ["init", "--bare", remoteDir], { stdio: "pipe" });
  execFileSync("git", ["clone", remoteDir, seedDir], { stdio: "pipe" });
  execFileSync("git", ["-C", seedDir, "config", "user.email", "test@example.com"], { stdio: "pipe" });
  execFileSync("git", ["-C", seedDir, "config", "user.name", "Test User"], { stdio: "pipe" });
  fs.writeFileSync(path.join(seedDir, "README.md"), "# Team Guidance\n", "utf8");
  execFileSync("git", ["-C", seedDir, "add", "."], { stdio: "pipe" });
  execFileSync("git", ["-C", seedDir, "commit", "-m", "init"], { stdio: "pipe" });
  execFileSync("git", ["-C", seedDir, "push", "origin", "HEAD"], { stdio: "pipe" });
  return remoteDir;
}

test("v2 evo canvas server serves two-view UI, enforces security, and supports share, user graduation, and session launches", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "copilot-evo-v2-canvas-"));
  const copilotHome = path.join(tmpRoot, ".copilot");
  const evoHome = path.join(copilotHome, "evo");
  const sessionStateDir = path.join(copilotHome, "session-state");
  const remoteDir = createBareSharedRemote(tmpRoot);

  writeObservedSession(sessionStateDir, "sess-canvas-1", [
    {
      type: "tool.execution_start",
      timestamp: "2026-04-10T10:00:00Z",
      data: {
        toolCallId: "tc-user-1",
        toolName: "store_memory",
        arguments: {
          scope: "user",
          subject: "markdown formatting",
          fact: "Do not hard-wrap lines in Markdown documentation.",
          reason: "Prevents noisy line diffs.",
          citations: 'User input: "never hard-wrap markdown"',
        },
      },
    },
    {
      type: "tool.execution_complete",
      timestamp: "2026-04-10T10:00:01Z",
      data: { toolCallId: "tc-user-1", success: true },
    },
    {
      type: "tool.execution_start",
      timestamp: "2026-04-10T10:00:02Z",
      data: {
        toolCallId: "tc-repo-1",
        toolName: "store_memory",
        arguments: {
          scope: "repository",
          subject: "test command",
          fact: "Run npm test -- --run before pushing changes.",
          reason: "Prevents watch-mode hangs in CI.",
          citations: "package.json:10",
        },
      },
    },
    {
      type: "tool.execution_complete",
      timestamp: "2026-04-10T10:00:03Z",
      data: { toolCallId: "tc-repo-1", success: true },
    },
  ]);

  const mineLaunches = [];
  const userGradLaunches = [];
  const repoGradLaunches = [];
  const shareLaunches = [];
  const server = createEvoCanvasServer({
    evoHome,
    copilotHome,
    sessionStateDir,
    getCurrentRepo: () => "acme/web-app",
    onMineRequest: async (payload) => mineLaunches.push(payload),
    onUserGraduateRequest: async (payload) => userGradLaunches.push(payload),
    onRepoGraduateRequest: async (payload) => repoGradLaunches.push(payload),
    onShareLaunchRequest: async (payload) => shareLaunches.push(payload),
    idleCloseDelayMs: 0,
  });

  try {
    const openResult = await server.openInstance({
      instanceId: "v2-panel-1",
      input: { tab: "memories", scope: "all" },
    });
    assert.ok(openResult.url.startsWith("http://127.0.0.1:"));
    const baseUrl = new URL(openResult.url).origin;

    // 1. HTML + strict CSP + zero inline handlers.
    const htmlRes = await fetch(`${baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    assert.match(htmlRes.headers.get("content-security-policy") || "", /script-src 'self'/);
    const html = await htmlRes.text();
    assert.match(html, /id="tab-memories"/);
    assert.match(html, /id="tab-shared"/);
    assert.doesNotMatch(html, /\sonclick=/i);
    assert.doesNotMatch(html, /<script>[^<]/i);

    // 2. Snapshot contains observed memories and zero legacy store fields.
    const snap = await (await fetch(`${baseUrl}/api/state`)).json();
    assert.equal(snap.counts.memories, 2);
    assert.equal(snap.counts.userMemories, 1);
    assert.equal(snap.counts.repositoryMemories, 1);
    assert.equal(snap.shared.connected, false);
    const userMem = snap.observedMemories.memories.find((m) => m.scope === "user");
    const repoMem = snap.observedMemories.memories.find((m) => m.scope === "repository");
    assert.ok(userMem && repoMem);

    // 3. Token enforcement on mutations.
    const unauth = await fetch(`${baseUrl}/api/shared/sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(unauth.status, 403);

    const { canvasToken } = await (await fetch(`${baseUrl}/api/config`)).json();
    const post = (endpoint, body = {}) =>
      fetch(`${baseUrl}${endpoint}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Evo-Token": canvasToken,
        },
        body: JSON.stringify(body),
      });

    // 4. Connect shared repo, build sanitized draft, enforce confirm gate, publish, edit, remove.
    const connectRes = await post("/api/shared/connect", { repo: remoteDir });
    assert.equal(connectRes.status, 200);
    assert.equal((await connectRes.json()).ok, true);

    const draftRes = await post("/api/shared/draft", {
      memoryId: userMem.id,
      artifactType: "path-scoped-instruction",
      slug: "markdown-wrapping",
      applyTo: "**/*.md",
    });
    assert.equal(draftRes.status, 200);
    const { draft } = await draftRes.json();
    assert.equal(draft.relativePath, "instructions/markdown-wrapping.instructions.md");
    assert.equal(draft.hasLeaks, false);

    // Without confirm: true, publish must fail.
    const unconfirmedPub = await post("/api/shared/publish", {
      relativePath: draft.relativePath,
      content: draft.content,
      confirm: false,
    });
    assert.equal(unconfirmedPub.status, 400);

    const confirmedPub = await post("/api/shared/publish", {
      relativePath: draft.relativePath,
      content: draft.content,
      commitMessage: "test: publish markdown wrapping",
      confirm: true,
    });
    assert.equal(confirmedPub.status, 200);

    const afterPubSnap = await (await fetch(`${baseUrl}/api/state`)).json();
    assert.equal(afterPubSnap.counts.shared, 1);

    const updateRes = await post("/api/shared/update", {
      relativePath: draft.relativePath,
      content: `${draft.content}\nExtra guidance line.\n`,
      commitMessage: "test: update markdown wrapping",
      confirm: true,
    });
    assert.equal(updateRes.status, 200);

    const removeRes = await post("/api/shared/remove", {
      relativePath: draft.relativePath,
      commitMessage: "test: remove markdown wrapping",
      confirm: true,
    });
    assert.equal(removeRes.status, 200);
    assert.equal((await (await fetch(`${baseUrl}/api/state`)).json()).counts.shared, 0);

    // 5. Local user graduation (Path 4a): plan + apply.
    const uPlanRes = await post("/api/graduate/user-plan", {
      memoryId: userMem.id,
      targetType: "copilot-instructions",
    });
    assert.equal(uPlanRes.status, 200);
    const uPlan = await uPlanRes.json();
    assert.equal(uPlan.ok, true);

    const uApplyRes = await post("/api/graduate/user-apply", {
      memoryId: userMem.id,
      targetType: "copilot-instructions",
      confirm: true,
    });
    assert.equal(uApplyRes.status, 200);
    assert.ok(fs.existsSync(path.join(copilotHome, "copilot-instructions.md")));

    // 6. Dedicated session launch bridges (mining + repo PR graduation).
    const mineRes = await post("/api/mine/launch", { mode: "now", days: 14, repo: "acme/web-app" });
    assert.equal(mineRes.status, 200);
    assert.equal(mineLaunches.length, 1);
    assert.equal(mineLaunches[0].days, 14);

    const userGradRes = await post("/api/graduate/user-launch", {
      id: userMem.id,
      userNotes: "Turn into a short bullet in my markdown instructions",
    });
    assert.equal(userGradRes.status, 200);
    assert.equal(userGradLaunches.length, 1);
    assert.equal(userGradLaunches[0].memory.id, userMem.id);
    assert.equal(userGradLaunches[0].userNotes, "Turn into a short bullet in my markdown instructions");

    const repoGradRes = await post("/api/graduate/repo-launch", {
      sourceType: "repository-memory",
      id: repoMem.id,
      userNotes: "Scope to package.json scripts",
    });
    assert.equal(repoGradRes.status, 200);
    assert.equal(repoGradLaunches.length, 1);
    assert.equal(repoGradLaunches[0].item.id, repoMem.id);
    assert.equal(repoGradLaunches[0].userNotes, "Scope to package.json scripts");

    const shareLaunchRes = await post("/api/shared/launch", {
      id: userMem.id,
      userNotes: "Generalize for all team markdown repos",
    });
    assert.equal(shareLaunchRes.status, 200);
    assert.equal(shareLaunches.length, 1);
    assert.equal(shareLaunches[0].memory.id, userMem.id);
    assert.equal(shareLaunches[0].userNotes, "Generalize for all team markdown repos");
  } finally {
    await server.closeInstance({ instanceId: "v2-panel-1" });
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("v2 evo canvas server allows cross-site GET, blocks cross-site POST, and reuses port across rapid reopen", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "copilot-evo-v2-resilience-"));
  const copilotHome = path.join(tmpRoot, ".copilot");
  const evoHome = path.join(copilotHome, "evo");
  const sessionStateDir = path.join(copilotHome, "session-state");
  const server = createEvoCanvasServer({
    evoHome,
    copilotHome,
    sessionStateDir,
    idleCloseDelayMs: 500,
  });

  try {
    const first = await server.openInstance({ instanceId: "panel-a" });
    const baseUrl = new URL(first.url).origin;

    assert.equal((await fetch(`${baseUrl}/api/health`)).status, 200);
    assert.equal(
      (await fetch(`${baseUrl}/app.js`, { headers: { "Sec-Fetch-Site": "cross-site" } })).status,
      200
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/state`, { headers: { "Sec-Fetch-Site": "cross-site" } })).status,
      200
    );

    const { canvasToken } = await (await fetch(`${baseUrl}/api/config`)).json();
    const crossPost = await fetch(`${baseUrl}/api/shared/sync`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Evo-Token": canvasToken,
        "Sec-Fetch-Site": "cross-site",
      },
      body: JSON.stringify({}),
    });
    assert.equal(crossPost.status, 403);

    await server.closeInstance({ instanceId: "panel-a" });
    const second = await server.openInstance({ instanceId: "panel-b" });
    assert.equal(new URL(second.url).origin, baseUrl);
  } finally {
    await server.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
