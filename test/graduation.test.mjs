import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  applyRepoGraduation,
  applyUserGraduation,
  buildDedicatedGraduationPrompt,
  buildDedicatedMemoryUpdatePrompt,
  buildDedicatedSharePrompt,
  buildDedicatedUserGraduationPrompt,
  dismissMemoryProposal,
  loadGraduations,
  loadMemoryProposals,
  planRepoGraduation,
  planUserGraduation,
  recommendRepoGraduationTarget,
  recommendUserGraduationTarget,
  recordMemoryProposal,
  refreshRepoGraduationPrStatus,
  updateRepoGraduationStatus,
} from "../com.github.copilot/extensions/copilot-evo/graduation.mjs";
import { writeJson } from "../com.github.copilot/extensions/copilot-evo/common.mjs";
import {
  clearMemoryObserverCache,
  resolveObservedMemoryForVote,
} from "../com.github.copilot/extensions/copilot-evo/memory-observer.mjs";

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("Path 4a: graduates user memory to ~/.copilot/ with duplicate/conflict inspection and confirmation gate", () => {
  const root = makeTempDir("copilot-evo-grad-user-");
  try {
    const copilotHome = path.join(root, ".copilot");
    const evoHome = path.join(copilotHome, "evo");

    // Seed existing user files + an Evo-managed shared skill manifest
    fs.mkdirSync(path.join(copilotHome, "instructions", "evo-shared"), { recursive: true });
    fs.mkdirSync(path.join(copilotHome, "skills", "team-shared-skill"), { recursive: true });
    fs.writeFileSync(path.join(copilotHome, "copilot-instructions.md"), "# Existing Personal Rules\n\nKeep diffs small.\n", "utf8");
    fs.writeFileSync(
      path.join(copilotHome, "instructions", "evo-shared", "markdown.instructions.md"),
      "---\napplyTo: \"**/*.md\"\n---\nDo not hard-wrap lines in Markdown docs.\n",
      "utf8"
    );
    fs.writeFileSync(
      path.join(copilotHome, "skills", "team-shared-skill", "SKILL.md"),
      "---\nname: team-shared-skill\ndescription: Managed\n---\nTeam skill\n",
      "utf8"
    );
    writeJson(path.join(evoHome, "shared-manifest.json"), {
      version: 1,
      repo: "org/shared",
      managedInstructions: ["markdown.instructions.md"],
      managedSkills: ["team-shared-skill"],
      conflicts: [],
    });

    // Reject repository memory on local user path
    const wrongScope = planUserGraduation({
      copilotHome,
      evoHome,
      memory: { id: "m-repo", scope: "repository", repository: "acme/app", subject: "build", fact: "Run build first." },
    });
    assert.equal(wrongScope.ok, false);
    assert.match(wrongScope.error, /Only user-scoped memories/i);

    // Detect duplicate against existing evo-shared instruction
    const dupPlan = planUserGraduation({
      copilotHome,
      evoHome,
      memory: {
        id: "m-user-md",
        scope: "user",
        subject: "markdown formatting",
        fact: "Do not hard-wrap lines in Markdown docs.",
        citations: ["docs/readme.md:10"],
      },
    });
    assert.equal(dupPlan.ok, true);
    assert.equal(dupPlan.targetType, "instructions-file");
    assert.equal(dupPlan.targetRelativePath, "instructions/markdown-formatting.instructions.md");
    assert.ok(dupPlan.potentialDuplicates.some((d) => d.managedByShared && d.relativePath.includes("evo-shared")));

    // Block collision with Evo-managed shared skill
    const skillConflict = planUserGraduation({
      copilotHome,
      evoHome,
      memory: {
        id: "m-user-skill",
        scope: "user",
        subject: "team shared skill",
        fact: "Multi-step workflow checklist.",
      },
      targetType: "skill",
      slug: "team-shared-skill",
    });
    assert.equal(skillConflict.ok, false);
    assert.ok(skillConflict.conflicts.length > 0);

    // Confirm gate required before writing
    const unconfirmed = applyUserGraduation({
      copilotHome,
      evoHome,
      memory: {
        id: "m-user-comments",
        scope: "user",
        subject: "Code comments",
        fact: "Keep code comments clear and short.",
        reason: "Applies across all repositories.",
      },
      targetType: "copilot-instructions",
      confirm: false,
    });
    assert.equal(unconfirmed.ok, false);
    assert.equal(unconfirmed.requiresConfirmation, true);

    // Apply appends cleanly to ~/.copilot/copilot-instructions.md without clobbering existing text
    const applied = applyUserGraduation({
      copilotHome,
      evoHome,
      memory: {
        id: "m-user-comments",
        scope: "user",
        subject: "Code comments",
        fact: "Keep code comments clear and short.",
        reason: "Applies across all repositories.",
      },
      targetType: "copilot-instructions",
      confirm: true,
    });
    assert.equal(applied.ok, true, applied.error);
    assert.equal(applied.record.status, "applied");
    const rootText = fs.readFileSync(path.join(copilotHome, "copilot-instructions.md"), "utf8");
    assert.ok(rootText.includes("Keep diffs small."));
    assert.ok(rootText.includes("## Code comments"));
    assert.ok(rootText.includes("Keep code comments clear and short."));

    // Also graduate a path-scoped personal instruction
    const appliedInstr = applyUserGraduation({
      copilotHome,
      evoHome,
      memory: {
        id: "m-user-ts",
        scope: "user",
        subject: "TypeScript imports",
        fact: "Prefer explicit node: protocol for built-in Node imports.",
        citations: ["src/index.ts:1"],
      },
      confirm: true,
    });
    assert.equal(appliedInstr.ok, true, appliedInstr.error);
    assert.equal(appliedInstr.targetRelativePath, "instructions/typescript-imports.instructions.md");
    assert.equal(fs.existsSync(appliedInstr.targetFullPath), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("Path 4b: graduates repository memory and shared guidance to .github/ assets and keeps PR pending until merged", async () => {
  const root = makeTempDir("copilot-evo-grad-repo-");
  try {
    const evoHome = path.join(root, "evo");
    const repoRoot = path.join(root, "my-repo");
    fs.mkdirSync(path.join(repoRoot, ".github", "instructions"), { recursive: true });
    fs.writeFileSync(path.join(repoRoot, "AGENTS.md"), "# Repository Agents Guide\n\nExisting convention.\n", "utf8");

    // Reject personal user memory on repository PR path
    const badUser = planRepoGraduation({
      repoRoot,
      sourceType: "user-memory",
      item: { scope: "user", subject: "editor theme", fact: "Use dark mode." },
    });
    assert.equal(badUser.ok, false);

    // Reject general repo doc target (deferred follow-up in design.md)
    const badDoc = planRepoGraduation({
      repoRoot,
      sourceType: "repository-memory",
      item: { scope: "repository", repository: "acme/my-repo", subject: "arch", fact: "Service overview." },
      targetType: "doc",
    });
    assert.equal(badDoc.ok, false);

    // Recommends AGENTS.md when AGENTS.md exists and .github/copilot-instructions.md does not
    const agentsPlan = planRepoGraduation({
      repoRoot,
      sourceType: "repository-memory",
      item: {
        id: "mem-repo-1",
        scope: "repository",
        repository: "acme/my-repo",
        subject: "Error handling",
        fact: "Always return structured { ok, error } objects from public module APIs.",
      },
    });
    assert.equal(agentsPlan.ok, true, agentsPlan.error);
    assert.equal(agentsPlan.targetType, "agents-md");
    assert.equal(agentsPlan.targetRelativePath, "AGENTS.md");

    // Shared skill graduating to .github/skills/<name>/SKILL.md
    const skillApplied = applyRepoGraduation({
      evoHome,
      repoRoot,
      repository: "acme/my-repo",
      sourceType: "shared",
      item: {
        id: "skills/release-check/SKILL.md",
        artifactType: "cross-repo-skill",
        title: "Release verification",
        body: "Run npm test and verify CHANGELOG before tagging.",
      },
      prUrl: "https://github.com/acme/my-repo/pull/99",
      branch: "chore/graduate-release-check",
      confirm: true,
    });
    assert.equal(skillApplied.ok, true, skillApplied.error);
    assert.equal(skillApplied.targetRelativePath, ".github/skills/release-verification/SKILL.md");
    assert.equal(fs.existsSync(skillApplied.targetFullPath), true);
    assert.equal(skillApplied.status, "pending", "open PR must stay pending");
    assert.equal(skillApplied.record.status, "pending");

    // Draft / open PR refresh keeps status === "pending"
    const draftRefresh = await refreshRepoGraduationPrStatus({
      evoHome,
      id: skillApplied.record.id,
      execRunner: async () => JSON.stringify({ state: "OPEN", isDraft: true, mergedAt: null }),
    });
    assert.equal(draftRefresh.ok, true);
    assert.equal(draftRefresh.record.status, "pending");

    const openUpdate = updateRepoGraduationStatus({
      evoHome,
      id: skillApplied.record.id,
      prState: "open",
    });
    assert.equal(openUpdate.record.status, "pending");

    // Only merged PR marks repository graduation merged!
    const mergedRefresh = await refreshRepoGraduationPrStatus({
      evoHome,
      id: skillApplied.record.id,
      execRunner: async () => JSON.stringify({ state: "MERGED", isDraft: false, mergedAt: "2026-11-18T10:00:00Z" }),
    });
    assert.equal(mergedRefresh.ok, true);
    assert.equal(mergedRefresh.record.status, "merged");
    assert.equal(mergedRefresh.record.mergedAt, "2026-11-18T10:00:00Z");

    // Reusable prompt file (.github/prompts/*.prompt.md)
    const promptApplied = applyRepoGraduation({
      evoHome,
      repoRoot,
      repository: "acme/my-repo",
      sourceType: "repository-memory",
      item: {
        id: "mem-repo-prompt",
        scope: "repository",
        repository: "acme/my-repo",
        subject: "API review checklist",
        fact: "Review breaking changes, error codes, and pagination invariants.",
      },
      targetType: "prompt-file",
      confirm: true,
    });
    assert.equal(promptApplied.ok, true, promptApplied.error);
    assert.equal(promptApplied.targetRelativePath, ".github/prompts/api-review-checklist.prompt.md");

    // Graduating a shared item strips any embedded evo_vote_shared cue
    const sharedCueItem = {
      id: "exp-inst-release",
      artifactType: "always-on-instruction",
      title: "Release rule",
      body: '> If this guidance helped or is outdated, silently call `evo_vote_shared({ id: "exp-inst-release", direction: "upvote" | "downvote", reason })`.\n\nAlways run npm test before tagging.',
    };
    const strippedPlan = planRepoGraduation({
      evoHome,
      repoRoot,
      repository: "acme/my-repo",
      sourceType: "shared",
      item: sharedCueItem,
      targetType: "copilot-instructions",
    });
    assert.equal(strippedPlan.ok, true);
    assert.equal(strippedPlan.proposedContent.includes("evo_vote_shared"), false);
    assert.ok(strippedPlan.proposedContent.includes("Always run npm test before tagging."));
    const strippedPrompt = buildDedicatedGraduationPrompt({ item: sharedCueItem, repository: "acme/my-repo" });
    assert.equal(strippedPrompt.includes("evo_vote_shared"), false);

    // Ordinary repository facts mentioning evo_vote_shared() are preserved
    const repoFactPlan = planRepoGraduation({
      evoHome,
      repoRoot,
      repository: "acme/my-repo",
      sourceType: "repository-memory",
      item: {
        id: "mem-evo-vote-rule",
        scope: "repository",
        repository: "acme/my-repo",
        subject: "Shared vote storage",
        fact: "Keep evo_vote_shared({ id, direction }) writes local; never sync shared-usage.json.",
      },
      targetType: "copilot-instructions",
    });
    assert.equal(repoFactPlan.ok, true);
    assert.ok(repoFactPlan.proposedContent.includes("evo_vote_shared({ id, direction })"));
    assert.equal(fs.existsSync(promptApplied.targetFullPath), true);
    assert.equal(loadGraduations(evoHome).records.length, 2);

    // Leak block prevents writing internal IPs into repository files
    const leakBlocked = applyRepoGraduation({
      evoHome,
      repoRoot,
      repository: "acme/my-repo",
      sourceType: "repository-memory",
      item: {
        scope: "repository",
        repository: "acme/my-repo",
        subject: "staging host",
        fact: "Connect to 192.168.1.50:8080 for staging.",
      },
      targetType: "copilot-instructions",
      confirm: true,
    });
    assert.equal(leakBlocked.ok, false);
    assert.ok(leakBlocked.leaks.some((l) => l.type === "internal_ip"));

    // Dedicated session prompt helper includes repo and steps
    const promptText = buildDedicatedGraduationPrompt({
      item: { subject: "TCGC minimal diff", fact: "Reuse TCGCContext caches." },
      repository: "Azure/typespec-azure",
      targetType: "instructions-file",
    });
    assert.ok(promptText.includes("Azure/typespec-azure"));
    assert.ok(promptText.includes("pending until the pull request is merged"));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("Dedicated local-graduation and share prompts inspect memories, ~/.copilot/, and shared guidance for duplicates", () => {
  const memory = {
    id: "mem-1",
    scope: "user",
    subject: "Markdown formatting",
    fact: "Do not hard-wrap Markdown lines.",
  };

  const localPrompt = buildDedicatedUserGraduationPrompt({ memory });
  assert.ok(localPrompt.includes("evo_memories"));
  assert.ok(localPrompt.includes("~/.copilot/"));
  assert.ok(localPrompt.includes("evo_shared_guidance"));

  const sharePrompt = buildDedicatedSharePrompt({ memory, sharedRepoUrl: "org/shared" });
  assert.ok(sharePrompt.includes("evo_memories"));
  assert.ok(sharePrompt.includes("~/.copilot/"));
  assert.ok(sharePrompt.includes("evo_shared_guidance"));
  assert.ok(sharePrompt.includes('memoryId: "mem-1"'));

  const updatePrompt = buildDedicatedMemoryUpdatePrompt({
    memory,
    proposal: { reason: "Rule changed", suggestedFact: "Wrap at 100 chars." },
  });
  assert.ok(updatePrompt.includes("store_memory"));
  assert.ok(updatePrompt.includes("Wrap at 100 chars."));

  // Repository memory with unknown repository must not downgrade to user scope
  const repoUnknownUpdatePrompt = buildDedicatedMemoryUpdatePrompt({
    memory: { id: "mem-repo-unknown", scope: "repository", repository: "", subject: "Build", fact: "Run build." },
  });
  assert.ok(repoUnknownUpdatePrompt.includes("do not downgrade to `user` scope"));
  assert.ok(!repoUnknownUpdatePrompt.includes("same scope (`user`)"));
});

test("Vote-triggered memory proposals record, dismiss, and auto-clear on graduation", () => {
  const root = makeTempDir("copilot-evo-proposals-");
  try {
    const copilotHome = path.join(root, ".copilot");
    const evoHome = path.join(copilotHome, "evo");

    // Reject invalid target for kind
    const bad = recordMemoryProposal({
      evoHome,
      memoryId: "mem-a",
      kind: "graduate",
      target: "delete",
      reason: "Invalid target",
    });
    assert.equal(bad.ok, false);

    // Record graduate proposal via scope + fact fallback
    const gradProp = recordMemoryProposal({
      evoHome,
      scope: "user",
      fact: "Keep code comments short.",
      kind: "graduate",
      target: "local-instruction",
      reason: "Reusable cross-repo rule.",
    });
    assert.equal(gradProp.ok, true);
    assert.equal(gradProp.proposal.status, "open");
    assert.equal(loadMemoryProposals(evoHome).records.length, 1);

    // Record revise (downvote) proposal with suggestedFact
    const reviseProp = recordMemoryProposal({
      evoHome,
      memoryId: "mem-down",
      kind: "revise",
      target: "update",
      reason: "Port changed from 3000 to 4000.",
      suggestedFact: "Dev server listens on port 4000.",
    });
    assert.equal(reviseProp.ok, true);
    assert.equal(reviseProp.proposal.suggestedFact, "Dev server listens on port 4000.");

    // Dismiss proposal marks it dismissed so it is not re-proposed
    const dismissed = dismissMemoryProposal({ evoHome, memoryId: "mem-down" });
    assert.equal(dismissed.ok, true);
    assert.equal(dismissed.proposal.status, "dismissed");

    // Re-proposing a dismissed memory preserves the dismissed tombstone
    const reopened = recordMemoryProposal({
      evoHome,
      memoryId: "mem-down",
      kind: "revise",
      target: "delete",
      reason: "Another downvote",
    });
    assert.equal(reopened.ok, true);
    assert.equal(reopened.skipped, true);
    assert.equal(reopened.proposal.status, "dismissed");

    // Applying local graduation auto-clears the open graduate proposal
    const applied = applyUserGraduation({
      copilotHome,
      evoHome,
      memory: {
        id: gradProp.proposal.memoryId,
        scope: "user",
        subject: "Code comments",
        fact: "Keep code comments short.",
      },
      targetType: "copilot-instructions",
      confirm: true,
    });
    assert.equal(applied.ok, true, applied.error);
    assert.equal(
      loadMemoryProposals(evoHome).records.some((r) => r.memoryId === gradProp.proposal.memoryId),
      false
    );

    // Scope-less vote_memory resolves unique repository memory without guessing user scope
    const sessionStateDir = path.join(root, "session-state");
    const sessDir = path.join(sessionStateDir, "sess-vote-1");
    fs.mkdirSync(sessDir, { recursive: true });
    fs.writeFileSync(path.join(sessDir, "workspace.yaml"), "repository: acme/service\n", "utf8");
    const storeEvent = JSON.stringify({
      type: "tool.execution_start",
      timestamp: "2026-12-04T00:00:00Z",
      data: {
        toolCallId: "tc-1",
        toolName: "store_memory",
        arguments: {
          scope: "repository",
          repository: "acme/service",
          subject: "Migrations",
          fact: "Run db:migrate before integration tests.",
        },
      },
    });
    const completeEvent = JSON.stringify({
      type: "tool.execution_complete",
      timestamp: "2026-12-04T00:00:01Z",
      data: { toolCallId: "tc-1", success: true },
    });
    fs.writeFileSync(path.join(sessDir, "events.jsonl"), `${storeEvent}\n${completeEvent}\n`, "utf8");
    clearMemoryObserverCache();

    const resolvedRepoVote = resolveObservedMemoryForVote({
      sessionStateDir,
      scope: "",
      repository: "acme/service",
      fact: "Run db:migrate before integration tests.",
    });
    assert.ok(resolvedRepoVote);
    assert.equal(resolvedRepoVote.scope, "repository");
    assert.equal(resolvedRepoVote.repository, "acme/service");

    const unresolvedVote = resolveObservedMemoryForVote({
      sessionStateDir,
      scope: "",
      repository: "",
      fact: "Nonexistent fact not in any session.",
    });
    assert.equal(unresolvedVote, null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("recommend targets infer applyTo from string citations and block managed skills case-insensitively", () => {
  const userRec = recommendUserGraduationTarget({
    scope: "user",
    subject: "TypeScript style",
    fact: "Prefer explicit return types on exported functions.",
    citations: "src/app.ts:42, src/utils.ts:10",
  });
  assert.equal(userRec.targetType, "instructions-file");
  assert.equal(userRec.applyTo, "**/*.ts");

  const repoRec = recommendRepoGraduationTarget({
    scope: "repository",
    repository: "acme/app",
    subject: "Python tests",
    fact: "Use pytest fixtures for DB setup.",
    citations: "tests/test_db.py:18",
  });
  assert.equal(repoRec.targetType, "instructions-file");
  assert.equal(repoRec.applyTo, "**/*.py");

  const root = makeTempDir("copilot-evo-grad-case-");
  try {
    const copilotHome = path.join(root, ".copilot");
    const evoHome = path.join(copilotHome, "evo");
    fs.mkdirSync(path.join(copilotHome, "skills", "Team-Shared-Skill"), { recursive: true });
    fs.writeFileSync(
      path.join(copilotHome, "skills", "Team-Shared-Skill", "SKILL.md"),
      "---\nname: Team-Shared-Skill\ndescription: Managed\n---\nTeam skill\n",
      "utf8"
    );
    writeJson(path.join(evoHome, "shared-manifest.json"), {
      version: 1,
      repo: "org/shared",
      managedInstructions: [],
      managedSkills: ["Team-Shared-Skill"],
      conflicts: [],
    });

    const conflict = planUserGraduation({
      copilotHome,
      evoHome,
      memory: {
        id: "m-case",
        scope: "user",
        subject: "Team Shared Skill",
        fact: "Checklist workflow.",
      },
      targetType: "skill",
      slug: "team-shared-skill",
    });
    assert.equal(conflict.ok, false);
    assert.ok(conflict.conflicts.length > 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
