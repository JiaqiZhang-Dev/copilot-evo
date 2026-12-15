import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createEvoCanvasServer } from "../com.github.copilot/extensions/copilot-evo/canvas-server.mjs";
import { buildDedicatedLocalSharePrompt } from "../com.github.copilot/extensions/copilot-evo/graduation.mjs";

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

test("v2 evo canvas server lists personal local instructions/skills, excludes shared-managed items, and supports edit/share/delete", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "copilot-evo-v2-local-"));
  const copilotHome = path.join(tmpRoot, ".copilot");
  const evoHome = path.join(copilotHome, "evo");
  const sessionStateDir = path.join(copilotHome, "session-state");
  const remoteDir = createBareSharedRemote(tmpRoot);

  // Seed personal ~/.copilot/ instructions and skills.
  fs.mkdirSync(path.join(copilotHome, "instructions", "evo-shared"), { recursive: true });
  fs.mkdirSync(path.join(copilotHome, "skills", "my-local-skill", "references"), { recursive: true });
  fs.mkdirSync(path.join(copilotHome, "skills", "synced-team-skill"), { recursive: true });
  fs.mkdirSync(evoHome, { recursive: true });

  fs.writeFileSync(path.join(copilotHome, "copilot-instructions.md"), "# Always-on Rules\n\nKeep diffs small.\n", "utf8");
  fs.writeFileSync(
    path.join(copilotHome, "instructions", "npm-registry.instructions.md"),
    "---\ndescription: \"Retry Azure SDK npm registry on 401\"\napplyTo: \"**/package.json\"\n---\n\n# NPM Registry\n\nRetry with localauth disabled.\n",
    "utf8"
  );
  // Evo-managed shared instruction should NOT appear in Local.
  fs.writeFileSync(
    path.join(copilotHome, "instructions", "evo-shared", "team-rule.instructions.md"),
    "# Team Rule\n\nManaged by shared sync.\n",
    "utf8"
  );
  fs.writeFileSync(
    path.join(copilotHome, "skills", "my-local-skill", "SKILL.md"),
    "---\nname: my-local-skill\ndescription: \"Personal release workflow\"\n---\n\n# My Local Skill\n\nRun checks first.\n",
    "utf8"
  );
  fs.writeFileSync(
    path.join(copilotHome, "skills", "my-local-skill", "references", "checklist.md"),
    "- Verify changelog\n",
    "utf8"
  );
  // Managed shared skill tracked in shared-manifest.json should NOT appear in Local or be deletable via /api/local/delete.
  fs.writeFileSync(
    path.join(copilotHome, "skills", "synced-team-skill", "SKILL.md"),
    "---\nname: synced-team-skill\ndescription: \"Synced from team\"\n---\n\n# Synced\n",
    "utf8"
  );
  fs.writeFileSync(
    path.join(evoHome, "shared-manifest.json"),
    JSON.stringify({ version: 1, managedInstructions: [], managedSkills: ["synced-team-skill"], conflicts: [] }),
    "utf8"
  );

  const localEditLaunches = [];
  const localShareLaunches = [];
  const server = createEvoCanvasServer({
    evoHome,
    copilotHome,
    sessionStateDir,
    onLocalEditLaunchRequest: async (payload) => localEditLaunches.push(payload),
    onLocalShareLaunchRequest: async (payload) => localShareLaunches.push(payload),
    idleCloseDelayMs: 0,
  });

  try {
    const openResult = await server.openInstance({ instanceId: "local-panel-1", input: { tab: "local" } });
    const baseUrl = new URL(openResult.url).origin;
    const html = await (await fetch(`${baseUrl}/`)).text();
    assert.match(html, /id="tab-local"/);

    const { canvasToken } = await (await fetch(`${baseUrl}/api/config`)).json();
    const post = (urlPath, payload) =>
      fetch(`${baseUrl}${urlPath}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Evo-Token": canvasToken },
        body: JSON.stringify(payload),
      });

    const snap = await (await fetch(`${baseUrl}/api/state`)).json();
    assert.equal(snap.viewState.tab, "local");
    assert.equal(snap.counts.local, 3);
    const relPaths = snap.localAssets.map((a) => a.relativePath).sort();
    assert.deepEqual(relPaths, [
      "copilot-instructions.md",
      "instructions/npm-registry.instructions.md",
      "skills/my-local-skill/SKILL.md",
    ]);
    const localSkill = snap.localAssets.find((a) => a.relativePath === "skills/my-local-skill/SKILL.md");
    assert.equal(localSkill.references?.length, 1);
    assert.equal(localSkill.references[0].relativePath, "references/checklist.md");

    // Edit launch works.
    const editRes = await post("/api/local/edit-launch", {
      relativePath: "instructions/npm-registry.instructions.md",
      userNotes: "Add pnpm note",
    });
    assert.equal(editRes.status, 200);
    assert.equal(localEditLaunches.length, 1);
    assert.equal(localEditLaunches[0].asset.relativePath, "instructions/npm-registry.instructions.md");
    assert.equal(localEditLaunches[0].userNotes, "Add pnpm note");

    // Share launch rejects when shared repo not connected, then succeeds once connected.
    const shareUnconnected = await post("/api/local/share-launch", {
      relativePath: "instructions/npm-registry.instructions.md",
    });
    assert.equal(shareUnconnected.status, 400);

    const connectRes = await post("/api/shared/connect", { repo: remoteDir });
    assert.equal(connectRes.status, 200);
    // Re-seed synced-team-skill and manifest entry after connect reconciled against the empty remote.
    fs.mkdirSync(path.join(copilotHome, "skills", "synced-team-skill"), { recursive: true });
    fs.writeFileSync(
      path.join(copilotHome, "skills", "synced-team-skill", "SKILL.md"),
      "---\nname: synced-team-skill\ndescription: \"Synced from team\"\n---\n\n# Synced\n",
      "utf8"
    );
    fs.writeFileSync(
      path.join(evoHome, "shared-manifest.json"),
      JSON.stringify({ version: 1, managedInstructions: [], managedSkills: ["synced-team-skill"], conflicts: [] }),
      "utf8"
    );

    const shareConnected = await post("/api/local/share-launch", {
      relativePath: "skills/my-local-skill/SKILL.md",
      userNotes: "Share with team",
    });
    assert.equal(shareConnected.status, 200);
    assert.equal(localShareLaunches.length, 1);
    assert.equal(localShareLaunches[0].asset.relativePath, "skills/my-local-skill/SKILL.md");

    // Direct in-Canvas share draft for local instruction and local skill (with references) works and publishes.
    fs.writeFileSync(path.join(copilotHome, "skills", "my-local-skill", "references", ".hidden.md"), "skip\n", "utf8");
    const localInstrDraftRes = await post("/api/shared/draft", {
      localRelativePath: "instructions/npm-registry.instructions.md",
      applyTo: "**/*.ts",
    });
    assert.equal(localInstrDraftRes.status, 200);
    const localInstrDraft = (await localInstrDraftRes.json()).draft;
    assert.equal(localInstrDraft.artifactType, "path-scoped-instruction");
    assert.equal(localInstrDraft.relativePath, "instructions/npm-registry.instructions.md");
    assert.equal(localInstrDraft.applyTo, "**/*.ts");
    assert.match(localInstrDraft.content, /applyTo:\s*"\*\*\/\*\.ts"/);
    assert.match(localInstrDraft.content, /Retry with localauth disabled/);
    assert.equal(localInstrDraft.alreadyExists, false);

    const localSkillDraftRes = await post("/api/shared/draft", {
      localRelativePath: "skills/my-local-skill/SKILL.md",
    });
    assert.equal(localSkillDraftRes.status, 200);
    const localSkillDraft = (await localSkillDraftRes.json()).draft;
    assert.equal(localSkillDraft.artifactType, "cross-repo-skill");
    assert.equal(localSkillDraft.relativePath, "skills/my-local-skill/SKILL.md");
    assert.equal(localSkillDraft.extraFiles.length, 1);
    assert.equal(localSkillDraft.extraFiles[0].relativePath, "skills/my-local-skill/references/checklist.md");

    // Publishing directly persists to shared repo, and a subsequent draft flags alreadyExists.
    const pubRes = await post("/api/shared/publish", {
      relativePath: localInstrDraft.relativePath,
      content: localInstrDraft.content,
      commitMessage: "copilot-evo: share npm-registry",
      confirm: true,
    });
    assert.equal(pubRes.status, 200);
    const redraftRes = await post("/api/shared/draft", {
      localRelativePath: "instructions/npm-registry.instructions.md",
    });
    assert.equal(redraftRes.status, 200);
    const redraft = (await redraftRes.json()).draft;
    assert.equal(redraft.alreadyExists, true);
    assert.ok(redraft.warnings.some((w) => w.includes("already exists")));

    // Re-seed synced-team-skill and manifest entry after publish reconciled against remote.
    fs.mkdirSync(path.join(copilotHome, "skills", "synced-team-skill"), { recursive: true });
    fs.writeFileSync(
      path.join(copilotHome, "skills", "synced-team-skill", "SKILL.md"),
      "---\nname: synced-team-skill\ndescription: \"Synced from team\"\n---\n\n# Synced\n",
      "utf8"
    );
    fs.writeFileSync(
      path.join(evoHome, "shared-manifest.json"),
      JSON.stringify({ version: 1, managedInstructions: [], managedSkills: ["synced-team-skill"], conflicts: [] }),
      "utf8"
    );

    // Delete requires boolean confirm === true, blocks traversal, symlinks & managed shared skills, and removes valid local files.
    const noConfirm = await post("/api/local/delete", { relativePath: "instructions/npm-registry.instructions.md" });
    assert.equal(noConfirm.status, 400);

    for (const badConfirm of ["false", 1, {}]) {
      const badConfirmRes = await post("/api/local/delete", {
        relativePath: "instructions/npm-registry.instructions.md",
        confirm: badConfirm,
      });
      assert.equal(badConfirmRes.status, 400);
    }

    const traversal = await post("/api/local/delete", { relativePath: "../outside.md", confirm: true });
    assert.equal(traversal.status, 400);

    // Symlinked skill directory pointing outside Copilot home must be rejected without touching the external target.
    const externalSkillDir = path.join(tmpRoot, "external-skill");
    fs.mkdirSync(externalSkillDir, { recursive: true });
    fs.writeFileSync(path.join(externalSkillDir, "SKILL.md"), "# External\n", "utf8");
    const symlinkType = process.platform === "win32" ? "junction" : "dir";
    fs.symlinkSync(externalSkillDir, path.join(copilotHome, "skills", "linked-skill"), symlinkType);
    const symlinkDel = await post("/api/local/delete", {
      relativePath: "skills/linked-skill/SKILL.md",
      confirm: true,
    });
    assert.equal(symlinkDel.status, 400);
    assert.ok(fs.existsSync(path.join(externalSkillDir, "SKILL.md")));

    // Share prompt must require reading the full file on disk rather than relying on the truncated preview.
    const sharePrompt = buildDedicatedLocalSharePrompt({
      asset: localSkill,
      sharedRepoUrl: "acme/team-guidance",
    });
    assert.ok(sharePrompt.includes(localSkill.filePath));
    assert.ok(sharePrompt.includes("Read the complete file"));

    const managedDel = await post("/api/local/delete", {
      relativePath: "skills/synced-team-skill/SKILL.md",
      confirm: true,
    });
    assert.equal(managedDel.status, 400);
    assert.ok(fs.existsSync(path.join(copilotHome, "skills", "synced-team-skill", "SKILL.md")));

    // Case-variant path must also be blocked on case-insensitive filesystems.
    const managedCaseDel = await post("/api/local/delete", {
      relativePath: "skills/SYNCED-TEAM-SKILL/SKILL.md",
      confirm: true,
    });
    assert.equal(managedCaseDel.status, 400);
    assert.ok(fs.existsSync(path.join(copilotHome, "skills", "synced-team-skill", "SKILL.md")));

    // Publishing a shared instruction with the same filename must NOT hide the personal instruction in Local.
    const pubSameName = await post("/api/shared/publish", {
      relativePath: "instructions/npm-registry.instructions.md",
      content: "---\ndescription: \"Team npm registry rule\"\napplyTo: \"**/package.json\"\n---\n\n# Team NPM\n\nUse team registry.\n",
      commitMessage: "add team npm rule",
      confirm: true,
    });
    assert.equal(pubSameName.status, 200);
    const snapWithSharedSameName = await (await fetch(`${baseUrl}/api/state`)).json();
    assert.ok(
      snapWithSharedSameName.localAssets.some((a) => a.relativePath === "instructions/npm-registry.instructions.md"),
      "Personal instruction sharing a filename with a shared instruction should remain visible in Local"
    );

    const delInst = await post("/api/local/delete", {
      relativePath: "instructions/npm-registry.instructions.md",
      confirm: true,
    });
    assert.equal(delInst.status, 200);
    assert.equal(fs.existsSync(path.join(copilotHome, "instructions", "npm-registry.instructions.md")), false);

    const delSkill = await post("/api/local/delete", {
      relativePath: "skills/my-local-skill/SKILL.md",
      confirm: true,
    });
    assert.equal(delSkill.status, 200);
    assert.equal(fs.existsSync(path.join(copilotHome, "skills", "my-local-skill")), false);

    const afterSnap = await (await fetch(`${baseUrl}/api/state`)).json();
    assert.equal(afterSnap.counts.local, 1);
  } finally {
    await server.closeInstance({ instanceId: "local-panel-1" });
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("canvas server syncs cloud user memories and live-watches session-state logs over SSE", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "copilot-evo-canvas-cloud-"));
  const copilotHome = path.join(tmpRoot, ".copilot");
  const evoHome = path.join(copilotHome, "evo");
  const sessionStateDir = path.join(copilotHome, "session-state");
  fs.mkdirSync(path.join(sessionStateDir, "sess-watch-1"), { recursive: true });
  fs.writeFileSync(path.join(sessionStateDir, "sess-watch-1", "workspace.yaml"), "repository: acme/other-repo\n", "utf8");

  const server = createEvoCanvasServer({
    evoHome,
    copilotHome,
    sessionStateDir,
    enableCloudMemorySync: true,
    cloudMemoryAuthToken: "mock-token",
    cloudMemoryFetch: async (url) => {
      if (url.includes("/user/recent")) {
        return {
          ok: true,
          status: 200,
          json: async () => [
            {
              id: "cloud-mem-1",
              subject: "cloud rule",
              fact: "Keep PR summaries concise and scannable.",
              citations: ['User input: "keep PR summaries concise"'],
              reason: "Matches reviewer expectations.",
              source: { interactionId: "3adbf0ae-0000-0000-0000-000000000001" },
              scope: "user",
            },
          ],
        };
      }
      if (url.includes("/acme/other-repo/recent")) {
        return {
          ok: true,
          status: 200,
          json: async () => [
            {
              id: "cloud-other-repo-1",
              subject: "mined repo rule",
              fact: "Use pnpm test in acme/other-repo.",
              scope: "repository",
            },
          ],
        };
      }
      if (url.includes("/acme/on-demand-repo/recent")) {
        return {
          ok: true,
          status: 200,
          json: async () => [
            {
              id: "cloud-ondemand-1",
              subject: "on-demand rule",
              fact: "Loaded via /api/state?repo= query.",
              scope: "repository",
            },
          ],
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    },
    idleCloseDelayMs: 0,
  });

  try {
    const openResult = await server.openInstance({ instanceId: "cloud-panel-1", input: {} });
    const baseUrl = new URL(openResult.url).origin;
    const { canvasToken } = await (await fetch(`${baseUrl}/api/config`)).json();

    // Wait briefly for the non-blocking startup cloud sync to finish.
    let snap = null;
    for (let i = 0; i < 20; i += 1) {
      snap = await (await fetch(`${baseUrl}/api/state`)).json();
      if (snap.observedMemories?.cloud?.userSynced && snap.observedMemories?.cloud?.syncedRepos?.includes("acme/other-repo")) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.equal(snap.observedMemories?.cloud?.userSynced, true);
    assert.equal(snap.observedMemories?.cloud?.syncedRepos?.includes("acme/other-repo"), true);
    assert.equal(
      snap.observedMemories.memories.some((m) => m.repository === "acme/other-repo" && m.subject === "mined repo rule"),
      true,
      "known workspace.yaml repository memories should sync automatically into /api/state"
    );
    const cloudMem = snap.observedMemories.memories.find((m) => m.subject === "cloud rule");
    assert.ok(cloudMem, "cloud-only user memory should be visible in /api/state");

    // Passing ?repo= triggers on-demand cloud sync for a repository outside the startup list.
    for (let i = 0; i < 20; i += 1) {
      const onDemandSnap = await (await fetch(`${baseUrl}/api/state?repo=acme%2Fon-demand-repo`)).json();
      if (onDemandSnap.observedMemories?.memories?.some((m) => m.repository === "acme/on-demand-repo")) {
        snap = onDemandSnap;
        break;
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.equal(
      snap.observedMemories.memories.some((m) => m.repository === "acme/on-demand-repo" && m.subject === "on-demand rule"),
      true,
      "on-demand ?repo= query should sync and expose that repository's cloud memories"
    );

    // Cloud-only memory can be drafted for sharing via /api/shared/draft using its ID.
    const draftRes = await fetch(`${baseUrl}/api/shared/draft`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Evo-Token": canvasToken },
      body: JSON.stringify({ memoryId: cloudMem.id }),
    });
    assert.equal(draftRes.status, 200);
    const draftJson = await draftRes.json();
    assert.equal(draftJson.ok, true);
    assert.match(draftJson.draft.content, /Keep PR summaries concise/);

    // Subscribe to SSE /api/events and verify writing a new local events.jsonl triggers a live update.
    const ac = new AbortController();
    const sseRes = await fetch(`${baseUrl}/api/events`, { signal: ac.signal });
    const reader = sseRes.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const readUntil = async (needle, timeoutMs = 4000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (buffer.includes(needle)) return true;
        const remaining = Math.max(10, deadline - Date.now());
        const chunk = await Promise.race([
          reader.read(),
          new Promise((resolve) => setTimeout(() => resolve({ timeout: true }), remaining)),
        ]);
        if (chunk?.timeout || chunk?.done) break;
        buffer += decoder.decode(chunk.value, { stream: true });
      }
      return buffer.includes(needle);
    };

    assert.equal(await readUntil("event: ready"), true);
    fs.writeFileSync(
      path.join(sessionStateDir, "sess-watch-1", "events.jsonl"),
      `${JSON.stringify({ type: "session.start", timestamp: "2026-12-11T04:00:00.000Z", data: {} })}\n`,
      "utf8"
    );
    assert.equal(await readUntil("session_state_change"), true, "session-state watcher should broadcast SSE update");
    ac.abort();
  } finally {
    await server.closeInstance({ instanceId: "cloud-panel-1" });
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("canvas server non-recursive session-state fallback watches existing and newly created session subdirectories", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "copilot-evo-canvas-subwatch-"));
  const copilotHome = path.join(tmpRoot, ".copilot");
  const evoHome = path.join(copilotHome, "evo");
  const sessionStateDir = path.join(copilotHome, "session-state");
  fs.mkdirSync(path.join(sessionStateDir, "sess-existing"), { recursive: true });

  const server = createEvoCanvasServer({
    evoHome,
    copilotHome,
    sessionStateDir,
    preferRecursiveSessionWatch: false,
    idleCloseDelayMs: 0,
  });

  try {
    const openResult = await server.openInstance({ instanceId: "subwatch-panel-1", input: {} });
    const baseUrl = new URL(openResult.url).origin;
    const html = await (await fetch(`${baseUrl}/`)).text();
    // Default Memories and Shared sort options should be Newest.
    assert.match(html, /id="memories-sort"[^>]*>\s*<option value="newest">Newest<\/option>/);
    assert.match(html, /id="shared-sort"[^>]*>\s*<option value="newest">Newest<\/option>/);

    const ac = new AbortController();
    const sseRes = await fetch(`${baseUrl}/api/events`, { signal: ac.signal });
    const reader = sseRes.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const readUntil = async (needle, timeoutMs = 4000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (buffer.includes(needle)) return true;
        const remaining = Math.max(10, deadline - Date.now());
        const chunk = await Promise.race([
          reader.read(),
          new Promise((resolve) => setTimeout(() => resolve({ timeout: true }), remaining)),
        ]);
        if (chunk?.timeout || chunk?.done) break;
        buffer += decoder.decode(chunk.value, { stream: true });
      }
      return buffer.includes(needle);
    };

    assert.equal(await readUntil("event: ready"), true);
    fs.writeFileSync(
      path.join(sessionStateDir, "sess-existing", "events.jsonl"),
      `${JSON.stringify({ type: "session.start", timestamp: "2026-12-11T05:00:00.000Z", data: {} })}\n`,
      "utf8"
    );
    assert.equal(await readUntil("session_state_change"), true, "fallback subdir watcher should emit SSE on events.jsonl write");

    // Creating a new session folder after startup must attach a subdir watcher and emit SSE on its events.jsonl write.
    buffer = "";
    const newSessDir = path.join(sessionStateDir, "sess-created-after-start");
    fs.mkdirSync(newSessDir, { recursive: true });
    assert.equal(await readUntil("session_state_change"), true, "new session folder should emit SSE and install subdir watcher");
    buffer = "";
    fs.writeFileSync(
      path.join(newSessDir, "events.jsonl"),
      `${JSON.stringify({ type: "session.start", timestamp: "2026-12-11T05:01:00.000Z", data: {} })}\n`,
      "utf8"
    );
    assert.equal(await readUntil("session_state_change"), true, "events.jsonl write inside newly created session dir should emit SSE");

    // External cloud-memories.json inventory updates (e.g. from evo_memories or another process) must also emit SSE.
    fs.writeFileSync(
      path.join(evoHome, "cloud-memories.json"),
      JSON.stringify({
        version: 1,
        user: {
          fetchedAt: "2026-12-11T05:05:00.000Z",
          lastFailedAt: "",
          limit: 200,
          memories: [{ cloudId: "ext-1", scope: "user", subject: "ext", fact: "External sync rule." }],
        },
        repositories: {},
      }),
      "utf8"
    );
    assert.equal(await readUntil("external_change"), true, "external cloud-memories.json inventory update should emit SSE");

    // Timestamp-driven pruning: a local-only save newer than fetchedAt is visible until a newer fetchedAt prunes it and notifies SSE.
    fs.writeFileSync(
      path.join(sessionStateDir, "sess-existing", "events.jsonl"),
      [
        JSON.stringify({
          type: "tool.execution_start",
          timestamp: "2026-12-11T05:06:00.000Z",
          data: {
            toolCallId: "s-temp",
            toolName: "store_memory",
            arguments: { scope: "user", subject: "temp", fact: "Saved and deleted between syncs." },
          },
        }),
        JSON.stringify({
          type: "tool.execution_complete",
          timestamp: "2026-12-11T05:06:01.000Z",
          data: { toolCallId: "s-temp", success: true },
        }),
      ].join("\n") + "\n",
      "utf8"
    );
    const beforePrune = await (await fetch(`${baseUrl}/api/state`)).json();
    assert.equal(
      beforePrune.observedMemories.memories.some((m) => m.subject === "temp"),
      true
    );

    buffer = "";
    fs.writeFileSync(
      path.join(evoHome, "cloud-memories.json"),
      JSON.stringify({
        version: 1,
        user: {
          fetchedAt: "2026-12-11T05:10:00.000Z",
          lastFailedAt: "",
          limit: 200,
          memories: [{ cloudId: "ext-1", scope: "user", subject: "ext", fact: "External sync rule." }],
        },
        repositories: {},
      }),
      "utf8"
    );
    assert.equal(await readUntil("external_change"), true, "timestamp-only fetchedAt update should still emit SSE");
    const afterPrune = await (await fetch(`${baseUrl}/api/state`)).json();
    assert.equal(
      afterPrune.observedMemories.memories.some((m) => m.subject === "temp"),
      false,
      "local-only memory older than updated fetchedAt should be pruned"
    );
    ac.abort();
  } finally {
    await server.closeInstance({ instanceId: "subwatch-panel-1" });
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

