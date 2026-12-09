import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  buildMemoriesImportJsonl,
  countUnminedSessions,
  importMemoriesToCopilot,
  loadMineState,
  markSessionsMined,
  scanSessionsForMining,
  stripRuntimePromptMetadata,
  validateImportCandidate,
} from "../com.github.copilot/extensions/copilot-evo/mining.mjs";

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeJsonl(filePath, events) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, events.map((e) => JSON.stringify(e)).join("\n") + "\n", "utf8");
}

test("scanSessionsForMining tracks incremental turn offsets and skips unchanged sessions", () => {
  const root = makeTempDir("copilot-evo-mine-");
  try {
    const evoHome = path.join(root, "evo");
    const sessionStateDir = path.join(root, "session-state");
    const sessDir = path.join(sessionStateDir, "sess-resumed");
    const eventsPath = path.join(sessDir, "events.jsonl");

    fs.mkdirSync(path.join(sessDir, "checkpoints"), { recursive: true });
    fs.writeFileSync(path.join(sessDir, "workspace.yaml"), "repository: acme/web-app\nbranch: main\n", "utf8");
    fs.writeFileSync(
      path.join(sessDir, "checkpoints", "001-initial.md"),
      "<overview>Configured build pipeline</overview>",
      "utf8"
    );

    const initialEvents = [
      {
        type: "user.message",
        timestamp: "2026-11-18T01:00:00Z",
        data: { content: "<system_reminder>ignored</system_reminder>Always run npm run lint before push." },
      },
      {
        type: "tool.execution_start",
        timestamp: "2026-11-18T01:00:05Z",
        data: { toolCallId: "t1", toolName: "powershell" },
      },
      {
        type: "tool.execution_complete",
        timestamp: "2026-11-18T01:00:10Z",
        data: { toolCallId: "t1", success: false, result: { content: "E401 Unauthorized" } },
      },
      {
        type: "tool.execution_start",
        timestamp: "2026-11-18T01:00:15Z",
        data: { toolCallId: "t2", toolName: "powershell" },
      },
      {
        type: "tool.execution_complete",
        timestamp: "2026-11-18T01:00:20Z",
        data: { toolCallId: "t2", success: true, result: { content: "ok" } },
      },
      {
        type: "user.message",
        timestamp: "2026-11-18T01:05:00Z",
        data: { content: "Looks good, thanks!" },
      },
    ];
    writeJsonl(eventsPath, initialEvents);

    // First scan
    const first = scanSessionsForMining({ evoHome, sessionStateDir, days: 30 });
    assert.equal(first.ok, true);
    assert.equal(first.sessions.length, 1);
    assert.equal(first.sessions[0].repository, "acme/web-app");
    assert.equal(first.sessions[0].totalTurns, 2);
    assert.equal(first.sessions[0].newTurnsScanned, 2);
    assert.equal(first.sessions[0].checkpoints.length, 1);
    assert.equal(first.sessions[0].highSignalTurns.length, 2); // workflow_rule + error_recovery

    markSessionsMined(evoHome, first.watermarks);

    // Second scan on unchanged session -> skipped completely
    const second = scanSessionsForMining({ evoHome, sessionStateDir, days: 30 });
    assert.equal(second.ok, true);
    assert.equal(second.sessions.length, 0);
    assert.equal(second.skippedUnchanged, 1);

    // Resume session with turn 3 + checkpoint 002
    const resumedEvents = [
      ...initialEvents,
      {
        type: "user.message",
        timestamp: "2026-11-18T02:00:00Z",
        data: { content: "No, that's wrong — never hard-wrap Markdown lines." },
      },
    ];
    writeJsonl(eventsPath, resumedEvents);
    fs.writeFileSync(
      path.join(sessDir, "checkpoints", "002-followup.md"),
      "<overview>Fixed markdown formatting</overview>",
      "utf8"
    );

    const third = scanSessionsForMining({ evoHome, sessionStateDir, days: 30 });
    assert.equal(third.ok, true);
    assert.equal(third.sessions.length, 1);
    assert.equal(third.sessions[0].previousTurnOffset, 2);
    assert.equal(third.sessions[0].totalTurns, 3);
    assert.equal(third.sessions[0].newTurnsScanned, 1);
    assert.equal(third.sessions[0].highSignalTurns.length, 1);
    assert.equal(third.sessions[0].highSignalTurns[0].turnIndex, 3);
    assert.match(third.sessions[0].highSignalTurns[0].prompt, /never hard-wrap/i);
    assert.deepEqual(
      third.sessions[0].checkpoints.map((c) => c.file),
      ["002-followup.md"]
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("validateImportCandidate and buildMemoriesImportJsonl enforce strict scope boundaries and schema", () => {
  // Reject repo-specific candidate targeting user scope
  const badScope = validateImportCandidate({
    scope: "user",
    repository: "acme/web-app",
    subject: "build",
    fact: "Run pnpm build first.",
    reason: "Required for tests.",
  });
  assert.equal(badScope.valid, false);
  assert.ok(badScope.errors.some((e) => /Scope boundary violation/i.test(e)));

  // Reject repository scope missing valid owner/repo
  const missingRepo = validateImportCandidate({
    scope: "repository",
    subject: "build",
    fact: "Run pnpm build first.",
    reason: "Required for tests.",
  });
  assert.equal(missingRepo.valid, false);

  // Reject secrets
  const leak = validateImportCandidate({
    scope: "user",
    subject: "auth",
    fact: "Use token ghp_123456789012345678901234567890123456 for API.",
    reason: "Needed for auth.",
  });
  assert.equal(leak.valid, false);

  // Build valid user + repository records matching official copilot memories import schema
  const built = buildMemoriesImportJsonl([
    {
      scope: "user",
      subject: "markdown formatting",
      fact: "Do not hard-wrap lines in Markdown docs.",
      reason: "User preference across all repos.",
      citations: ['User input: "don\'t break line for all docs"'],
    },
    {
      scope: "repository",
      repository: "acme/web-app",
      subject: "testing",
      fact: "Run npm run build before Vitest suites.",
      reason: "Testers import compiled dist artifacts.",
      citations: ["packages/core/src/index.ts:12-20"],
    },
  ]);
  assert.equal(built.ok, true);
  assert.equal(built.records.length, 2);

  const [userRec, repoRec] = built.records;
  assert.equal(userRec.type, "memory");
  assert.equal(userRec.version, 1);
  assert.deepEqual(userRec.scope, { type: "user" });
  assert.equal(userRec.citations[0].type, "text");

  assert.deepEqual(repoRec.scope, {
    type: "repository",
    repository: { host: "github.com", owner: "acme", name: "web-app" },
  });
  assert.deepEqual(repoRec.citations[0], {
    type: "file",
    path: "packages/core/src/index.ts",
    lineStart: 12,
    lineEnd: 20,
  });
});

test("importMemoriesToCopilot enforces confirmation, supports dry-run, handles partial failure without duplicates, and reports unavailability", async () => {
  const root = makeTempDir("copilot-evo-import-");
  try {
    const evoHome = path.join(root, "evo");
    const candidates = [
      {
        scope: "user",
        subject: "comments",
        fact: "Keep code comments clear and short.",
        reason: "User preference across repositories.",
      },
      {
        scope: "repository",
        repository: "acme/api",
        subject: "migrations",
        fact: "Run db:migrate before starting local server.",
        reason: "Prevents schema mismatch errors.",
        citations: ["scripts/dev.ts:5"],
      },
    ];

    // 1. Blocked without confirm: true
    const unconfirmed = await importMemoriesToCopilot({ evoHome, candidates, confirm: false });
    assert.equal(unconfirmed.ok, false);
    assert.equal(unconfirmed.requiresConfirmation, true);

    // 2. Dry-run succeeds without persisting importedExternalIds
    let capturedArgs = null;
    const dryRes = await importMemoriesToCopilot({
      evoHome,
      candidates,
      dryRun: true,
      execRunner: async (_bin, args) => {
        capturedArgs = args;
        return JSON.stringify({
          results: unconfirmed.records.map((r) => ({ externalId: r.externalId, status: "imported" })),
        });
      },
    });
    assert.equal(dryRes.ok, true);
    assert.equal(dryRes.dryRun, true);
    assert.ok(capturedArgs.includes("--dry-run"));
    assert.equal(Object.keys(loadMineState(evoHome).importedExternalIds).length, 0);

    // 3. Partial failure: record 0 succeeds, record 1 fails -> only record 0 saved
    const partialRes = await importMemoriesToCopilot({
      evoHome,
      candidates,
      confirm: true,
      execRunner: async () =>
        JSON.stringify({
          results: [
            { externalId: unconfirmed.records[0].externalId, status: "imported" },
            { externalId: unconfirmed.records[1].externalId, status: "failed", error: "403 repository write denied" },
          ],
        }),
    });
    assert.equal(partialRes.ok, false);
    assert.equal(partialRes.partial, true);
    assert.deepEqual(partialRes.imported, [unconfirmed.records[0].externalId]);
    assert.equal(partialRes.failed.length, 1);

    // 4. Retry same batch -> skips already-imported record 0 and ONLY submits record 1
    let submittedLines = 0;
    const retryRes = await importMemoriesToCopilot({
      evoHome,
      candidates,
      confirm: true,
      execRunner: async (_bin, args) => {
        const jsonlContent = fs.readFileSync(args[2], "utf8").trim();
        const lines = jsonlContent.split(/\r?\n/);
        submittedLines = lines.length;
        const rec = JSON.parse(lines[0]);
        return JSON.stringify({ results: [{ externalId: rec.externalId, status: "imported" }] });
      },
    });
    assert.equal(retryRes.ok, true);
    assert.equal(submittedLines, 1, "must NOT re-submit already-imported record");
    assert.deepEqual(retryRes.skippedAlreadyImported, [unconfirmed.records[0].externalId]);
    assert.deepEqual(retryRes.imported, [unconfirmed.records[1].externalId]);

    // 5. CLI unavailable -> clear non-silent error
    const unavail = await importMemoriesToCopilot({
      evoHome,
      candidates: [
        {
          scope: "user",
          subject: "new item",
          fact: "Prefer built-in Node APIs.",
          reason: "Zero dependencies.",
        },
      ],
      confirm: true,
      execRunner: async () => {
        throw new Error("spawn copilot ENOENT");
      },
    });
    assert.equal(unavail.ok, false);
    assert.equal(unavail.unavailable, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("stripRuntimePromptMetadata strips wrapper tags cleanly", () => {
  const cleaned = stripRuntimePromptMetadata(
    "<memories>old</memories><system_reminder>note</system_reminder>[[TAG]] Always verify tests."
  );
  assert.equal(cleaned, "Always verify tests.");
});

test("scanSessionsForMining paginates without a max cap and supports topic query filtering", () => {
  const root = makeTempDir("copilot-evo-mine-page-");
  try {
    const evoHome = path.join(root, "evo");
    const sessionStateDir = path.join(root, "session-state");

    for (let i = 1; i <= 5; i++) {
      const sessDir = path.join(sessionStateDir, `sess-${i}`);
      fs.mkdirSync(sessDir, { recursive: true });
      fs.writeFileSync(path.join(sessDir, "workspace.yaml"), `repository: acme/repo-${i}\n`, "utf8");
      writeJsonl(path.join(sessDir, "events.jsonl"), [
        {
          type: "session.start",
          timestamp: `2026-12-0${i}T00:59:00Z`,
          data: { pad: "x".repeat(220) },
        },
        {
          type: "user.message",
          timestamp: `2026-12-0${i}T01:00:00Z`,
          data: {
            content:
              i % 2 === 0
                ? `Always run docker compose build before testing service ${i}.`
                : `Always run npm test before pushing change ${i}.`,
          },
        },
      ]);
    }

    // Page 1 (limit 2, offset 0)
    const p1 = scanSessionsForMining({ evoHome, sessionStateDir, limit: 2, offset: 0 });
    assert.equal(p1.ok, true);
    assert.equal(p1.sessions.length, 2);
    assert.equal(p1.hasMore, true);
    assert.equal(p1.nextOffset, 2);

    // Page 2 (limit 2, offset 2)
    const p2 = scanSessionsForMining({ evoHome, sessionStateDir, limit: 2, offset: 2 });
    assert.equal(p2.sessions.length, 2);
    assert.equal(p2.hasMore, true);
    assert.equal(p2.nextOffset, 4);

    // Page 3 (limit 2, offset 4)
    const p3 = scanSessionsForMining({ evoHome, sessionStateDir, limit: 2, offset: 4 });
    assert.equal(p3.sessions.length, 1);
    assert.equal(p3.hasMore, false);
    assert.equal(p3.nextOffset, 5);

    // limit: 0 returns all matching sessions without a cap
    const all = scanSessionsForMining({ evoHome, sessionStateDir, limit: 0 });
    assert.equal(all.sessions.length, 5);
    assert.equal(all.hasMore, false);

    // query filters by topic keyword
    const dockerOnly = scanSessionsForMining({ evoHome, sessionStateDir, query: "docker", limit: 0 });
    assert.equal(dockerOnly.sessions.length, 2);
    assert.equal(dockerOnly.hasMore, false);

    // Startup-only sessions with no user.message or checkpoints are excluded from unmined count
    const emptySessDir = path.join(sessionStateDir, "sess-empty");
    fs.mkdirSync(emptySessDir, { recursive: true });
    writeJsonl(path.join(emptySessDir, "events.jsonl"), [
      { type: "session.start", timestamp: "2026-12-08T01:00:00Z", data: { pad: "x".repeat(400) } },
      { type: "session.shutdown", timestamp: "2026-12-08T01:01:00Z", data: {} },
    ]);
    assert.equal(countUnminedSessions({ evoHome, sessionStateDir }), 5);

    // Trailing non-turn events do not re-inflate unmined count and still emit refreshed watermarks
    markSessionsMined(evoHome, all.watermarks);
    assert.equal(countUnminedSessions({ evoHome, sessionStateDir }), 0);
    const sess1Events = path.join(sessionStateDir, "sess-1", "events.jsonl");
    fs.appendFileSync(
      sess1Events,
      `${JSON.stringify({
        type: "assistant.message",
        timestamp: "2026-12-09T01:00:00Z",
        data: { content: "A".repeat(260) },
      })}\n`,
      "utf8"
    );
    assert.equal(countUnminedSessions({ evoHome, sessionStateDir }), 0);
    const refreshScan = scanSessionsForMining({ evoHome, sessionStateDir });
    assert.equal(refreshScan.sessions.length, 0);
    assert.equal(refreshScan.watermarks.length, 2);
    markSessionsMined(evoHome, refreshScan.watermarks);
    assert.equal(countUnminedSessions({ evoHome, sessionStateDir }), 0);

    // Paginated scan stays stable across live mtime shifts and emits trailing-event watermarks on later pages
    const sessA = path.join(sessionStateDir, "sess-a");
    const sessB = path.join(sessionStateDir, "sess-b");
    fs.mkdirSync(sessA, { recursive: true });
    fs.mkdirSync(sessB, { recursive: true });
    const evA = path.join(sessA, "events.jsonl");
    const evB = path.join(sessB, "events.jsonl");
    writeJsonl(evA, [
      { type: "session.start", timestamp: "2026-12-10T01:00:00Z", data: { pad: "x".repeat(220) } },
      { type: "user.message", timestamp: "2026-12-10T01:01:00Z", data: { content: "Rule A" } },
    ]);
    writeJsonl(evB, [
      { type: "session.start", timestamp: "2026-12-10T01:00:00Z", data: { pad: "x".repeat(220) } },
      { type: "user.message", timestamp: "2026-12-10T01:01:00Z", data: { content: "Rule B" } },
    ]);
    // Ensure deterministic order: sess-a newest, sess-b middle, sess-1 oldest (with trailing event)
    const nowSec = Date.now() / 1000;
    fs.utimesSync(evA, nowSec + 20, nowSec + 20);
    fs.utimesSync(evB, nowSec + 10, nowSec + 10);
    fs.appendFileSync(
      sess1Events,
      `${JSON.stringify({ type: "session.shutdown", timestamp: "2026-12-10T02:00:00Z", data: {} })}\n`,
      "utf8"
    );
    fs.utimesSync(sess1Events, nowSec - 10, nowSec - 10);

    const pageA = scanSessionsForMining({ evoHome, sessionStateDir, limit: 1, offset: 0 });
    assert.equal(pageA.sessions.length, 1);
    assert.equal(pageA.sessions[0].sessionId, "sess-a");
    assert.equal(pageA.hasMore, true);

    // Mutate sess-b's mtime ahead of sess-a between pages; snapshot keeps page 2 stable with no dupes/skips
    fs.utimesSync(evB, nowSec + 30, nowSec + 30);
    const pageB = scanSessionsForMining({ evoHome, sessionStateDir, limit: 1, offset: pageA.nextOffset });
    assert.equal(pageB.sessions.length, 1);
    assert.equal(pageB.sessions[0].sessionId, "sess-b");
    assert.equal(pageB.hasMore, false);
    assert.ok(pageB.watermarks.some((w) => w.sessionId === "sess-1"));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("markSessionsMined persists repository from scan watermarks and preserves it when later watermarks omit it", () => {
  const root = makeTempDir("copilot-evo-mine-repo-watermark-");
  try {
    const evoHome = path.join(root, "evo");
    const sessionStateDir = path.join(root, "session-state");
    const sessDir = path.join(sessionStateDir, "sess-repo-1");
    fs.mkdirSync(sessDir, { recursive: true });
    fs.writeFileSync(path.join(sessDir, "workspace.yaml"), "repository: acme/payments\n", "utf8");
    writeJsonl(path.join(sessDir, "events.jsonl"), [
      { type: "session.start", timestamp: "2026-12-09T01:00:00Z", data: { pad: "x".repeat(220) } },
      { type: "user.message", timestamp: "2026-12-09T01:01:00Z", data: { content: "Always run npm test before push." } },
    ]);

    const scan = scanSessionsForMining({ evoHome, sessionStateDir });
    assert.equal(scan.watermarks.length, 1);
    assert.equal(scan.watermarks[0].repository, "acme/payments");

    markSessionsMined(evoHome, scan.watermarks);
    const saved = loadMineState(evoHome);
    assert.equal(saved.sessions["sess-repo-1"]?.repository, "acme/payments");

    // A later watermark omitting repository must preserve the previously stored repository.
    markSessionsMined(evoHome, [
      {
        sessionId: "sess-repo-1",
        turnOffset: 2,
        lastTimestamp: "2026-12-09T02:00:00Z",
        mtimeMs: Date.now(),
        sizeBytes: 512,
      },
    ]);
    const reloaded = loadMineState(evoHome);
    assert.equal(reloaded.sessions["sess-repo-1"]?.repository, "acme/payments");
    assert.equal(reloaded.sessions["sess-repo-1"]?.turnOffset, 2);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
