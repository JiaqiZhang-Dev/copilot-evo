import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  clearMemoryObserverCache,
  collectKnownRepositories,
  COPILOT_MEMORY_SETTINGS_URL,
  createTurnMemoryTracker,
  findObservedMemoryById,
  makeObservedMemoryId,
  observeCopilotMemories,
  parseMemoriesXmlBlock,
  parseSessionEventsFile,
  readCachedCloudMemories,
  resolveObservedMemoryForVote,
  syncCloudMemories,
} from "../com.github.copilot/extensions/copilot-evo/memory-observer.mjs";

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "copilot-evo-memory-observer-"));
}

function writeSessionFixture(sessionStateDir, sessionId, { workspaceYaml = "", events = [], mtimeMs } = {}) {
  const dir = path.join(sessionStateDir, sessionId);
  fs.mkdirSync(dir, { recursive: true });
  if (workspaceYaml) {
    fs.writeFileSync(path.join(dir, "workspace.yaml"), workspaceYaml, "utf8");
  }
  const eventsPath = path.join(dir, "events.jsonl");
  const lines = events.map((ev) => (typeof ev === "string" ? ev : JSON.stringify(ev)));
  fs.writeFileSync(eventsPath, `${lines.join("\n")}\n`, "utf8");
  if (mtimeMs) {
    const dt = new Date(mtimeMs);
    fs.utimesSync(eventsPath, dt, dt);
  }
  return eventsPath;
}

test("parseMemoriesXmlBlock extracts user and repository memories and decodes HTML entities", () => {
  const systemContent = [
    "System preface",
    "<memories>",
    "Recent memories from earlier interactions appear below.",
    "",
    "## User memories for @octocat",
    "",
    "**markdown formatting**",
    "- Fact: Keep paragraphs on single lines without &#96;hard wraps&#96; &amp; preserve links.",
    '- Citations: User input: "don&apos;t wrap lines"',
    "",
    "## Repository memories for `octo-org/demo-repo`",
    "",
    "**lockfiles**",
    "- Fact: Keep &#96;resolved&#96; URLs on registry.npmjs.org.",
    "- Citations: package-lock.json:12-20",
    "</memories>",
  ].join("\n");

  const parsed = parseMemoriesXmlBlock(systemContent, {
    observedAt: "2026-11-10T10:00:00.000Z",
    sessionId: "sess-1",
  });

  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].scope, "user");
  assert.equal(parsed[0].repository, null);
  assert.equal(parsed[0].userHandle, "@octocat");
  assert.equal(parsed[0].subject, "markdown formatting");
  assert.equal(parsed[0].fact, "Keep paragraphs on single lines without `hard wraps` & preserve links.");
  assert.equal(parsed[0].citations, 'User input: "don\'t wrap lines"');

  assert.equal(parsed[1].scope, "repository");
  assert.equal(parsed[1].repository, "octo-org/demo-repo");
  assert.equal(parsed[1].subject, "lockfiles");
  assert.equal(parsed[1].fact, "Keep `resolved` URLs on registry.npmjs.org.");
  assert.equal(parsed[1].citations, "package-lock.json:12-20");
  assert.equal(parsed[1].source, "snapshot");
});

