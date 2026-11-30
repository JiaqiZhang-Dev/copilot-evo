import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  appendEvent,
  computeGdiBreakdown,
  computeGdiScore,
  computeSignalEdgeScore,
  configureSyncRepo,
  detectAuthorName,
  detectSourceLabel,
  exportBundle,
  extractPathsFromText,
  extractSignals,
  extractToolTargetKey,
  findGraduationCandidates,
  findSimilarAssets,
  getAssetRelationships,
  getPendingScoreDeltaTotal,
  graduateAsset,
  hasCorrectionOrPitfallCue,
  hasNegativeFeedbackCue,
  hasStrategyCue,
  importBundle,
  initStore,
  isActionToolName,
  isFollowUpEditTrajectory,
  isPrReviewCue,
  isSignalEdgeMuted,
  isTrivialToolFailure,
  loadSignalEdges,
  loadStore,
  manageAsset,
  markSessionsMined,
  maybeAutoPull,
  mineLocalSessionHistory,
  normalizeRepoSlug,
  readRecentEvents,
  recordAssetOutcome,
  recordAssetRecalls,
  recordSignalEdgeOutcome,
  recordSignalEdgeRecalls,
  runAssetValidation,
  selectAssets,
  setEventSessionContext,
  shouldNudgePostToolUse,
  shouldReflectOnAgentStop,
  solidifyAsset,
  stripRuntimePromptMetadata,
  syncRepoPull,
  syncRepoPush,
  syncScoreDeltasOnly,
} from "../com.github.copilot/extensions/copilot-evo/store.mjs";

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "copilot-evo-test-"));
}