test("parseSessionEventsFile includes only confirmed store_memory saves and ignores failures", () => {
  const root = makeTempDir();
  try {
    const eventsPath = writeSessionFixture(root, "sess-store", {
      events: [
        {
          type: "tool.execution_start",
          timestamp: "2026-11-10T12:00:00.000Z",
          data: {
            toolCallId: "call_ok",
            toolName: "store_memory",
            arguments: {
              scope: "repository",
              subject: "build script",
              fact: "Run npm test before opening a PR.",
              reason: "CI checks fail without local test verification.",
              citations: "package.json:10-14",
            },
          },
        },
        {
          type: "tool.execution_complete",
          timestamp: "2026-11-10T12:00:02.000Z",
          data: {
            toolCallId: "call_ok",
            success: true,
            result: { content: "Memory stored successfully." },
          },
        },
        {
          type: "tool.execution_start",
          timestamp: "2026-11-10T12:01:00.000Z",
          data: {
            toolCallId: "call_failed",
            toolName: "store_memory",
            arguments: {
              scope: "user",
              subject: "rejected",
              fact: "User denied this memory save.",
              reason: "Should not appear.",
              citations: 'User input: "no"',
            },
          },
        },
        {
          type: "tool.execution_complete",
          timestamp: "2026-11-10T12:01:01.000Z",
          data: {
            toolCallId: "call_failed",
            success: false,
            error: "User rejected tool call",
          },
        },
        {
          type: "tool.execution_start",
          timestamp: "2026-11-10T12:02:00.000Z",
          data: {
            toolCallId: "call_incomplete",
            toolName: "store_memory",
            arguments: {
              scope: "user",
              subject: "aborted",
              fact: "Never completed.",
            },
          },
        },
      ],
    });

    const { entries, parseWarnings } = parseSessionEventsFile(eventsPath, {
      sessionId: "sess-store",
      workspaceRepository: "octo-org/service",
    });

    assert.equal(parseWarnings, 0);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].scope, "repository");
    assert.equal(entries[0].repository, "octo-org/service");
    assert.equal(entries[0].subject, "build script");
    assert.equal(entries[0].reason, "CI checks fail without local test verification.");
    assert.equal(entries[0].source, "store_memory");
    assert.equal(entries[0].observedAt, "2026-11-10T12:00:02.000Z");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("observeCopilotMemories deduplicates across sessions, merges metadata, and filters by scope/repo/query", () => {
  const root = makeTempDir();
  try {
    writeSessionFixture(root, "sess-older", {
      workspaceYaml: "id: sess-older\nrepository: octo-org/alpha\n",
      mtimeMs: Date.parse("2026-11-08T10:00:00.000Z"),
      events: [
        {
          type: "system.message",
          timestamp: "2026-11-08T10:00:00.000Z",
          data: {
            content: [
              "<memories>",
              "## User memories for @dev",
              "",
              "**testing**",
              "- Fact: Run focused unit tests first.",
              '- Citations: User input: "focused tests"',
              "",
              "## Repository memories for `octo-org/alpha`",
              "",
              "**migrations**",
              "- Fact: Run DB migrations before integration tests.",
              "- Citations: Makefile:12",
              "</memories>",
            ].join("\n"),
          },
        },
      ],
    });

    writeSessionFixture(root, "sess-newer", {
      workspaceYaml: "id: sess-newer\nrepository: octo-org/beta\n",
      mtimeMs: Date.parse("2026-11-12T15:00:00.000Z"),
      events: [
        {
          type: "system.message",
          timestamp: "2026-11-12T15:00:00.000Z",
          data: {
            content: [
              "<memories>",
              "## User memories for @dev",
              "",
              "**testing**",
              "- Fact: Run focused unit tests first.",
              '- Citations: User input: "focused tests"',
              "</memories>",
            ].join("\n"),
          },
        },
        {
          type: "tool.execution_start",
          timestamp: "2026-11-12T15:05:00.000Z",
          data: {
            toolCallId: "c1",
            toolName: "store_memory",
            arguments: {
              scope: "repository",
              subject: "env vars",
              fact: "Set BETA_MODE=1 for local dev.",
              reason: "Avoids hitting staging endpoints.",
              citations: "src/config.ts:4",
            },
          },
        },
        {
          type: "tool.execution_complete",
          timestamp: "2026-11-12T15:05:01.000Z",
          data: { toolCallId: "c1", success: true },
        },
      ],
    });

    const all = observeCopilotMemories({ sessionStateDir: root });
    assert.equal(all.ok, true);
    assert.equal(all.settingsUrl, COPILOT_MEMORY_SETTINGS_URL);
    assert.equal(all.sessionsScanned, 2);
    assert.equal(all.sessionsWithMemories, 2);
    assert.equal(all.counts.total, 3);
    assert.equal(all.counts.user, 1);
    assert.equal(all.counts.repository, 2);
    assert.deepEqual(all.repositories, ["octo-org/alpha", "octo-org/beta"]);

    const userMem = all.memories.find((m) => m.scope === "user");
    assert.equal(userMem.seenCount, 2);
    assert.equal(userMem.firstSeenAt, "2026-11-08T10:00:00.000Z");
    assert.equal(userMem.lastSeenAt, "2026-11-12T15:00:00.000Z");
    assert.equal(
      userMem.id,
      makeObservedMemoryId({ scope: "user", fact: "Run focused unit tests first." })
    );

    const betaOnly = observeCopilotMemories({ sessionStateDir: root, repository: "octo-org/beta" });
    assert.equal(betaOnly.counts.total, 1);
    assert.equal(betaOnly.memories[0].subject, "env vars");

    const betaPlusUser = observeCopilotMemories({
      sessionStateDir: root,
      repository: "octo-org/beta",
      includeUserWithRepo: true,
    });
    assert.equal(betaPlusUser.counts.total, 2);

    const search = observeCopilotMemories({ sessionStateDir: root, query: "migrations" });
    assert.equal(search.counts.total, 1);
    assert.equal(search.memories[0].repository, "octo-org/alpha");

    const found = findObservedMemoryById(userMem.id, { sessionStateDir: root });
    assert.ok(found);
    assert.equal(found.fact, userMem.fact);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("observeCopilotMemories degrades gracefully on missing directories and malformed JSONL lines", () => {
  const root = makeTempDir();
  try {
    const missing = observeCopilotMemories({ sessionStateDir: path.join(root, "does-not-exist") });
    assert.equal(missing.ok, true);
    assert.equal(missing.counts.total, 0);

    writeSessionFixture(root, "sess-corrupt", {
      events: [
        '{"type":"system.message","data":{"content":"<memories>not closed properly',
        'not json at all but mentions <memories>',
        {
          type: "system.message",
          timestamp: "2026-11-12T00:00:00.000Z",
          data: {
            content: "<memories>\n## User memories for @dev\n\n**valid**\n- Fact: Still parsed cleanly.\n</memories>",
          },
        },
      ],
    });

    const result = observeCopilotMemories({ sessionStateDir: root });
    assert.equal(result.ok, true);
    assert.equal(result.parseWarnings, 2);
    assert.equal(result.counts.total, 1);
    assert.equal(result.memories[0].fact, "Still parsed cleanly.");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("createTurnMemoryTracker groups confirmed saves into one end-of-turn cue and deduplicates within turn", () => {
  const tracker = createTurnMemoryTracker();
  assert.equal(tracker.flushTurnSaves(), null);

  tracker.recordConfirmedSave({
    scope: "user",
    subject: "style",
    fact: "Keep code comments short.",
  });
  // Duplicate within same turn is ignored.
  tracker.recordConfirmedSave({
    scope: "user",
    subject: "style",
    fact: "  Keep code comments short.  ",
  });
  assert.equal(tracker.getPendingCount(), 1);

  const firstFlush = tracker.flushTurnSaves();
  assert.equal(firstFlush.count, 1);
  assert.equal(firstFlush.summaryText, "Copilot saved 1 memory · Review");
  assert.equal(tracker.getPendingCount(), 0);

  tracker.recordConfirmedSave({ scope: "user", subject: "a", fact: "First fact." });
  tracker.recordConfirmedSave({
    scope: "repository",
    repository: "octo/repo",
    subject: "b",
    fact: "Second fact.",
  });
  const secondFlush = tracker.flushTurnSaves();
  assert.equal(secondFlush.count, 2);
  assert.equal(secondFlush.summaryText, "Copilot saved 2 memories · Review");
});

test("observeCopilotMemories updates cached session entries when events.jsonl grows", () => {
  const root = makeTempDir();
  try {
    const eventsPath = writeSessionFixture(root, "sess-grow", {
      workspaceYaml: "id: sess-grow\nrepository: octo-org/live\n",
      events: [
        {
          type: "system.message",
          timestamp: "2026-11-12T10:00:00.000Z",
          data: {
            content: "<memories>\n## User memories for @dev\n\n**initial**\n- Fact: Initial fact.\n</memories>",
          },
        },
      ],
    });

    const first = observeCopilotMemories({ sessionStateDir: root });
    assert.equal(first.counts.total, 1);

    const appended = [
      JSON.stringify({
        type: "tool.execution_start",
        timestamp: "2026-11-12T10:05:00.000Z",
        data: {
          toolCallId: "call_new",
          toolName: "store_memory",
          arguments: {
            scope: "repository",
            subject: "follow-up",
            fact: "Appended live memory.",
            reason: "Added mid-session.",
            citations: "README.md:1",
          },
        },
      }),
      JSON.stringify({
        type: "tool.execution_complete",
        timestamp: "2026-11-12T10:05:01.000Z",
        data: { toolCallId: "call_new", success: true },
      }),
    ].join("\n");
    fs.appendFileSync(eventsPath, `${appended}\n`, "utf8");

    const second = observeCopilotMemories({ sessionStateDir: root });
    assert.equal(second.counts.total, 2);
    assert.ok(second.memories.some((m) => m.fact === "Appended live memory." && m.repository === "octo-org/live"));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("observeCopilotMemories aggregates confirmed vote_memory upvotes and downvotes while ignoring failed votes", () => {
  const root = makeTempDir();
  try {
    writeSessionFixture(root, "sess-votes", {
      workspaceYaml: "id: sess-votes\nrepository: octo-org/app\n",
      events: [
        {
          type: "system.message",
          timestamp: "2026-11-15T09:00:00.000Z",
          data: {
            content: [
              "<memories>",
              "## User memories for @dev",
              "",
              "**comments**",
              "- Fact: Keep comments short.",
              "",
              "## Repository memories for `octo-org/app`",
              "",
              "**build**",
              "- Fact: Run npm run check before merge.",
              "</memories>",
            ].join("\n"),
          },
        },
        {
          type: "tool.execution_start",
          timestamp: "2026-11-15T09:05:00.000Z",
          data: {
            toolCallId: "v1",
            toolName: "vote_memory",
            arguments: { scope: "repository", fact: "Run npm run check before merge.", direction: "upvote" },
          },
        },
        {
          type: "tool.execution_complete",
          timestamp: "2026-11-15T09:05:01.000Z",
          data: { toolCallId: "v1", success: true },
        },
        {
          type: "tool.execution_start",
          timestamp: "2026-11-15T09:06:00.000Z",
          data: {
            toolCallId: "v2",
            toolName: "vote_memory",
            arguments: { fact: "Run npm run check before merge.", direction: "upvote" },
          },
        },
        {
          type: "tool.execution_complete",
          timestamp: "2026-11-15T09:06:01.000Z",
          data: { toolCallId: "v2", success: true },
        },
        {
          type: "tool.execution_start",
          timestamp: "2026-11-15T09:07:00.000Z",
          data: {
            toolCallId: "v3",
            toolName: "vote_memory",
            arguments: { scope: "user", fact: "Keep comments short.", direction: "downvote" },
          },
        },
        {
          type: "tool.execution_complete",
          timestamp: "2026-11-15T09:07:01.000Z",
          data: { toolCallId: "v3", success: true },
        },
        {
          type: "tool.execution_start",
          timestamp: "2026-11-15T09:08:00.000Z",
          data: {
            toolCallId: "v_fail",
            toolName: "vote_memory",
            arguments: { scope: "user", fact: "Keep comments short.", direction: "upvote" },
          },
        },
        {
          type: "tool.execution_complete",
          timestamp: "2026-11-15T09:08:01.000Z",
          data: { toolCallId: "v_fail", success: false },
        },
      ],
    });

    const result = observeCopilotMemories({ sessionStateDir: root });
    const repoMem = result.memories.find((m) => m.scope === "repository");
    const userMem = result.memories.find((m) => m.scope === "user");

    assert.equal(repoMem.observedUpvotes, 2);
    assert.equal(repoMem.observedDownvotes, 0);
    assert.equal(repoMem.lastVotedAt, "2026-11-15T09:06:01.000Z");

    assert.equal(userMem.observedUpvotes, 0);
    assert.equal(userMem.observedDownvotes, 1);
    assert.equal(userMem.lastVotedAt, "2026-11-15T09:07:01.000Z");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("observeCopilotMemories preserves vote and store events in recentActivity when recalls exceed the 12-item cap", () => {
  const root = makeTempDir();
  try {
    writeSessionFixture(root, "sess-origin", {
      workspaceYaml: "repository: octo-org/alpha\nsummary: Origin session\n",
      events: [
        {
          type: "tool.execution_start",
          timestamp: "2026-11-01T08:00:00.000Z",
          data: {
            toolCallId: "s1",
            toolName: "store_memory",
            arguments: { scope: "user", subject: "comments", fact: "Explain why not what." },
          },
        },
        {
          type: "tool.execution_complete",
          timestamp: "2026-11-01T08:00:01.000Z",
          data: { toolCallId: "s1", success: true },
        },
        {
          type: "tool.execution_start",
          timestamp: "2026-11-01T09:00:00.000Z",
          data: {
            toolCallId: "v1",
            toolName: "vote_memory",
            arguments: { scope: "user", fact: "Explain why not what.", direction: "upvote", reason: "Helped in review" },
          },
        },
        {
          type: "tool.execution_complete",
          timestamp: "2026-11-01T09:00:01.000Z",
          data: { toolCallId: "v1", success: true },
        },
        {
          type: "tool.execution_start",
          timestamp: "2026-11-01T10:00:00.000Z",
          data: {
            toolCallId: "v2",
            toolName: "vote_memory",
            arguments: { scope: "user", fact: "Explain why not what.", direction: "downvote", reason: "Outdated" },
          },
        },
        {
          type: "tool.execution_complete",
          timestamp: "2026-11-01T10:00:01.000Z",
          data: { toolCallId: "v2", success: true },
        },
      ],
    });

    // Add 15 newer sessions that recall the same memory so recalls alone exceed the 12-item cap.
    for (let i = 1; i <= 15; i += 1) {
      const day = String(i + 2).padStart(2, "0");
      writeSessionFixture(root, `sess-recall-${i}`, {
        workspaceYaml: `repository: octo-org/alpha\nsummary: Recall ${i}\n`,
        events: [
          {
            type: "system.message",
            timestamp: `2026-11-${day}T12:00:00.000Z`,
            data: {
              content: [
                "<memories>",
                "## User memories for @dev",
                "",
                "**comments**",
                "- Fact: Explain why not what.",
                "</memories>",
              ].join("\n"),
            },
          },
        ],
      });
    }

    const result = observeCopilotMemories({ sessionStateDir: root });
    assert.equal(result.memories.length, 1);
    const mem = result.memories[0];
    assert.equal(mem.recentActivity.length, 12);
    const types = mem.recentActivity.map((ev) => ev.type);
    assert.equal(types.filter((t) => t === "voted").length, 1);
    assert.equal(types.filter((t) => t === "downvoted").length, 1);
    assert.equal(types.filter((t) => t === "stored").length, 1);
    assert.equal(types.filter((t) => t === "recalled").length, 9);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("resolveObservedMemoryForVote resolves repo-scoped votes with missing repository and skips ambiguous ones", () => {
  const root = makeTempDir();
  try {
    writeSessionFixture(root, "sess-alpha", {
      workspaceYaml: "repository: octo-org/alpha\n",
      events: [
        {
          type: "tool.execution_start",
          timestamp: "2026-11-10T10:00:00.000Z",
          data: {
            toolCallId: "s1",
            toolName: "store_memory",
            arguments: { scope: "repository", subject: "unique", fact: "Run alpha build first." },
          },
        },
        {
          type: "tool.execution_complete",
          timestamp: "2026-11-10T10:00:01.000Z",
          data: { toolCallId: "s1", success: true },
        },
        {
          type: "tool.execution_start",
          timestamp: "2026-11-10T10:01:00.000Z",
          data: {
            toolCallId: "s2",
            toolName: "store_memory",
            arguments: { scope: "repository", subject: "shared", fact: "Run pnpm test before push." },
          },
        },
        {
          type: "tool.execution_complete",
          timestamp: "2026-11-10T10:01:01.000Z",
          data: { toolCallId: "s2", success: true },
        },
      ],
    });
    writeSessionFixture(root, "sess-beta", {
      workspaceYaml: "repository: octo-org/beta\n",
      events: [
        {
          type: "tool.execution_start",
          timestamp: "2026-11-11T10:01:00.000Z",
          data: {
            toolCallId: "s3",
            toolName: "store_memory",
            arguments: { scope: "repository", subject: "shared", fact: "Run pnpm test before push." },
          },
        },
        {
          type: "tool.execution_complete",
          timestamp: "2026-11-11T10:01:01.000Z",
          data: { toolCallId: "s3", success: true },
        },
      ],
    });

    const unique = resolveObservedMemoryForVote({
      sessionStateDir: root,
      scope: "repository",
      repository: "",
      fact: "Run alpha build first.",
    });
    assert.ok(unique);
    assert.equal(unique.scope, "repository");
    assert.equal(unique.repository, "octo-org/alpha");
    assert.equal(
      unique.memoryId,
      makeObservedMemoryId({ scope: "repository", repository: "octo-org/alpha", fact: "Run alpha build first." })
    );

    const ambiguous = resolveObservedMemoryForVote({
      sessionStateDir: root,
      scope: "repository",
      repository: "",
      fact: "Run pnpm test before push.",
    });
    assert.equal(ambiguous, null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("parseSessionEventsFile extracts <memories> blocks injected in user.message transformedContent", () => {
  const root = makeTempDir();
  try {
    const eventsPath = writeSessionFixture(root, "sess-user-msg", {
      workspaceYaml: "repository: octo-org/demo\n",
      events: [
        {
          type: "user.message",
          timestamp: "2026-12-11T03:00:00.000Z",
          data: {
            content: "Please check this PR.",
            transformedContent: [
              "<memories>",
              "## User memories for @octocat",
              "",
              "**response style**",
              "- Fact: Use active voice and present tense.",
              '- Citations: User input: "use active voice"',
              "</memories>",
              "",
              "Please check this PR.",
            ].join("\n"),
          },
        },
      ],
    });

    const parsed = parseSessionEventsFile(eventsPath, {
      sessionId: "sess-user-msg",
      workspaceRepository: "octo-org/demo",
    });
    assert.equal(parsed.entries.length, 1);
    assert.equal(parsed.entries[0].scope, "user");
    assert.equal(parsed.entries[0].subject, "response style");
    assert.equal(parsed.entries[0].fact, "Use active voice and present tense.");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("syncCloudMemories and observeCopilotMemories surface cloud-only memories, enrich with local votes, and prune deleted user memories", async () => {
  const root = makeTempDir();
  clearMemoryObserverCache();
  try {
    const copilotHome = path.join(root, ".copilot");
    const evoHome = path.join(copilotHome, "evo");
    const sessionStateDir = path.join(copilotHome, "session-state");

    // Local session has: (1) a kept user memory with a local upvote, (2) a deleted user memory, (3) a brand-new local save, (4) a repo memory.
    writeSessionFixture(sessionStateDir, "sess-local-1", {
      workspaceYaml: "repository: octo-org/demo\n",
      events: [
        {
          type: "system.message",
          timestamp: "2026-12-01T10:00:00.000Z",
          data: {
            content: [
              "<memories>",
              "## User memories for @octocat",
              "",
              "**markdown**",
              "- Fact: Do not hard-wrap Markdown lines.",
              "",
              "**deleted preference**",
              "- Fact: Old rule deleted on GitHub.com.",
              "",
              "## Repository memories for `octo-org/other`",
              "",
              "**other repo**",
              "- Fact: Keep other repo memory untouched.",
              "</memories>",
            ].join("\n"),
          },
        },
        {
          type: "tool.execution_start",
          timestamp: "2026-12-01T10:05:00.000Z",
          data: {
            toolCallId: "v1",
            toolName: "vote_memory",
            arguments: { scope: "user", fact: "Do not hard-wrap Markdown lines.", direction: "upvote" },
          },
        },
        {
          type: "tool.execution_complete",
          timestamp: "2026-12-01T10:05:01.000Z",
          data: { toolCallId: "v1", success: true },
        },
        {
          type: "tool.execution_start",
          timestamp: "2099-01-01T00:00:00.000Z",
          data: {
            toolCallId: "s-new",
            toolName: "store_memory",
            arguments: {
              scope: "user",
              subject: "fresh local save",
              fact: "Saved locally after last cloud sync.",
            },
          },
        },
        {
          type: "tool.execution_complete",
          timestamp: "2099-01-01T00:00:01.000Z",
          data: { toolCallId: "s-new", success: true },
        },
      ],
    });

    const requestedUrls = [];
    const mockFetch = async (url, init) => {
      requestedUrls.push({ url, auth: init?.headers?.Authorization });
      if (url.includes("/user/recent")) {
        return {
          ok: true,
          status: 200,
          json: async () => [
            {
              id: "cloud-uuid-1",
              subject: "design docs",
              fact: "Document only the final solution in design docs.",
              citations: ['User input: "only final solution"'],
              reason: "Keeps design docs concise.",
              source: { interactionId: "3adbf0ae-81dd-4ef4-95e4-414c2e1f2204" },
              scope: "user",
            },
            {
              id: "cloud-uuid-2",
              subject: "markdown",
              fact: "Do not hard-wrap Markdown lines.",
              citations: ["README.md:3"],
              reason: "Matches README style.",
              source: { interactionId: "12534ecd-0000-0000-0000-000000000000" },
              scope: "user",
            },
          ],
        };
      }
      if (url.includes("/octo-org/demo/recent")) {
        return {
          ok: true,
          status: 200,
          json: async () => [
            {
              id: "cloud-repo-1",
              subject: "cloud repo rule",
              fact: "Run npm test before opening a PR.",
              citations: ["package.json:7"],
              reason: "Prevents CI regressions.",
              source: { interactionId: "92c1dd08-0000-0000-0000-000000000000" },
              scope: "repository",
            },
          ],
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    };

    const syncRes = await syncCloudMemories({
      evoHome,
      copilotHome,
      repository: "octo-org/demo",
      token: "test-token-123",
      fetchImpl: mockFetch,
    });
    assert.equal(syncRes.ok, true);
    assert.equal(syncRes.changed, true);
    assert.equal(syncRes.userSynced, true);
    assert.equal(requestedUrls.length, 2);
    assert.equal(requestedUrls[0].auth, "Bearer test-token-123");

    // Second forced sync with identical payload reports changed=false and preserves firstSeenAt.
    const cacheBefore = readCachedCloudMemories({ evoHome });
    const firstSeenCloud1 = cacheBefore.user.memories.find((m) => m.cloudId === "cloud-uuid-1").firstSeenAt;
    const syncRes2 = await syncCloudMemories({
      evoHome,
      copilotHome,
      repository: "octo-org/demo",
      force: true,
      token: "test-token-123",
      fetchImpl: mockFetch,
    });
    assert.equal(syncRes2.ok, true);
    assert.equal(syncRes2.changed, false);
    const cacheAfter = readCachedCloudMemories({ evoHome });
    assert.equal(
      cacheAfter.user.memories.find((m) => m.cloudId === "cloud-uuid-1").firstSeenAt,
      firstSeenCloud1
    );

    const observed = observeCopilotMemories({ sessionStateDir, copilotHome, evoHome });
    assert.equal(observed.cloud.userSynced, true);
    assert.deepEqual(observed.cloud.syncedRepos, ["octo-org/demo"]);

    // Cloud-only user memory from remote session appears and is resolvable by findObservedMemoryById.
    const designMem = observed.memories.find((m) => m.subject === "design docs");
    assert.ok(designMem);
    assert.equal(designMem.cloudId, "cloud-uuid-1");
    assert.deepEqual(designMem.sources, ["cloud"]);
    assert.deepEqual(designMem.sessionIds, ["3adbf0ae-81dd-4ef4-95e4-414c2e1f2204"]);
    assert.ok(findObservedMemoryById(designMem.id, { sessionStateDir, copilotHome, evoHome }));

    // Existing local user memory keeps its local vote count and is enriched with cloud metadata.
    const mdMem = observed.memories.find((m) => m.subject === "markdown");
    assert.ok(mdMem);
    assert.equal(mdMem.observedUpvotes, 1);
    assert.equal(mdMem.cloudId, "cloud-uuid-2");
    assert.ok(mdMem.sources.includes("cloud"));
    assert.ok(mdMem.sources.includes("snapshot"));
    assert.equal(mdMem.citations, "README.md:3");

    // Deleted local-only user memory is pruned; brand-new local store_memory save after fetchedAt is preserved.
    assert.equal(observed.memories.some((m) => m.subject === "deleted preference"), false);
    assert.equal(observed.memories.some((m) => m.subject === "fresh local save"), true);

    // Cloud repo memory for synced repo appears while unsynced local repo memory remains intact.
    assert.equal(observed.memories.some((m) => m.repository === "octo-org/demo" && m.subject === "cloud repo rule"), true);
    assert.equal(observed.memories.some((m) => m.repository === "octo-org/other" && m.subject === "other repo"), true);

    // Offline / error fallback preserves previously cached cloud memories and applies failure backoff.
    const failSync = await syncCloudMemories({
      evoHome,
      copilotHome,
      force: true,
      token: "test-token-123",
      fetchImpl: async () => {
        throw new Error("network down");
      },
    });
    assert.equal(failSync.changed, false);
    assert.equal(failSync.userSynced, true);
    const backedOff = await syncCloudMemories({
      evoHome,
      copilotHome,
      token: "test-token-123",
      fetchImpl: async () => {
        throw new Error("should not be called during backoff");
      },
    });
    assert.equal(backedOff.skipped, true);
  } finally {
    clearMemoryObserverCache();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("syncCloudMemories serializes concurrent repo syncs, persists fetchedAt on unchanged refresh, preserves newer snapshots, and matches votes on cloud-only memories", async () => {
  const root = makeTempDir();
  clearMemoryObserverCache();
  try {
    const copilotHome = path.join(root, ".copilot");
    const evoHome = path.join(copilotHome, "evo");
    const sessionStateDir = path.join(copilotHome, "session-state");

    // Local session has: (a) a vote on a cloud-only memory with no local snapshot/save, and (b) a newer <memories> snapshot.
    writeSessionFixture(sessionStateDir, "sess-votes-and-snap", {
      workspaceYaml: "repository: octo-org/alpha\n",
      events: [
        {
          type: "tool.execution_start",
          timestamp: "2026-12-10T10:00:00.000Z",
          data: {
            toolCallId: "v-cloud-only",
            toolName: "vote_memory",
            arguments: { scope: "user", fact: "Cloud only user preference.", direction: "upvote", reason: "Verified" },
          },
        },
        {
          type: "tool.execution_complete",
          timestamp: "2026-12-10T10:00:01.000Z",
          data: { toolCallId: "v-cloud-only", success: true },
        },
        {
          type: "system.message",
          timestamp: "2099-02-01T00:00:00.000Z",
          data: {
            content: [
              "<memories>",
              "## Repository memories for `octo-org/alpha`",
              "",
              "**newer remote snapshot**",
              "- Fact: Observed in a newer snapshot while cloud cache is older.",
              "</memories>",
            ].join("\n"),
          },
        },
      ],
    });

    const mockFetch = async (url) => {
      await new Promise((r) => setTimeout(r, 20));
      if (url.includes("/user/recent")) {
        return {
          ok: true,
          status: 200,
          json: async () => [
            {
              id: "cloud-only-1",
              subject: "cloud pref",
              fact: "Cloud only user preference.",
              citations: [],
              reason: "",
              scope: "user",
            },
          ],
        };
      }
      if (url.includes("/octo-org/alpha/recent")) {
        return {
          ok: true,
          status: 200,
          json: async () => [{ id: "alpha-1", subject: "alpha", fact: "Alpha rule.", scope: "repository" }],
        };
      }
      if (url.includes("/octo-org/beta/recent")) {
        return {
          ok: true,
          status: 200,
          json: async () => [{ id: "beta-1", subject: "beta", fact: "Beta rule.", scope: "repository" }],
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    };

    // Concurrent syncs for two different repos must both be preserved in cloud-memories.json.
    await Promise.all([
      syncCloudMemories({ evoHome, copilotHome, repository: "octo-org/alpha", token: "tok", fetchImpl: mockFetch }),
      syncCloudMemories({ evoHome, copilotHome, repository: "octo-org/beta", token: "tok", fetchImpl: mockFetch }),
    ]);

    const afterConcurrent = readCachedCloudMemories({ evoHome });
    assert.ok(afterConcurrent.repositories["octo-org/alpha"]?.fetchedAt);
    assert.ok(afterConcurrent.repositories["octo-org/beta"]?.fetchedAt);
    const firstFetchedAt = afterConcurrent.user.fetchedAt;

    // Unchanged forced refresh must still persist the newer fetchedAt and limit.
    await new Promise((r) => setTimeout(r, 15));
    const unchanged = await syncCloudMemories({
      evoHome,
      copilotHome,
      force: true,
      limit: 150,
      token: "tok",
      fetchImpl: mockFetch,
    });
    assert.equal(unchanged.changed, false);
    const afterUnchanged = readCachedCloudMemories({ evoHome });
    assert.notEqual(afterUnchanged.user.fetchedAt, firstFetchedAt);
    assert.equal(afterUnchanged.user.limit, 150);

    // Local vote for cloud-only memory is counted and recorded in recentActivity; newer snapshot memory is preserved.
    const observed = observeCopilotMemories({ sessionStateDir, copilotHome, evoHome });
    const cloudOnly = observed.memories.find((m) => m.fact === "Cloud only user preference.");
    assert.ok(cloudOnly);
    assert.equal(cloudOnly.observedUpvotes, 1);
    assert.equal(cloudOnly.recentActivity.some((ev) => ev.type === "voted"), true);
    assert.equal(observed.memories.some((m) => m.subject === "newer remote snapshot"), true);
  } finally {
    clearMemoryObserverCache();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("observeCopilotMemories prunes soft-deleted /user/recent entries omitted from a newer uncapped <memories> snapshot while keeping newer cloud saves and respecting the snapshot cap", () => {
  const root = makeTempDir();
  clearMemoryObserverCache();
  try {
    const copilotHome = path.join(root, ".copilot");
    const evoHome = path.join(copilotHome, "evo");
    const sessionStateDir = path.join(copilotHome, "session-state");

    // Latest uncapped local snapshot contains only the 1 still-active user memory.
    writeSessionFixture(sessionStateDir, "sess-live-snap", {
      workspaceYaml: "repository: octo-org/demo\n",
      events: [
        {
          type: "system.message",
          timestamp: "2026-12-11T04:00:00.000Z",
          data: {
            content: [
              "<memories>",
              "## User memories for @octocat",
              "",
              "**kept rule**",
              "- Fact: Keep active rule.",
              "</memories>",
            ].join("\n"),
          },
        },
      ],
    });

    const cloudCache = {
      version: 1,
      user: {
        fetchedAt: "2026-12-11T04:05:00.000Z",
        lastFailedAt: "",
        limit: 200,
        memories: [
          {
            cloudId: "c-kept",
            scope: "user",
            subject: "kept rule",
            fact: "Keep active rule.",
            firstSeenAt: "2026-12-11T03:50:00.000Z",
          },
          {
            cloudId: "c-soft-deleted",
            scope: "user",
            subject: "deleted rule",
            fact: "Soft-deleted in GitHub settings before the 04:00 snapshot.",
            firstSeenAt: "2026-12-11T03:50:00.000Z",
          },
          {
            cloudId: "c-brand-new",
            scope: "user",
            subject: "brand new cloud rule",
            fact: "Created in a remote session after the 04:00 snapshot.",
            firstSeenAt: "2026-12-11T04:05:00.000Z",
          },
        ],
      },
      repositories: {},
    };

    const res = observeCopilotMemories({ sessionStateDir, copilotHome, evoHome, cloudCache });
    const subjects = res.memories.map((m) => m.subject).sort();
    assert.deepEqual(subjects, ["brand new cloud rule", "kept rule"]);

    // Fact with older local history re-saved remotely after the snapshot must NOT be pruned.
    writeSessionFixture(sessionStateDir, "sess-old-history", {
      workspaceYaml: "repository: octo-org/demo\n",
      events: [
        {
          type: "system.message",
          timestamp: "2026-12-01T01:00:00.000Z",
          data: {
            content: [
              "<memories>",
              "## User memories for @octocat",
              "",
              "**resaved rule**",
              "- Fact: Re-saved remotely after earlier local history.",
              "</memories>",
            ].join("\n"),
          },
        },
      ],
    });
    const resavedCloudCache = {
      ...cloudCache,
      user: {
        ...cloudCache.user,
        memories: [
          ...cloudCache.user.memories,
          {
            cloudId: "c-resaved",
            scope: "user",
            subject: "resaved rule",
            fact: "Re-saved remotely after earlier local history.",
            firstSeenAt: "2026-12-11T04:05:00.000Z",
          },
        ],
      },
    };
    const resavedRes = observeCopilotMemories({ sessionStateDir, copilotHome, evoHome, cloudCache: resavedCloudCache });
    assert.equal(resavedRes.memories.some((m) => m.subject === "resaved rule"), true);

    // Explicitly empty ## User memories section prunes older soft-deleted cloud memories.
    writeSessionFixture(sessionStateDir, "sess-empty-user-snap", {
      workspaceYaml: "repository: octo-org/demo\n",
      events: [
        {
          type: "system.message",
          timestamp: "2026-12-11T04:30:00.000Z",
          data: {
            content: ["<memories>", "## User memories for @octocat", "", "</memories>"].join("\n"),
          },
        },
      ],
    });
    const emptyRes = observeCopilotMemories({ sessionStateDir, copilotHome, evoHome, cloudCache });
    assert.equal(emptyRes.memories.length, 0);

    // When the newest local snapshot reaches 20 raw items (even with a duplicate fact -> 19 unique), do NOT prune omitted cloud memories.
    const cappedLines = ["<memories>", "## User memories for @octocat", ""];
    for (let i = 1; i <= 19; i += 1) {
      cappedLines.push(`**rule ${i}**`, `- Fact: Capped rule number ${i}.`, "");
    }
    cappedLines.push("**rule 1 dup**", "- Fact: Capped rule number 1.", "", "</memories>");
    writeSessionFixture(sessionStateDir, "sess-capped-snap", {
      workspaceYaml: "repository: octo-org/demo\n",
      events: [
        {
          type: "system.message",
          timestamp: "2026-12-11T05:00:00.000Z",
          data: { content: cappedLines.join("\n") },
        },
      ],
    });
    const cappedRes = observeCopilotMemories({ sessionStateDir, copilotHome, evoHome, cloudCache });
    assert.equal(cappedRes.memories.some((m) => m.subject === "deleted rule"), true);
  } finally {
    clearMemoryObserverCache();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("snapshot parser preserves multiline/list facts and asterisk subjects, skips pruning incomplete snapshots, and gives re-saved cloud IDs fresh timestamps", async () => {
  const root = makeTempDir();
  clearMemoryObserverCache();
  try {
    const copilotHome = path.join(root, ".copilot");
    const evoHome = path.join(copilotHome, "evo");
    const sessionStateDir = path.join(copilotHome, "session-state");

    // 1. Multiline fact with list bullets + blank line before Citations and subject containing '*' must parse completely.
    const multilineFact = "Follow these steps:\n- Run lint first\n- Run focused tests\nVerify clean diff.";
    writeSessionFixture(sessionStateDir, "sess-multiline", {
      workspaceYaml: "repository: octo-org/demo\n",
      events: [
        {
          type: "system.message",
          timestamp: "2026-12-11T04:00:00.000Z",
          data: {
            content: [
              "<memories>",
              "## User memories for @octocat",
              "",
              "**wild*card**",
              "- Fact: Follow these steps:",
              "  - Run lint first",
              "  - Run focused tests",
              "",
              "  Verify clean diff.",
              '- Citations: User input: "follow steps"',
              "</memories>",
            ].join("\n"),
          },
        },
      ],
    });

    const multiCloud = {
      version: 1,
      user: {
        fetchedAt: "2026-12-11T04:05:00.000Z",
        lastFailedAt: "",
        limit: 200,
        memories: [
          {
            cloudId: "c-multi",
            scope: "user",
            subject: "wild*card",
            fact: multilineFact,
            firstSeenAt: "2026-12-11T03:50:00.000Z",
          },
        ],
      },
      repositories: {},
    };
    const multiRes = observeCopilotMemories({ sessionStateDir, copilotHome, evoHome, cloudCache: multiCloud });
    assert.equal(multiRes.memories.length, 1);
    assert.equal(multiRes.memories[0].subject, "wild*card");

    // 2. Incomplete snapshot (subject heading without - Fact:) must NOT prune omitted cloud memories.
    writeSessionFixture(sessionStateDir, "sess-incomplete", {
      workspaceYaml: "repository: octo-org/demo\n",
      events: [
        {
          type: "system.message",
          timestamp: "2026-12-11T04:15:00.000Z",
          data: {
            content: [
              "<memories>",
              "## User memories for @octocat",
              "",
              "**truncated entry without fact**",
              "</memories>",
            ].join("\n"),
          },
        },
      ],
    });
    const incompleteRes = observeCopilotMemories({ sessionStateDir, copilotHome, evoHome, cloudCache: multiCloud });
    assert.equal(incompleteRes.memories.some((m) => m.cloudId === "c-multi"), true);

    // 3. End-to-end sync -> observe: a fact re-saved remotely under a new cloudId gets a fresh firstSeenAt
    //    and is NOT pruned even when an older cloudId for the same fact existed before the latest snapshot.
    const root2 = makeTempDir();
    try {
      const ch2 = path.join(root2, ".copilot");
      const eh2 = path.join(ch2, "evo");
      const sd2 = path.join(ch2, "session-state");

      // Seed prior cloud cache with old ID before the snapshot.
      fs.mkdirSync(eh2, { recursive: true });
      fs.writeFileSync(
        path.join(eh2, "cloud-memories.json"),
        JSON.stringify({
          version: 1,
          user: {
            fetchedAt: "2026-12-10T01:00:00.000Z",
            lastFailedAt: "",
            limit: 200,
            memories: [
              {
                cloudId: "old-id-1",
                scope: "user",
                subject: "style",
                fact: "Use single quotes.",
                firstSeenAt: "2026-12-10T01:00:00.000Z",
              },
            ],
          },
          repositories: {},
        }),
        "utf8"
      );

      // Snapshot after old-id-1 omits "Use single quotes." (it was deleted before 2026-12-10T12:00:00Z).
      writeSessionFixture(sd2, "sess-after-del", {
        workspaceYaml: "repository: octo-org/demo\n",
        events: [
          {
            type: "system.message",
            timestamp: "2026-12-10T12:00:00.000Z",
            data: {
              content: [
                "<memories>",
                "## User memories for @octocat",
                "",
                "**other**",
                "- Fact: Keep diffs small.",
                "</memories>",
              ].join("\n"),
            },
          },
        ],
      });

      // Remote session re-saves "Use single quotes." under a brand-new cloudId ("new-id-2").
      const syncRes = await syncCloudMemories({
        evoHome: eh2,
        copilotHome: ch2,
        force: true,
        token: "tok",
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          json: async () => [
            { id: "keep-id", subject: "other", fact: "Keep diffs small.", scope: "user" },
            { id: "new-id-2", subject: "style", fact: "Use single quotes.", scope: "user" },
          ],
        }),
      });
      assert.equal(syncRes.ok, true);
      const cached = readCachedCloudMemories({ evoHome: eh2 });
      const resaved = cached.user.memories.find((m) => m.cloudId === "new-id-2");
      assert.ok(resaved);
      assert.notEqual(resaved.firstSeenAt, "2026-12-10T01:00:00.000Z");

      const observed = observeCopilotMemories({ sessionStateDir: sd2, copilotHome: ch2, evoHome: eh2 });
      assert.equal(
        observed.memories.some((m) => m.cloudId === "new-id-2" && m.fact === "Use single quotes."),
        true,
        "re-saved cloud fact under a new cloudId must remain visible after sync"
      );
    } finally {
      fs.rmSync(root2, { recursive: true, force: true });
    }
  } finally {
    clearMemoryObserverCache();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("collectKnownRepositories discovers repos across extraRepos, cloud cache, mine-state, and workspace.yaml, and syncCloudMemories syncs multiple repos while updating reason", async () => {
  const root = makeTempDir();
  clearMemoryObserverCache();
  try {
    const copilotHome = path.join(root, ".copilot");
    const evoHome = path.join(copilotHome, "evo");
    const sessionStateDir = path.join(copilotHome, "session-state");

    fs.mkdirSync(evoHome, { recursive: true });
    fs.writeFileSync(
      path.join(evoHome, "mine-state.json"),
      JSON.stringify({
        version: 1,
        sessions: {
          "s-mined": { minedAt: "2026-12-11T02:00:00.000Z", turnOffset: 4, repository: "org/mined-repo" },
        },
        importedExternalIds: {
          "ext-1": { importedAt: "2026-12-11T03:00:00.000Z", scope: "repository", repository: "org/imported-repo" },
        },
      }),
      "utf8"
    );
    writeSessionFixture(sessionStateDir, "sess-ws-1", {
      workspaceYaml: "repository: org/ws-repo\n",
      events: [
        {
          type: "tool.execution_start",
          timestamp: "2026-12-10T10:00:00.000Z",
          data: {
            toolCallId: "s1",
            toolName: "store_memory",
            arguments: {
              scope: "repository",
              repository: "org/ws-repo",
              subject: "build",
              fact: "Run npm test.",
              reason: "Old local reason.",
            },
          },
        },
        {
          type: "tool.execution_complete",
          timestamp: "2026-12-10T10:00:01.000Z",
          data: { toolCallId: "s1", success: true },
        },
      ],
    });

    const known = collectKnownRepositories({
      sessionStateDir,
      copilotHome,
      evoHome,
      extraRepos: ["org/current-repo", "ORG/CURRENT-REPO"],
    });
    assert.deepEqual(known, ["org/current-repo", "org/imported-repo", "org/mined-repo", "org/ws-repo"]);

    const syncRes = await syncCloudMemories({
      evoHome,
      copilotHome,
      repositories: known,
      token: "tok",
      fetchImpl: async (url) => {
        if (url.includes("/user/recent")) {
          return { ok: true, status: 200, json: async () => [] };
        }
        if (url.includes("/org/imported-repo/recent")) {
          return {
            ok: true,
            status: 200,
            json: async () => [
              { id: "imp-1", subject: "imported rule", fact: "Newly imported repo rule.", scope: "repository" },
            ],
          };
        }
        if (url.includes("/org/ws-repo/recent")) {
          return {
            ok: true,
            status: 200,
            json: async () => [
              {
                id: "ws-1",
                subject: "build",
                fact: "Run npm test.",
                reason: "Updated cloud reason.",
                scope: "repository",
              },
            ],
          };
        }
        return { ok: false, status: 403, json: async () => ({}) };
      },
    });
    assert.equal(syncRes.ok, true);
    assert.equal(syncRes.changed, true);
    assert.deepEqual(syncRes.syncedRepos, ["org/imported-repo", "org/ws-repo"]);

    const observed = observeCopilotMemories({ sessionStateDir, copilotHome, evoHome });
    assert.equal(
      observed.memories.some((m) => m.repository === "org/imported-repo" && m.subject === "imported rule"),
      true
    );
    const wsMem = observed.memories.find((m) => m.repository === "org/ws-repo" && m.fact === "Run npm test.");
    assert.equal(wsMem?.reason, "Updated cloud reason.");

    // Stale/failed cloud-cache repositories must NOT starve newer mine-state or workspace.yaml repos when capped.
    const staleCacheRepos = {};
    for (let i = 1; i <= 25; i += 1) {
      staleCacheRepos[`org/stale-${i}`] = {
        repository: `org/stale-${i}`,
        fetchedAt: "",
        lastFailedAt: "2026-12-01T00:00:00.000Z",
        limit: 200,
        memories: [],
      };
    }
    fs.writeFileSync(
      path.join(evoHome, "cloud-memories.json"),
      JSON.stringify({ version: 1, user: null, repositories: staleCacheRepos }),
      "utf8"
    );
    const prioritized = collectKnownRepositories({ sessionStateDir, copilotHome, evoHome, maxRepos: 5 });
    assert.deepEqual(prioritized.slice(0, 3), ["org/imported-repo", "org/mined-repo", "org/ws-repo"]);

    // Explicit syncCloudMemories({ repositories }) must sync >20 explicit repos without silently truncating.
    const manyRepos = Array.from({ length: 22 }, (_, idx) => `org/explicit-${idx + 1}`);
    const fetchedMany = new Set();
    const manyRes = await syncCloudMemories({
      evoHome,
      copilotHome,
      repositories: manyRepos,
      force: true,
      token: "tok",
      fetchImpl: async (url) => {
        const m = url.match(/\/org\/(explicit-\d+)\/recent/);
        if (m) fetchedMany.add(`org/${m[1]}`);
        return { ok: true, status: 200, json: async () => [] };
      },
    });
    assert.equal(manyRes.ok, true);
    assert.equal(fetchedMany.size, 22);
  } finally {
    clearMemoryObserverCache();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("observeCopilotMemories assigns cloudRank from /recent order and breaks same-timestamp ties by recency instead of A-Z", async () => {
  const root = makeTempDir();
  clearMemoryObserverCache();
  try {
    const copilotHome = path.join(root, ".copilot");
    const evoHome = path.join(copilotHome, "evo");
    const sessionStateDir = path.join(copilotHome, "session-state");

    await syncCloudMemories({
      evoHome,
      copilotHome,
      repository: "org/rank-repo",
      token: "tok",
      fetchImpl: async (url) => {
        if (url.includes("/user/recent")) return { ok: true, status: 200, json: async () => [] };
        if (url.includes("/org/rank-repo/recent")) {
          return {
            ok: true,
            status: 200,
            json: async () => [
              { id: "r-newest", subject: "zeta newest", fact: "Most recent repo memory.", scope: "repository" },
              { id: "r-middle", subject: "middle rule", fact: "Second most recent repo memory.", scope: "repository" },
              { id: "r-oldest", subject: "alpha oldest", fact: "Oldest repo memory.", scope: "repository" },
            ],
          };
        }
        return { ok: false, status: 404, json: async () => ({}) };
      },
    });

    const observed = observeCopilotMemories({
      sessionStateDir,
      copilotHome,
      evoHome,
      scope: "repository",
      repository: "org/rank-repo",
    });
    assert.deepEqual(
      observed.memories.map((m) => [m.subject, m.cloudRank]),
      [
        ["zeta newest", 0],
        ["middle rule", 1],
        ["alpha oldest", 2],
      ]
    );

    // Reordering in /recent must register as changed=true so Canvas refreshes its order.
    const reordered = await syncCloudMemories({
      evoHome,
      copilotHome,
      repository: "org/rank-repo",
      force: true,
      token: "tok",
      fetchImpl: async (url) => {
        if (url.includes("/user/recent")) return { ok: true, status: 200, json: async () => [] };
        if (url.includes("/org/rank-repo/recent")) {
          return {
            ok: true,
            status: 200,
            json: async () => [
              { id: "r-oldest", subject: "alpha oldest", fact: "Oldest repo memory.", scope: "repository" },
              { id: "r-newest", subject: "zeta newest", fact: "Most recent repo memory.", scope: "repository" },
              { id: "r-middle", subject: "middle rule", fact: "Second most recent repo memory.", scope: "repository" },
            ],
          };
        }
        return { ok: false, status: 404, json: async () => ({}) };
      },
    });
    assert.equal(reordered.changed, true);
    const observedAfter = observeCopilotMemories({
      sessionStateDir,
      copilotHome,
      evoHome,
      scope: "repository",
      repository: "org/rank-repo",
    });
    assert.deepEqual(
      observedAfter.memories.map((m) => [m.subject, m.cloudRank]),
      [
        ["alpha oldest", 0],
        ["zeta newest", 1],
        ["middle rule", 2],
      ]
    );
    assert.ok(observedAfter.cloud.repoFetchedAt["org/rank-repo"]);

    // Local-only memories lacking cloudRank with identical timestamps still fall back cleanly to A-Z without NaN.
    writeSessionFixture(sessionStateDir, "sess-local-tie", {
      workspaceYaml: "repository: org/local-only\n",
      events: [
        {
          type: "system.message",
          timestamp: "2026-12-10T10:00:00.000Z",
          data: {
            content: [
              "<memories>",
              "## Repository memories for `org/local-only`",
              "",
              "**zebra**",
              "- Fact: Zebra rule.",
              "",
              "**apple**",
              "- Fact: Apple rule.",
              "</memories>",
            ].join("\n"),
          },
        },
      ],
    });
    const localOnly = observeCopilotMemories({
      sessionStateDir,
      copilotHome,
      evoHome,
      scope: "repository",
      repository: "org/local-only",
    });
    assert.deepEqual(
      localOnly.memories.map((m) => m.subject),
      ["apple", "zebra"]
    );
  } finally {
    clearMemoryObserverCache();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