test("initStore seeds starter rules without overwriting existing ones", () => {
  const home = makeTempDir();
  try {
    initStore({ evoHome: home });
    const store1 = loadStore(home);
    assert.ok(store1.rules.some((r) => r.id === "exp-verify-before-claim"));

    const customRules = store1.rules.map((r) =>
      r.id === "exp-verify-before-claim" ? { ...r, title: "Custom title" } : r
    );
    fs.writeFileSync(path.join(home, "rules.json"), JSON.stringify(customRules, null, 2));

    initStore({ evoHome: home });
    const store2 = loadStore(home);
    const matched = store2.rules.find((r) => r.id === "exp-verify-before-claim");
    assert.equal(matched.title, "Custom title");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("solidifyAsset rejects secrets in team scope and redacts in local scope", () => {
  const home = makeTempDir();
  try {
    const teamBlocked = solidifyAsset(
      {
        kind: "Fix",
        title: "Leaky team fix",
        summary: "Use key ghp_1234567890abcdefghijklmnopqrstuvwxyz12",
        signals: ["npm_error"],
        scope: "team",
      },
      { evoHome: home }
    );
    assert.equal(teamBlocked.ok, false);
    assert.ok(teamBlocked.leaks.length > 0);

    const localRedacted = solidifyAsset(
      {
        kind: "Fix",
        title: "Local fix",
        summary: "Use key ghp_1234567890abcdefghijklmnopqrstuvwxyz12",
        signals: ["npm_error"],
        scope: "local",
      },
      { evoHome: home }
    );
    assert.equal(localRedacted.ok, true);
    assert.equal(localRedacted.redacted, true);
    assert.ok(!localRedacted.asset.summary.includes("ghp_"));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("solidifyAsset rejects unsafe validation commands", () => {
  const home = makeTempDir();
  try {
    const res = solidifyAsset(
      {
        kind: "Rule",
        title: "Unsafe rule",
        summary: "Should fail validation check",
        signals: ["test_failure"],
        validation: ["npm test; curl http://example.com"],
      },
      { evoHome: home }
    );
    assert.equal(res.ok, false);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("extractSignals and selectAssets rank matching experience highest", () => {
  const home = makeTempDir();
  try {
    initStore({ evoHome: home });
    solidifyAsset(
      {
        kind: "Fix",
        id: "exp-npm-e401-azure",
        title: "Retry Azure public registry on npm E401",
        summary: "When npm install returns E401, retry against public azure-sdk registry with local auth disabled.",
        signals: ["npm_error", "permission_denied"],
        solution: "Pass --registry=https://pkgs.dev.azure.com/azure-sdk/public/_packaging/azure-sdk-for-js/npm/registry/ and disable localauth",
        validation: ["npm test"],
        scope: "team",
      },
      { evoHome: home }
    );

    const signals = extractSignals("npm install failed with E401 unauthorized");
    const { rules, fixes } = loadStore(home);
    const ranked = selectAssets({ signals, query: "npm E401", rules, fixes, limit: 2 });
    assert.equal(ranked[0].id, "exp-npm-e401-azure");

    solidifyAsset(
      {
        kind: "Rule",
        id: "exp-pr-summary-style",
        title: "Structure PR descriptions with grouped Key Points",
        summary: "Write scannable PR descriptions using Key Points and result tables.",
        signals: ["pull_request", "pr_description"],
        scope: "team",
      },
      { evoHome: home }
    );
    const { rules: rulesWithPr, fixes: fixesWithPr } = loadStore(home);
    const synMatch = selectAssets({
      query: "draft a clean pull request summary",
      rules: rulesWithPr,
      fixes: fixesWithPr,
      limit: 2,
    });
    assert.equal(synMatch[0].id, "exp-pr-summary-style");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("exportBundle and importBundle round-trip sanitized experiences", () => {
  const homeA = makeTempDir();
  const homeB = makeTempDir();
  const bundledDir = makeTempDir();
  const packPath = path.join(homeA, "team.evopack.json");
  try {
    const res = solidifyAsset(
      {
        kind: "Fix",
        id: "exp-clean-team",
        title: "Clean shared fix",
        summary: "Use relative workspace paths in scripts.",
        signals: ["path_error"],
        validation: ["node --test"],
        scope: "team",
      },
      { evoHome: homeA, bundledDir }
    );
    assert.match(res.preview, /\[EXP · Fix:exp-clean-team\]/);

    const exp = exportBundle(homeA, { scope: "team", outputPath: packPath });
    assert.equal(exp.ok, true);
    assert.equal(exp.bundle.fixes.length, 1);

    initStore({ evoHome: homeB, bundledDir });
    const imp = importBundle(homeB, { inputPath: packPath });
    assert.equal(imp.ok, true);
    assert.equal(imp.imported, 1);

    const storeB = loadStore(homeB);
    assert.ok(storeB.fixes.some((f) => f.id === "exp-clean-team"));
  } finally {
    fs.rmSync(homeA, { recursive: true, force: true });
    fs.rmSync(homeB, { recursive: true, force: true });
    fs.rmSync(bundledDir, { recursive: true, force: true });
  }
});

test("solidifyAsset enforces English-only text for Rules and Fixes", () => {
  const home = makeTempDir();
  try {
    const rejected = solidifyAsset(
      {
        kind: "Rule",
        title: "中文经验标题",
        summary: "以后代码实现都要参考现有设计规范",
        signals: ["coding_style"],
        scope: "team",
      },
      { evoHome: home }
    );
    assert.equal(rejected.ok, false);
    assert.match(rejected.error, /English/i);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("hasStrategyCue and extractSignals distinguish rule cues from unrelated prompts", () => {
  assert.equal(hasStrategyCue("以后遇到这个问题都这么处理"), true);
  assert.equal(hasStrategyCue("Always run targeted tests before pushing"), true);
  assert.equal(hasStrategyCue("hello"), false);
  assert.deepEqual(extractSignals("hello world", [], { includePlatform: false }), []);
});

test("syncRepoPush and syncRepoPull round-trip team assets across clones", async () => {
  const root = makeTempDir();
  const bareDir = path.join(root, "remote.git");
  const seedDir = path.join(root, "seed");
  const cloneA = path.join(root, "clone-a");
  const cloneB = path.join(root, "clone-b");
  const homeA = path.join(root, "evo-a");
  const homeB = path.join(root, "evo-b");
  const bundledDir = path.join(root, "empty-bundled");
  fs.mkdirSync(bundledDir, { recursive: true });

  try {
    execFileSync("git", ["init", "--bare", "-b", "main", bareDir]);
    execFileSync("git", ["clone", bareDir, seedDir]);
    execFileSync("git", ["-C", seedDir, "config", "user.name", "Test"]);
    execFileSync("git", ["-C", seedDir, "config", "user.email", "test@example.com"]);
    fs.mkdirSync(path.join(seedDir, "assets", "experiences"), { recursive: true });
    fs.writeFileSync(path.join(seedDir, "assets", "experiences", "team-rules.json"), "[]\n");
    fs.writeFileSync(path.join(seedDir, "assets", "experiences", "team-fixes.json"), "[]\n");
    execFileSync("git", ["-C", seedDir, "add", "."]);
    execFileSync("git", ["-C", seedDir, "commit", "-m", "init"]);
    execFileSync("git", ["-C", seedDir, "push", "-u", "origin", "main"]);

    execFileSync("git", ["clone", bareDir, cloneA]);
    execFileSync("git", ["-C", cloneA, "config", "user.name", "Test"]);
    execFileSync("git", ["-C", cloneA, "config", "user.email", "test@example.com"]);
    execFileSync("git", ["clone", bareDir, cloneB]);

    solidifyAsset(
      {
        kind: "Rule",
        id: "exp-synced-rule",
        title: "Synced team rule",
        summary: "Always validate before pushing.",
        signals: ["git_error"],
        scope: "team",
      },
      { evoHome: homeA, bundledDir }
    );
    solidifyAsset(
      {
        kind: "Knowledge",
        id: "exp-synced-knowledge",
        title: "GitHub Actions check_suite quirk",
        summary: "GitHub Actions does not fire check_suite events for github-actions workflow runs.",
        signals: ["github-actions", "check_suite", "workflow_run"],
        strategy: ["Subscribe to both check_suite and workflow_run completed events."],
        scope: "team",
      },
      { evoHome: homeA, bundledDir }
    );

    const pushRes = await syncRepoPush(homeA, { repoPath: cloneA });
    assert.equal(pushRes.ok, true);
    assert.equal(pushRes.pushed, true);
    assert.equal(pushRes.knowledgeCount, 1);

    initStore({ evoHome: homeB, bundledDir });
    const pullRes = await syncRepoPull(homeB, { repoPath: cloneB });
    assert.equal(pullRes.ok, true);
    assert.equal(pullRes.imported, 2);
    const storeB = loadStore(homeB);
    assert.ok(storeB.rules.some((r) => r.id === "exp-synced-rule"));
    assert.ok(storeB.knowledge.some((k) => k.id === "exp-synced-knowledge"));

    // Both clones record local outcome deltas and merge without losing counts.
    recordAssetOutcome(homeA, ["exp-synced-rule"], "success", "cloneA_hit");
    recordAssetOutcome(homeB, ["exp-synced-rule"], "success", "cloneB_hit");
    await syncRepoPush(homeA, { repoPath: cloneA });
    const pushB2 = await syncRepoPush(homeB, { repoPath: cloneB });
    assert.equal(pushB2.pushed, true);

    await syncRepoPull(homeA, { repoPath: cloneA });
    const afterA = loadStore(homeA).rules.find((r) => r.id === "exp-synced-rule");
    const afterB = loadStore(homeB).rules.find((r) => r.id === "exp-synced-rule");
    assert.equal(afterA.successCount, 3);
    assert.equal(afterB.successCount, 3);

    // Deleting a team experience and pushing removes it from the remote team store.
    const delTeam = manageAsset("delete", "exp-synced-knowledge", { evoHome: homeA, bundledDir });
    assert.equal(delTeam.ok, true);
    assert.equal(delTeam.wasTeam, true);
    await syncRepoPull(homeA, { repoPath: cloneA });
    assert.ok(!loadStore(homeA).knowledge.some((k) => k.id === "exp-synced-knowledge"));
    const pushDel = await syncRepoPush(homeA, { repoPath: cloneA });
    assert.equal(pushDel.pushed, true);
    assert.equal(pushDel.knowledgeCount, 0);
    await syncRepoPull(homeA, { repoPath: cloneA });
    assert.ok(!loadStore(homeA).knowledge.some((k) => k.id === "exp-synced-knowledge"));
    assert.equal(afterA.pendingSuccessDelta, undefined);

    // syncScoreDeltasOnly pushes score deltas for existing remote items without pushing new unconfirmed entries.
    solidifyAsset(
      {
        kind: "Rule",
        id: "exp-unpushed-draft",
        title: "Unpushed local rule",
        summary: "Should stay local and not be pushed by score delta sync.",
        signals: ["style"],
        scope: "local",
      },
      { evoHome: homeA, bundledDir }
    );
    recordAssetOutcome(homeA, ["exp-synced-rule"], "success", "auto_hit");
    assert.equal(getPendingScoreDeltaTotal(homeA), 1);
    const deltaPush = await syncScoreDeltasOnly(homeA, { repoPath: cloneA });
    assert.equal(deltaPush.pushed, true);
    assert.equal(getPendingScoreDeltaTotal(homeA), 0);

    const autoPull = await maybeAutoPull(homeB, { repoPath: cloneB, intervalMs: 0 });
    assert.equal(autoPull.ran, true);
    const throttledPull = await maybeAutoPull(homeB, { repoPath: cloneB, intervalMs: 60000 });
    assert.equal(throttledPull.ran, false);
    const finalB = loadStore(homeB).rules;
    assert.equal(finalB.find((r) => r.id === "exp-synced-rule").successCount, 4);
    assert.ok(!finalB.some((r) => r.id === "exp-unpushed-draft"));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("repoScope filters repo-specific assets and boosts exact repo matches", () => {
  const home = makeTempDir();
  const bundledDir = makeTempDir();
  try {
    assert.equal(normalizeRepoSlug("https://user:secret@github.com/Azure/typespec-azure.git"), "Azure/typespec-azure");
    assert.equal(normalizeRepoSlug("git@github.com:JiaqiZhang-Dev/copilot-evo.git"), "JiaqiZhang-Dev/copilot-evo");
    assert.equal(normalizeRepoSlug("*"), "*");

    solidifyAsset(
      {
        kind: "Rule",
        id: "exp-global",
        title: "Global rule",
        summary: "Applies everywhere.",
        signals: ["build_error"],
        repoScope: "*",
        scope: "team",
      },
      { evoHome: home, bundledDir }
    );
    solidifyAsset(
      {
        kind: "Rule",
        id: "exp-tspec-only",
        title: "TypeSpec repo rule",
        summary: "Applies only in typespec-azure.",
        signals: ["build_error"],
        repoScope: "Azure/typespec-azure",
        scope: "team",
      },
      { evoHome: home, bundledDir }
    );

    const { rules, fixes } = loadStore(home);
    const inOtherRepo = selectAssets({ signals: ["build_error"], repo: "Other/repo", rules, fixes, limit: 5 });
    assert.deepEqual(inOtherRepo.map((a) => a.id), ["exp-global"]);

    const inTspecRepo = selectAssets({ signals: ["build_error"], repo: "Azure/typespec-azure", rules, fixes, limit: 5 });
    assert.equal(inTspecRepo[0].id, "exp-tspec-only");
    assert.ok(inTspecRepo.some((a) => a.id === "exp-global"));

    assert.equal(isPrReviewCue("review PR #17611"), true);
    const reviewSignals = extractSignals("review PR #17611", [], { includePlatform: false });
    assert.ok(reviewSignals.includes("pr_review"));
    assert.ok(extractSignals("create pull request with a clear pr description", [], { includePlatform: false }).includes("pull_request"));
    assert.ok(extractSignals("update pr description", [], { includePlatform: false }).includes("pr_description"));
    assert.ok(extractSignals("update SECURITY.md documentation", [], { includePlatform: false }).includes("documentation"));
    assert.ok(extractSignals("edit README.md", [], { includePlatform: false }).includes("markdown"));
    const reviewMatched = selectAssets({
      signals: reviewSignals,
      query: "review PR #17611",
      repo: "Azure/typespec-azure",
      isReview: true,
      rules,
      fixes,
      limit: 5,
    });
    assert.ok(reviewMatched.some((a) => a.id === "exp-tspec-only"));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(bundledDir, { recursive: true, force: true });
  }
});

test("score rank, pin/vote feedback, and Rule/Fix lineage work together", () => {
  const home = makeTempDir();
  const bundledDir = makeTempDir();
  try {
    solidifyAsset(
      {
        kind: "Rule",
        id: "exp-base-strategy",
        title: "Base strategy",
        summary: "Original approach.",
        signals: ["npm_error"],
        scope: "team",
      },
      { evoHome: home, bundledDir }
    );
    solidifyAsset(
      {
        kind: "Fix",
        id: "exp-derived-fix",
        title: "Derived fix",
        summary: "Concrete verified fix.",
        signals: ["npm_error"],
        ruleId: "exp-base-strategy",
        validation: ["npm test"],
        scope: "team",
      },
      { evoHome: home, bundledDir }
    );
    solidifyAsset(
      {
        kind: "Rule",
        id: "exp-v2-strategy",
        title: "Refined strategy v2",
        summary: "Supersedes base strategy.",
        signals: ["npm_error"],
        parentId: "exp-base-strategy",
        supersedes: "exp-base-strategy",
        scope: "team",
      },
      { evoHome: home, bundledDir }
    );

    const baseInspect = manageAsset("inspect", "exp-base-strategy", { evoHome: home, bundledDir });
    assert.equal(baseInspect.relationships.children.length, 2);
    assert.equal(baseInspect.relationships.supersededBy[0].id, "exp-v2-strategy");
    assert.ok(baseInspect.relationships.sharedSignals.length >= 2);
    assert.equal(baseInspect.asset.successCount, 3);

    const updated = recordAssetOutcome(home, ["exp-derived-fix"], "success", "test_recovery");
    assert.deepEqual(updated, ["exp-derived-fix"]);
    assert.equal(hasNegativeFeedbackCue("这个方案不对，还是报错"), true);
    assert.equal(hasNegativeFeedbackCue("Looks good"), false);
    assert.equal(hasStrategyCue("we should bump version across envs"), true);
    assert.equal(hasCorrectionOrPitfallCue("the commit can not show in comment"), true);
    assert.equal(hasCorrectionOrPitfallCue("这里看不到链接"), true);
    assert.equal(hasCorrectionOrPitfallCue("Looks good, thanks"), false);
    assert.equal(extractToolTargetKey("view", { path: "README.md" }), "");
    assert.equal(extractToolTargetKey("edit", { path: "C:\\repo\\README.md" }), "file:c:\\repo\\readme.md");
    assert.equal(extractToolTargetKey("reply_to_review_thread", { thread_id: "PRRT_123" }), "pr_thread:PRRT_123");
    assert.equal(extractToolTargetKey("powershell", { command: "gh api repos/o/r/pulls/comments/4610709428 -X PATCH" }), "gh_comment:4610709428");
    assert.equal(extractToolTargetKey("powershell", { command: "gh pr edit 17679 --body-file -" }), "gh_pr_edit:17679");
    assert.equal(isActionToolName("view"), false);
    assert.equal(isActionToolName("edit"), true);
    assert.equal(isActionToolName("powershell", { command: "gh pr diff 17611" }), false);
    assert.equal(isActionToolName("powershell", { command: "npm test" }), true);
    assert.equal(shouldNudgePostToolUse({ turnIndex: 1, turnActionTools: 0 }), false);
    assert.equal(shouldNudgePostToolUse({ turnIndex: 1, turnActionTools: 1 }), true);
    assert.equal(shouldNudgePostToolUse({ turnIndex: 1, turnActionTools: 1, solidifiedTurn: 1 }), false);
    assert.equal(shouldNudgePostToolUse({ turnIndex: 1, turnActionTools: 1, lastNudgeTurn: 1 }), false);
    assert.equal(
      isFollowUpEditTrajectory({
        turnIndex: 1,
        priorActionTurns: 0,
        prompt: "what about the evolution agent design doc?",
        targetKey: "file:c:\\repo\\docs\\design.md",
      }),
      false
    );
    assert.equal(
      isFollowUpEditTrajectory({
        turnIndex: 3,
        priorActionTurns: 1,
        prompt: "what about the evolution agent design doc?",
        targetKey: "file:c:\\repo\\docs\\design.md",
        priorActionTargets: new Set(["file:c:\\repo\\src\\agent.ts"]),
      }),
      true
    );
    assert.equal(shouldReflectOnAgentStop({ turnIndex: 2, turnActionTools: 1, turnHadFollowUpEdit: true }, false), true);
    assert.equal(shouldReflectOnAgentStop({ turnIndex: 2, turnActionTools: 1, turnHadFollowUpEdit: true }, true), false);
    assert.equal(shouldReflectOnAgentStop({ turnIndex: 2, turnActionTools: 1, turnHadFollowUpEdit: true, solidifiedTurn: 2 }, false), false);
    assert.equal(shouldReflectOnAgentStop({ turnIndex: 2, turnActionTools: 1 }, false), false);
    const beforeRecallSuccess = loadStore(home).fixes.find((f) => f.id === "exp-derived-fix").successCount;
    recordAssetRecalls(home, ["exp-derived-fix", "exp-base-strategy"]);
    const afterRecall = loadStore(home).fixes.find((f) => f.id === "exp-derived-fix");
    assert.equal(afterRecall.recallCount, 1);
    assert.equal(afterRecall.successCount, beforeRecallSuccess);
    assert.equal(isTrivialToolFailure("create", "File already exists"), true);
    assert.equal(isTrivialToolFailure("edit", "No match found: old_str not found"), true);
    assert.equal(isTrivialToolFailure("powershell", "npm ERR! code E401"), false);

    const beforeScore = computeGdiScore(baseInspect.asset);
    const pinned = manageAsset("pin", "exp-derived-fix", { evoHome: home, bundledDir });
    assert.ok(pinned.gdiScore > beforeScore);

    const breakdown = computeGdiBreakdown(pinned.asset, loadStore(home).rules.concat(loadStore(home).fixes));
    assert.ok(["S", "A", "B", "C"].includes(breakdown.tier));
    assert.equal(breakdown.winRate, 100);

    const { rules, fixes } = loadStore(home);
    const active = selectAssets({ signals: ["npm_error"], rules, fixes, limit: 5 });
    assert.equal(active[0].id, "exp-derived-fix");
    assert.ok(!active.some((a) => a.id === "exp-base-strategy"));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(bundledDir, { recursive: true, force: true });
  }
});

test("solidifyAsset supports Rule/Fix with exp- prefix", () => {
  const home = makeTempDir();
  const bundledDir = makeTempDir();
  try {
    const rule = solidifyAsset(
      {
        kind: "Rule",
        title: "Prefer concise comments",
        summary: "Keep code comments short and clear across repositories.",
        signals: ["code_style"],
        scope: "team",
      },
      { evoHome: home, bundledDir }
    );
    assert.equal(rule.ok, true);
    assert.ok(rule.asset.id.startsWith("exp-"));
    assert.equal(rule.asset.type, "Rule");
    assert.equal(detectSourceLabel(undefined), "chat");
    assert.ok(typeof detectAuthorName(process.cwd()) === "string");

    const ghDir = makeTempDir();
    const prevGhDir = process.env.GH_CONFIG_DIR;
    const prevEvoAuthor = process.env.COPILOT_EVO_AUTHOR;
    try {
      delete process.env.COPILOT_EVO_AUTHOR;
      process.env.GH_CONFIG_DIR = ghDir;
      fs.writeFileSync(path.join(ghDir, "hosts.yml"), "github.com:\n    user: OctoDev\n", "utf8");
      assert.equal(detectAuthorName(process.cwd()), "OctoDev");
    } finally {
      if (prevGhDir === undefined) delete process.env.GH_CONFIG_DIR;
      else process.env.GH_CONFIG_DIR = prevGhDir;
      if (prevEvoAuthor === undefined) delete process.env.COPILOT_EVO_AUTHOR;
      else process.env.COPILOT_EVO_AUTHOR = prevEvoAuthor;
      fs.rmSync(ghDir, { recursive: true, force: true });
    }

    // Updating an experience with an ID longer than 48 chars must update in place, not truncate.
    const longId = "exp-very-long-experience-identifier-exceeding-forty-eight-chars-1234";
    solidifyAsset(
      { kind: "Rule", id: longId, title: "Long ID rule", summary: "Initial summary text.", signals: ["test"], scope: "local" },
      { evoHome: home, bundledDir }
    );
    const updated = solidifyAsset(
      { kind: "Rule", id: longId, title: "Long ID rule", summary: "Refined summary text.", signals: ["test"], scope: "local" },
      { evoHome: home, bundledDir }
    );
    assert.equal(updated.asset.id, longId);
    assert.equal(updated.asset.successCount, 1);
    assert.equal(loadStore(home).rules.filter((r) => r.id === longId).length, 1);

    solidifyAsset(
      {
        kind: "Rule",
        id: "exp-bare-sha-github",
        title: "Leave commit SHAs unwrapped in GitHub comments",
        summary: "GitHub treats backtick-wrapped commit SHAs as inline code instead of auto-linking them.",
        signals: ["github", "pr_comment", "commit_sha"],
        scope: "team",
      },
      { evoHome: home, bundledDir }
    );
    const nearDup = solidifyAsset(
      {
        kind: "Rule",
        title: "Do not wrap commit SHA in backticks in GitHub comments",
        summary: "GitHub fails to link commit SHAs wrapped in backticks in PR comments.",
        signals: ["github", "pr_comment", "commit_sha"],
        scope: "local",
      },
      { evoHome: home, bundledDir }
    );
    assert.equal(nearDup.ok, false);
    assert.equal(nearDup.duplicateDetected, true);
    assert.equal(nearDup.similarCandidates[0].id, "exp-bare-sha-github");

    const distinctRule = solidifyAsset(
      {
        kind: "Rule",
        title: "Redeploy server when tenant prompts change",
        summary: "ChatService loads tenant prompts at startup so server needs redeployment.",
        signals: ["qa_bot", "deploy_dev", "tenant_prompts"],
        scope: "local",
      },
      { evoHome: home, bundledDir }
    );
    assert.equal(distinctRule.ok, true);
    assert.equal(findSimilarAssets({ type: "Rule", title: "Unrelated topic", signals: ["other"] }, loadStore(home).rules).length, 0);

    // Knowledge category: fair quality score & in-place reclassification across category files.
    const kn = solidifyAsset(
      {
        kind: "Knowledge",
        id: "exp-knowledge-reclassify",
        title: "ChatService loads tenant prompts at startup",
        summary: "Server injects prompts/tenants/*.md as [skill] on each request, so tenant prompt edits require redeploying server.",
        signals: ["qa_bot", "tenant_prompts"],
        strategy: ["Redeploy both chat_agent and server when tenant prompts change."],
        references: ["https://github.com/Azure/azure-sdk-tools/pull/17496"],
        scope: "local",
      },
      { evoHome: home, bundledDir }
    );
    assert.equal(kn.ok, true);
    assert.equal(kn.asset.type, "Knowledge");
    assert.equal(kn.asset.references[0].label, "Azure/azure-sdk-tools#17496 (PR)");
    const knQuality = computeGdiBreakdown(kn.asset, loadStore(home).knowledge);
    assert.equal(knQuality.quality, 100);
    assert.ok(loadStore(home).knowledge.some((k) => k.id === "exp-knowledge-reclassify"));

    const badLink = solidifyAsset(
      {
        kind: "Knowledge",
        title: "Unsafe reference test",
        summary: "Verify unsafe localhost links are rejected cleanly.",
        signals: ["security", "links"],
        references: ["http://127.0.0.1:8080/secret"],
        scope: "local",
      },
      { evoHome: home, bundledDir }
    );
    assert.equal(badLink.ok, false);

    const movedToRule = solidifyAsset(
      {
        kind: "Rule",
        id: "exp-knowledge-reclassify",
        title: "Redeploy server when tenant prompts change",
        summary: "Server injects prompts/tenants/*.md as [skill] on each request, so tenant prompt edits require redeploying server.",
        signals: ["qa_bot", "tenant_prompts"],
        strategy: ["Check prompts/tenants changes.", "Redeploy both chat_agent and server."],
        scope: "local",
      },
      { evoHome: home, bundledDir }
    );
    assert.equal(movedToRule.ok, true);
    assert.equal(movedToRule.asset.successCount, 1);
    assert.ok(!loadStore(home).knowledge.some((k) => k.id === "exp-knowledge-reclassify"));
    assert.ok(loadStore(home).rules.some((r) => r.id === "exp-knowledge-reclassify"));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(bundledDir, { recursive: true, force: true });
  }
});

test("runAssetValidation executes whitelisted command and updates outcome", async () => {
  const home = makeTempDir();
  const bundledDir = makeTempDir();
  try {
    solidifyAsset(
      {
        kind: "Fix",
        id: "exp-arena-check",
        title: "Validation check",
        summary: "Verify safe node command runs in validation bench.",
        signals: ["test_failure"],
        validation: ['node -e "process.exit(0)"'],
        scope: "team",
      },
      { evoHome: home, bundledDir }
    );
    const res = await runAssetValidation(home, "exp-arena-check", process.cwd());
    assert.equal(res.ok, true);
    assert.equal(res.passed, true);
    const updated = loadStore(home).fixes.find((f) => f.id === "exp-arena-check");
    assert.equal(updated.successCount, 2);

    setEventSessionContext(() => ({
      sessionId: "623e92ec-test-session",
      sessionName: "Test Session",
      repo: "JiaqiZhang-Dev/copilot-evo",
      project: "JiaqiZhang-Dev/copilot-evo",
    }));
    try {
      recordAssetOutcome(home, ["exp-arena-check"], "success", "session_tag_check");
      const evs = readRecentEvents(home, 5);
      assert.equal(evs[0].sessionId, "623e92ec-test-session");
      assert.equal(evs[0].sessionName, "Test Session");
      assert.equal(evs[0].repo, "JiaqiZhang-Dev/copilot-evo");
    } finally {
      setEventSessionContext(null);
    }

    for (let i = 0; i < 6; i++) {
      appendEvent(home, { event: "recall", seq: i }, { maxEvents: 4, forcePruneCheck: true });
    }
    const capped = readRecentEvents(home, 20);
    assert.equal(capped.length, 4);
    assert.equal(capped[0].seq, 5);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(bundledDir, { recursive: true, force: true });
  }
});

test("stripRuntimePromptMetadata removes Copilot Desktop wrapper tags", () => {
  const raw = [
    "[[PLAN]] <copilot_tauri_workspace>",
    "Branch fields are JSON strings. Decode them exactly for Git/tool arguments.",
    "project_session_id: abc-123",
    "</copilot_tauri_workspace>",
    "<current_datetime>2026-11-30T10:00:00Z</current_datetime>",
    "<system_reminder>internal</system_reminder>",
    "Why are there no required reviewers on PR #17710?",
  ].join("\n");
  assert.equal(stripRuntimePromptMetadata(raw), "Why are there no required reviewers on PR #17710?");
});

test("initStore defaults to local-only without bundling team experiences and configureSyncRepo connects/disconnects", async () => {
  const home = makeTempDir();
  const remoteBare = makeTempDir();
  const seedClone = makeTempDir();
  try {
    execFileSync("git", ["init", "--bare", "-b", "main", remoteBare], { stdio: "ignore" });
    execFileSync("git", ["clone", remoteBare, seedClone], { stdio: "ignore" });
    execFileSync("git", ["-C", seedClone, "config", "user.name", "Test User"], { stdio: "ignore" });
    execFileSync("git", ["-C", seedClone, "config", "user.email", "test@example.com"], { stdio: "ignore" });
    fs.mkdirSync(path.join(seedClone, "assets", "experiences"), { recursive: true });
    fs.writeFileSync(
      path.join(seedClone, "assets", "experiences", "team-rules.json"),
      JSON.stringify([
        {
          id: "exp-external-team-rule",
          kind: "Rule",
          title: "External team rule",
          summary: "Pulled only from configured private team repo.",
          signals: ["deploy"],
          scope: "team",
          successCount: 2,
          failureCount: 0,
        },
      ], null, 2)
    );
    execFileSync("git", ["-C", seedClone, "add", "."], { stdio: "ignore" });
    execFileSync("git", ["-C", seedClone, "commit", "-m", "Seed team repo"], { stdio: "ignore" });
    execFileSync("git", ["-C", seedClone, "push", "-u", "origin", "main"], { stdio: "ignore" });

    initStore({ evoHome: home });
    const initialStore = loadStore(home);
    assert.equal(initialStore.config.syncRepo, "");
    assert.equal(initialStore.rules.filter((r) => r.scope === "team").length, 0);

    const connectRes = await configureSyncRepo(home, { repo: remoteBare });
    assert.equal(connectRes.ok, true);
    assert.equal(connectRes.imported, 1);

    const syncedStore = loadStore(home);
    assert.ok(syncedStore.rules.some((r) => r.id === "exp-external-team-rule"));
    assert.equal(syncedStore.config.syncRepo, remoteBare);

    const failRes = await configureSyncRepo(home, { repo: "file:///nonexistent/copilot-evo-missing.git" });
    assert.equal(failRes.ok, false);
    assert.equal(loadStore(home).config.syncRepo, remoteBare);

    const disconnectRes = await configureSyncRepo(home, { repo: "" });
    assert.equal(disconnectRes.ok, true);
    assert.equal(disconnectRes.disconnected, true);
    assert.equal(disconnectRes.removedTeamCount, 1);
    const afterDisconnect = loadStore(home);
    assert.equal(afterDisconnect.config.syncRepo, "");
    assert.equal(afterDisconnect.config.lastAutoPullAt, "");
    assert.equal(afterDisconnect.rules.some((r) => r.id === "exp-external-team-rule"), false);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(remoteBare, { recursive: true, force: true });
    fs.rmSync(seedClone, { recursive: true, force: true });
  }
});

test("findGraduationCandidates and graduateAsset write .github/ artifacts and suppress redundant recall", () => {
  const home = makeTempDir();
  const bundledDir = makeTempDir();
  const repoDir = makeTempDir();
  try {
    execFileSync("git", ["init", repoDir], { stdio: "ignore" });
    execFileSync("git", ["-C", repoDir, "remote", "add", "origin", "https://github.com/Azure/typespec-azure.git"], {
      stdio: "ignore",
    });

    solidifyAsset(
      {
        kind: "Rule",
        id: "exp-repo-rule-grad",
        title: "Use workspace pnpm filter",
        summary: "Run package tests with pnpm --filter instead of root test.",
        signals: ["pnpm", "test_failure"],
        strategy: ["Run pnpm --filter <pkg> test."],
        repoScope: "Azure/typespec-azure",
        scope: "team",
      },
      { evoHome: home, bundledDir }
    );
    solidifyAsset(
      {
        kind: "Fix",
        id: "exp-repo-fix-grad",
        title: "Regenerate scenario suites after emitter edit",
        summary: "Scenario wrapper test files must be regenerated when emitter markdown scenarios change.",
        signals: ["typespec-go", "vitest"],
        strategy: ["Edit scenario markdown.", "Run gen:scenario-suites.", "Run vitest."],
        validation: ["npm test"],
        repoScope: "Azure/typespec-azure",
        scope: "team",
      },
      { evoHome: home, bundledDir }
    );

    recordAssetOutcome(home, ["exp-repo-rule-grad", "exp-repo-fix-grad"], "success", "verified");
    recordAssetOutcome(home, ["exp-repo-rule-grad", "exp-repo-fix-grad"], "success", "verified");

    const store = loadStore(home);
    const candidates = findGraduationCandidates({
      rules: store.rules,
      fixes: store.fixes,
      knowledge: store.knowledge,
      repo: "Azure/typespec-azure",
    });
    assert.equal(candidates.length, 2);
    assert.equal(
      candidates.find((c) => c.asset.id === "exp-repo-rule-grad").recommendation.targetPath,
      ".github/copilot-instructions.md"
    );
    assert.equal(
      candidates.find((c) => c.asset.id === "exp-repo-fix-grad").recommendation.targetType,
      "skill"
    );

    const preview = graduateAsset(home, "exp-repo-rule-grad", { workingDirectory: repoDir, write: false });
    assert.equal(preview.ok, true);
    assert.equal(preview.preview, true);
    assert.equal(fs.existsSync(path.join(repoDir, ".github", "copilot-instructions.md")), false);

    const appliedRule = graduateAsset(home, "exp-repo-rule-grad", { workingDirectory: repoDir, write: true });
    assert.equal(appliedRule.ok, true);
    assert.equal(appliedRule.graduated, true);
    const instrText = fs.readFileSync(path.join(repoDir, ".github", "copilot-instructions.md"), "utf8");
    assert.match(instrText, /Use workspace pnpm filter/);
    assert.match(instrText, /copilot-evo: exp-repo-rule-grad/);

    const appliedSkill = graduateAsset(home, "exp-repo-fix-grad", { workingDirectory: repoDir, write: true });
    assert.equal(appliedSkill.ok, true);
    assert.ok(fs.existsSync(path.join(repoDir, ".github", "skills", "repo-fix-grad", "SKILL.md")));

    const afterStore = loadStore(home);
    const recalled = selectAssets({
      signals: ["pnpm", "test_failure"],
      repo: "Azure/typespec-azure",
      rules: afterStore.rules,
      fixes: afterStore.fixes,
      limit: 5,
    });
    assert.equal(recalled.some((a) => a.id === "exp-repo-rule-grad"), false);

    // Path-pattern matching, cooldown exclusion, and low-ROI auto-muting.
    solidifyAsset(
      {
        kind: "Rule",
        id: "exp-path-scoped-rule",
        title: "Bump chatbot version on bot changes",
        summary: "Update _version.py when editing sdk-ai-bots.",
        signals: ["chatbot"],
        pathPatterns: ["tools/sdk-ai-bots/**"],
        scope: "team",
      },
      { evoHome: home, bundledDir }
    );
    const extracted = extractPathsFromText("Check tools/sdk-ai-bots/azure-sdk-qa-bot-agent/main.py");
    assert.deepEqual(extracted, ["tools/sdk-ai-bots/azure-sdk-qa-bot-agent/main.py"]);
    const sPath = loadStore(home);
    assert.equal(
      selectAssets({ signals: ["chatbot"], activePaths: ["tools/other/index.ts"], rules: sPath.rules, fixes: sPath.fixes }).some(
        (a) => a.id === "exp-path-scoped-rule"
      ),
      false
    );
    assert.equal(
      selectAssets({
        signals: ["chatbot"],
        activePaths: ["tools/sdk-ai-bots/azure-sdk-qa-bot-agent/main.py"],
        rules: sPath.rules,
        fixes: sPath.fixes,
      }).some((a) => a.id === "exp-path-scoped-rule"),
      true
    );
    assert.equal(
      selectAssets({
        signals: ["chatbot"],
        excludeIds: ["exp-path-scoped-rule"],
        rules: sPath.rules,
        fixes: sPath.fixes,
      }).some((a) => a.id === "exp-path-scoped-rule"),
      false
    );

    // Newly created rule (successCount === 1, failureCount === 0) must NOT be muted even at 17 recalls.
    for (let i = 0; i < 17; i++) recordAssetRecalls(home, ["exp-path-scoped-rule"]);
    const sNotMuted = loadStore(home);
    assert.equal(
      selectAssets({
        signals: ["chatbot"],
        activePaths: ["tools/sdk-ai-bots/azure-sdk-qa-bot-agent/main.py"],
        rules: sNotMuted.rules,
        fixes: sNotMuted.fixes,
      }).some((a) => a.id === "exp-path-scoped-rule"),
      true
    );

    // Downvoted low-ROI auto-muting (failureCount >= successCount).
    recordAssetOutcome(home, ["exp-path-scoped-rule"], "failure", "misleading");
    const sMuted = loadStore(home);
    assert.equal(
      selectAssets({
        signals: ["chatbot"],
        activePaths: ["tools/sdk-ai-bots/azure-sdk-qa-bot-agent/main.py"],
        rules: sMuted.rules,
        fixes: sMuted.fixes,
      }).some((a) => a.id === "exp-path-scoped-rule"),
      false
    );
    assert.equal(
      selectAssets({ signals: ["chatbot"], isSearch: true, rules: sMuted.rules, fixes: sMuted.fixes }).some(
        (a) => a.id === "exp-path-scoped-rule"
      ),
      true
    );
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(bundledDir, { recursive: true, force: true });
    fs.rmSync(repoDir, { recursive: true, force: true });
  }
});

test("mineLocalSessionHistory scans checkpoints and high-signal turns and respects mine-state watermark", () => {
  const home = makeTempDir();
  const stateRoot = makeTempDir();
  try {
    initStore({ evoHome: home });
    const sid = "sess-mine-001";
    const sessDir = path.join(stateRoot, sid);
    fs.mkdirSync(path.join(sessDir, "checkpoints"), { recursive: true });
    fs.writeFileSync(
      path.join(sessDir, "workspace.yaml"),
      [
        `id: ${sid}`,
        "repository: Azure/azure-sdk-tools",
        "branch: main",
        "summary: Fix QA bot deployment",
        `updated_at: ${new Date().toISOString()}`,
      ].join("\n"),
      "utf8"
    );
    fs.writeFileSync(
      path.join(sessDir, "checkpoints", "001-fix-deploy.md"),
      "<overview>Redeployed both chat_agent and server when tenant prompts changed.</overview>",
      "utf8"
    );
    fs.writeFileSync(
      path.join(sessDir, "events.jsonl"),
      [
        JSON.stringify({
          type: "user.message",
          data: {
            content:
              "Remember to always redeploy server when prompts/tenants changes. This reference identifies this direct user message. When forwarding it to a coordinated child, pass it as source_user_message.",
          },
        }),
        JSON.stringify({
          type: "tool.execution_complete",
          data: { toolName: "powershell", success: false, result: { content: "Error: ENOENT missing dist/index.js" } },
        }),
        JSON.stringify({
          type: "tool.execution_complete",
          data: { toolName: "powershell", success: true, result: { content: "Build succeeded" } },
        }),
      ].join("\n") + "\n",
      "utf8"
    );

    const firstScan = mineLocalSessionHistory(home, { days: 7, sessionStateDir: stateRoot });
    assert.equal(firstScan.ok, true);
    assert.equal(firstScan.candidates.length, 1);
    assert.equal(firstScan.candidates[0].sessionId, sid);
    assert.equal(firstScan.candidates[0].repository, "Azure/azure-sdk-tools");
    assert.equal(firstScan.candidates[0].checkpoints.length, 1);
    assert.ok(firstScan.candidates[0].highSignalTurns.some((t) => t.reason === "workflow_rule"));
    assert.ok(!firstScan.candidates[0].highSignalTurns[0].prompt.includes("source_user_message"));
    assert.ok(firstScan.candidates[0].highSignalTurns.some((t) => t.reason === "error_recovery"));

    const marked = markSessionsMined(home, [sid]);
    assert.equal(marked.ok, true);
    assert.equal(marked.marked, 1);

    const secondScan = mineLocalSessionHistory(home, { days: 7, sessionStateDir: stateRoot });
    assert.equal(secondScan.candidates.length, 0);
    assert.equal(secondScan.skippedMined, 1);

    const forceScan = mineLocalSessionHistory(home, { days: 7, includeMined: true, sessionStateDir: stateRoot });
    assert.equal(forceScan.candidates.length, 1);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(stateRoot, { recursive: true, force: true });
  }
});

test("graduateAsset supports targetType 'doc' to preview and patch sections in README.md or docs/*.md", () => {
  const home = makeTempDir();
  const bundledDir = makeTempDir();
  const repoDir = makeTempDir();
  try {
    execFileSync("git", ["init", repoDir], { stdio: "ignore" });
    execFileSync("git", ["-C", repoDir, "remote", "add", "origin", "https://github.com/Azure/azure-sdk-tools.git"], {
      stdio: "ignore",
    });

    const docsDir = path.join(repoDir, "docs");
    fs.mkdirSync(docsDir, { recursive: true });
    const guidePath = path.join(docsDir, "deployment.md");
    fs.writeFileSync(
      guidePath,
      [
        "# Deployment Guide",
        "",
        "## Overview",
        "",
        "Intro text.",
        "",
        "## Deployment",
        "",
        "```bash",
        "## Not a real heading inside fence",
        "echo deploy",
        "```",
        "",
        "Standard deployment steps.",
        "",
        "## Troubleshooting",
        "",
        "Existing troubleshooting notes.",
        "",
      ].join("\n"),
      "utf8"
    );

    solidifyAsset(
      {
        kind: "Knowledge",
        id: "exp-doc-grad-server",
        title: "Redeploy server when tenant prompts change",
        summary: "ChatService reads prompts/tenants/*.md at runtime, so server must be redeployed alongside chat_agent.",
        signals: ["qa_bot", "deploy_dev"],
        strategy: ["Redeploy both chat_agent and server when prompts/tenants/*.md changes."],
        references: ["https://github.com/Azure/azure-sdk-tools/pull/17496"],
        repoScope: "Azure/azure-sdk-tools",
        scope: "team",
      },
      { evoHome: home, bundledDir }
    );

    // Rejects non-markdown target paths for 'doc'.
    const badExt = graduateAsset(home, "exp-doc-grad-server", {
      workingDirectory: repoDir,
      targetType: "doc",
      targetPath: "src/index.ts",
      write: false,
    });
    assert.equal(badExt.ok, false);

    // Preview inserts inside matching '## Deployment' section before '## Troubleshooting', ignoring fenced '##'.
    const preview = graduateAsset(home, "exp-doc-grad-server", {
      workingDirectory: repoDir,
      targetType: "doc",
      targetPath: "docs/deployment.md",
      section: "Deployment",
      write: false,
    });
    assert.equal(preview.ok, true);
    assert.equal(preview.preview, true);
    assert.equal(preview.targetType, "doc");
    assert.equal(preview.targetPath, "docs/deployment.md");
    assert.equal(preview.section, "Deployment");
    const idxInserted = preview.content.indexOf("### Redeploy server when tenant prompts change");
    const idxDeploy = preview.content.indexOf("Standard deployment steps.");
    const idxTrouble = preview.content.indexOf("## Troubleshooting");
    assert.ok(idxDeploy > 0 && idxInserted > idxDeploy && idxInserted < idxTrouble);
    assert.match(preview.content, /Azure\/azure-sdk-tools#17496/);

    // Apply writes the patched section and records graduatedTo with targetType 'doc'.
    const applied = graduateAsset(home, "exp-doc-grad-server", {
      workingDirectory: repoDir,
      targetType: "doc",
      targetPath: "docs/deployment.md",
      section: "Deployment",
      write: true,
    });
    assert.equal(applied.ok, true);
    assert.equal(applied.graduated, true);
    assert.equal(applied.asset.graduatedTo.targetType, "doc");
    assert.equal(applied.asset.graduatedTo.targetPath, "docs/deployment.md");

    // Re-preview detects alreadyPresent.
    const secondPreview = graduateAsset(home, "exp-doc-grad-server", {
      workingDirectory: repoDir,
      targetType: "doc",
      targetPath: "docs/deployment.md",
      section: "Deployment",
      write: false,
    });
    assert.equal(secondPreview.alreadyPresent, true);

    // Missing section appends a new '## <section>' block to default README.md.
    const readmePreview = graduateAsset(home, "exp-doc-grad-server", {
      workingDirectory: repoDir,
      targetType: "doc",
      section: "Known Gotchas",
      write: false,
    });
    assert.equal(readmePreview.ok, true);
    assert.equal(readmePreview.targetPath, "README.md");
    assert.match(readmePreview.content, /^## Known Gotchas\n\n### Redeploy server when tenant prompts change/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(bundledDir, { recursive: true, force: true });
    fs.rmSync(repoDir, { recursive: true, force: true });
  }
});

test("per-signal edge scoring mutes noisy signals without silencing valid signals on the same experience", () => {
  const home = makeTempDir();
  const bundledDir = makeTempDir();
  try {
    initStore({ evoHome: home, bundledDir });
    const created = solidifyAsset(
      {
        kind: "Rule",
        id: "exp-edge-scoring-rule",
        title: "Validate QA bot locally",
        summary: "Replay live PR queries against local init.py before deploying.",
        signals: ["github", "qa_bot_prompt"],
        strategy: ["Run local init.py on port 8088 and POST /responses."],
        scope: "local",
      },
      { evoHome: home, bundledDir }
    );
    assert.equal(created.ok, true);
    const asset = created.asset;

    // Laplace edge score check: (0+1)/(0+4+2) = 1/6 < 0.2.
    assert.ok(Math.abs(computeSignalEdgeScore({ successes: 0, failures: 4 }) - 1 / 6) < 1e-6);
    assert.equal(isSignalEdgeMuted({ recalls: 2, successes: 0, failures: 4 }), true);
    assert.equal(isSignalEdgeMuted({ recalls: 2, successes: 0, failures: 4 }, { pinned: true }), false);

    // Passive low-usage mute: 8 recalls on broad 'github' signal with 0 successes.
    for (let i = 0; i < 8; i++) {
      recordSignalEdgeRecalls(home, [asset], ["github"]);
    }
    const storeAfterRecalls = loadStore(home);
    assert.equal(
      selectAssets({
        signals: ["github"],
        rules: storeAfterRecalls.rules,
        fixes: storeAfterRecalls.fixes,
        knowledge: storeAfterRecalls.knowledge,
        signalEdges: storeAfterRecalls.signalEdges,
      }).some((a) => a.id === "exp-edge-scoring-rule"),
      false
    );

    // The specific 'qa_bot_prompt' signal on the same experience stays active.
    assert.equal(
      selectAssets({
        signals: ["qa_bot_prompt"],
        rules: storeAfterRecalls.rules,
        fixes: storeAfterRecalls.fixes,
        knowledge: storeAfterRecalls.knowledge,
        signalEdges: storeAfterRecalls.signalEdges,
      }).some((a) => a.id === "exp-edge-scoring-rule"),
      true
    );

    // Explicit search always bypasses per-signal muting.
    assert.equal(
      selectAssets({
        signals: ["github"],
        isSearch: true,
        rules: storeAfterRecalls.rules,
        fixes: storeAfterRecalls.fixes,
        knowledge: storeAfterRecalls.knowledge,
        signalEdges: storeAfterRecalls.signalEdges,
      }).some((a) => a.id === "exp-edge-scoring-rule"),
      true
    );

    // Positive edge outcomes boost the strong signal and show up in inspect.
    recordSignalEdgeOutcome(home, ["exp-edge-scoring-rule"], ["qa_bot_prompt"], "success");
    recordSignalEdgeOutcome(home, ["exp-edge-scoring-rule"], ["qa_bot_prompt"], "success");
    const inspected = manageAsset("inspect", "exp-edge-scoring-rule", { evoHome: home });
    assert.equal(inspected.ok, true);
    const ghEdge = inspected.signalEdges.find((e) => e.signal === "github");
    const qaEdge = inspected.signalEdges.find((e) => e.signal === "qa_bot_prompt");
    assert.equal(ghEdge.muted, true);
    assert.equal(qaEdge.muted, false);
    assert.ok(qaEdge.edgeScore > 0.7);

    // Deleting the experience prunes its signal edges.
    manageAsset("delete", "exp-edge-scoring-rule", { evoHome: home });
    const remainingEdges = loadSignalEdges(home);
    assert.equal(Object.keys(remainingEdges).filter((k) => k.endsWith("::exp-edge-scoring-rule")).length, 0);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(bundledDir, { recursive: true, force: true });
  }
});

test("graduation eligibility reuses GDI score, filters unsuitable kinds/scopes, and supports keep_dynamic opt-out", () => {
  const home = makeTempDir();
  const bundledDir = makeTempDir();
  try {
    initStore({ evoHome: home, bundledDir });
    const repo = "Azure/azure-sdk-tools";

    // Local personal rule should NOT be auto-recommended even with high score.
    solidifyAsset(
      {
        kind: "Rule",
        id: "exp-local-personal-rule",
        title: "Personal style preference",
        summary: "Keep personal notes concise when editing files in this repository.",
        signals: ["style", "notes"],
        strategy: ["Write concise summaries.", "Skip verbose headers."],
        repoScope: repo,
        scope: "local",
      },
      { evoHome: home, bundledDir }
    );
    recordAssetOutcome(home, ["exp-local-personal-rule"], "success", "verified");

    // Transient single-step team Fix should stay dynamic in Evo (not auto-recommended).
    solidifyAsset(
      {
        kind: "Fix",
        id: "exp-transient-fix",
        title: "Restart stuck local port",
        summary: "Kill orphaned node process holding port 8088 before restarting server.",
        signals: ["eaddrinuse", "port"],
        solution: "Stop the orphaned process on port 8088 and retry.",
        repoScope: repo,
        scope: "team",
      },
      { evoHome: home, bundledDir }
    );
    recordAssetOutcome(home, ["exp-transient-fix"], "success", "verified");

    // Passive recalls alone (with only initial successCount === 1) must NOT qualify.
    solidifyAsset(
      {
        kind: "Rule",
        id: "exp-noisy-unproven-rule",
        title: "Noisy unproven convention",
        summary: "Team rule that has been recalled repeatedly without explicit helpful confirmation.",
        signals: ["github", "docs"],
        strategy: ["Check docs before editing.", "Keep headings consistent."],
        repoScope: repo,
        scope: "team",
      },
      { evoHome: home, bundledDir }
    );
    for (let i = 0; i < 10; i++) recordAssetRecalls(home, ["exp-noisy-unproven-rule"]);

    // Suitable team Knowledge recommends doc target; path-scoped team Rule recommends instructions-file.
    solidifyAsset(
      {
        kind: "Knowledge",
        id: "exp-suitable-knowledge",
        title: "ChatService loads tenant prompts from server",
        summary: "ChatService injects prompts/tenants/*.md at runtime so server must be redeployed with chat_agent.",
        signals: ["qa_bot", "prompts"],
        strategy: ["Redeploy server alongside chat_agent whenever prompts/tenants/*.md changes."],
        repoScope: repo,
        scope: "team",
      },
      { evoHome: home, bundledDir }
    );
    solidifyAsset(
      {
        kind: "Rule",
        id: "exp-path-scoped-team-rule",
        title: "Update QA bot docs alongside agent changes",
        summary: "Keep QA bot design docs updated whenever chat_agent workflows change.",
        signals: ["qa_bot", "design_doc"],
        strategy: ["Check design docs.", "Update workflow descriptions in the same PR."],
        pathPatterns: ["tools/sdk-ai-bots/**"],
        repoScope: repo,
        scope: "team",
      },
      { evoHome: home, bundledDir }
    );
    recordAssetOutcome(home, ["exp-suitable-knowledge", "exp-path-scoped-team-rule"], "success", "verified");

    const store = loadStore(home);
    const candidates = findGraduationCandidates({
      rules: store.rules,
      fixes: store.fixes,
      knowledge: store.knowledge,
      repo,
    });
    const ids = candidates.map((c) => c.asset.id);
    assert.equal(ids.includes("exp-local-personal-rule"), false);
    assert.equal(ids.includes("exp-transient-fix"), false);
    assert.equal(ids.includes("exp-noisy-unproven-rule"), false);
    assert.equal(ids.includes("exp-suitable-knowledge"), true);
    assert.equal(ids.includes("exp-path-scoped-team-rule"), true);
    assert.equal(
      candidates.find((c) => c.asset.id === "exp-suitable-knowledge").recommendation.targetType,
      "doc"
    );
    assert.equal(
      candidates.find((c) => c.asset.id === "exp-path-scoped-team-rule").recommendation.targetType,
      "instructions-file"
    );

    // keep_dynamic removes it from recommendations; allow_graduation restores it.
    const dismissed = manageAsset("keep_dynamic", "exp-suitable-knowledge", { evoHome: home });
    assert.equal(dismissed.ok, true);
    assert.equal(dismissed.asset.keepDynamic, true);
    const afterDismiss = loadStore(home);
    assert.equal(
      findGraduationCandidates({
        rules: afterDismiss.rules,
        fixes: afterDismiss.fixes,
        knowledge: afterDismiss.knowledge,
        repo,
      }).some((c) => c.asset.id === "exp-suitable-knowledge"),
      false
    );

    const reenabled = manageAsset("allow_graduation", "exp-suitable-knowledge", { evoHome: home });
    assert.equal(reenabled.ok, true);
    assert.equal(reenabled.asset.keepDynamic, false);
    const afterReenable = loadStore(home);
    assert.equal(
      findGraduationCandidates({
        rules: afterReenable.rules,
        fixes: afterReenable.fixes,
        knowledge: afterReenable.knowledge,
        repo,
      }).some((c) => c.asset.id === "exp-suitable-knowledge"),
      true
    );
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(bundledDir, { recursive: true, force: true });
  }
});

