import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

import {
  collectRecentEvents,
  readActivityEvents,
  recordActivityEvent,
} from "../com.github.copilot/extensions/copilot-evo/local-assets.mjs";
import {
  buildShareDraft,
  connectSharedRepo,
  disconnectSharedRepo,
  getManagedInstructionsDir,
  getManagedSkillsRoot,
  listSharedGuidance,
  publishSharedGuidance,
  readSharedManifest,
  readSharedUsage,
  recommendShareArtifactType,
  recordSharedInstructionRecall,
  recordSharedSkillRecall,
  recordSharedVote,
  removeSharedGuidanceItem,
  syncSharedGuidance,
  updateSharedGuidanceItem,
  updateSharedSyncPreferences,
  validateSharedRelativePath,
} from "../com.github.copilot/extensions/copilot-evo/shared-guidance.mjs";

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function initBareRepo(bareDir) {
  fs.mkdirSync(bareDir, { recursive: true });
  execFileSync("git", ["init", "--bare", bareDir], { stdio: "ignore" });
}

function configureGitUser(repoDir) {
  execFileSync("git", ["-C", repoDir, "config", "user.name", "Test User"], { stdio: "ignore" });
  execFileSync("git", ["-C", repoDir, "config", "user.email", "test@users.noreply.github.com"], {
    stdio: "ignore",
  });
}

test("shared guidance syncs across two users, protects user-authored files, and handles all 4 artifact types", async () => {
  const root = makeTempDir("copilot-evo-shared-");
  try {
    const bareDir = path.join(root, "remote-shared.git");
    initBareRepo(bareDir);

    // User A isolated homes with pre-existing user-authored files
    const userACopilot = path.join(root, "user-a", ".copilot");
    const userAEvo = path.join(userACopilot, "evo");
    const userARootInstr = path.join(userACopilot, "copilot-instructions.md");
    const userAPersonalInstr = path.join(userACopilot, "instructions", "personal.instructions.md");
    const userAPersonalSkill = path.join(userACopilot, "skills", "my-personal-skill", "SKILL.md");
    fs.mkdirSync(path.dirname(userAPersonalInstr), { recursive: true });
    fs.mkdirSync(path.dirname(userAPersonalSkill), { recursive: true });
    fs.writeFileSync(userARootInstr, "# My root instructions\n", "utf8");
    fs.writeFileSync(userAPersonalInstr, "---\napplyTo: \"**\"\n---\nKeep me untouched.\n", "utf8");
    fs.writeFileSync(userAPersonalSkill, "---\nname: my-personal-skill\ndescription: Personal\n---\nPersonal skill.\n", "utf8");

    // Pre-clone & configure git identity on User A's clone so commit succeeds even without global git user
    const userAClone = path.join(userAEvo, "shared-repos", "team-shared");
    execFileSync("git", ["clone", bareDir, userAClone], { stdio: "ignore" });
    configureGitUser(userAClone);

    const connA = await connectSharedRepo({
      evoHome: userAEvo,
      copilotHome: userACopilot,
      repo: bareDir,
      repoPath: userAClone,
    });
    assert.equal(connA.ok, true, connA.error);
    assert.equal(connA.connected, true);
    assert.equal(fs.existsSync(path.join(userAClone, "README.md")), true);

    // 1. Copy-and-sanitize draft for path-scoped instruction (does NOT mutate source memory)
    const originalMemory = {
      id: "mem-user-1234",
      scope: "user",
      subject: "markdown formatting",
      fact: "Never hard-wrap lines in Markdown docs; avoid secrets like ghp_123456789012345678901234567890123456 and host 10.20.30.40.",
      reason: "Keeps diffs clean on C:\\Users\\alice\\repo\\README.md",
      citations: [
        "docs/design.md:10",
        "https://github.com/org/repo/pull/42?token=supersecret",
      ],
    };
    const originalSnapshot = JSON.stringify(originalMemory);

    assert.equal(recommendShareArtifactType(originalMemory), "path-scoped-instruction");
    const draft1 = buildShareDraft({
      evoHome: userAEvo,
      copilotHome: userACopilot,
      memory: originalMemory,
    });
    assert.equal(JSON.stringify(originalMemory), originalSnapshot, "original memory must never be mutated");
    assert.equal(draft1.artifactType, "path-scoped-instruction");
    assert.equal(draft1.relativePath, "instructions/markdown-formatting.instructions.md");
    assert.equal(draft1.applyTo, "**/*.md");
    assert.equal(draft1.sanitized, true);
    assert.equal(draft1.content.includes("ghp_1234567890"), false);
    assert.equal(draft1.content.includes("supersecret"), false);
    assert.equal(draft1.content.includes("https://github.com/org/repo/pull/42"), true);
    assert.equal(draft1.hasLeaks, true, "internal IP must still be caught by leak check");

    // Publish blocked when leaks remain
    const blockedLeak = await publishSharedGuidance({
      evoHome: userAEvo,
      copilotHome: userACopilot,
      relativePath: draft1.relativePath,
      content: draft1.content,
      confirm: true,
    });
    assert.equal(blockedLeak.ok, false);
    assert.ok(blockedLeak.leaks.some((l) => l.type === "internal_ip"));

    // Clean the internal IP, verify confirm gate works
    const cleanedContent1 = draft1.content.replaceAll("10.20.30.40", "<internal-host>");
    const unconfirmed = await publishSharedGuidance({
      evoHome: userAEvo,
      copilotHome: userACopilot,
      relativePath: draft1.relativePath,
      content: cleanedContent1,
      confirm: false,
    });
    assert.equal(unconfirmed.ok, false);
    assert.equal(unconfirmed.requiresConfirmation, true);

    const pub1 = await publishSharedGuidance({
      evoHome: userAEvo,
      copilotHome: userACopilot,
      relativePath: draft1.relativePath,
      content: cleanedContent1,
      confirm: true,
    });
    assert.equal(pub1.ok, true, pub1.error);
    assert.equal(pub1.pushed, true);

    // 2. Always-on rule (emits warning)
    const draft2 = buildShareDraft({
      evoHome: userAEvo,
      copilotHome: userACopilot,
      artifactType: "always-on-instruction",
      title: "Concise comments",
      fact: "Keep code comments short and focused on non-obvious invariants.",
    });
    assert.equal(draft2.artifactType, "always-on-instruction");
    assert.equal(draft2.applyTo, "**");
    assert.ok(draft2.warnings.length > 0);
    const pub2 = await publishSharedGuidance({
      evoHome: userAEvo,
      copilotHome: userACopilot,
      relativePath: draft2.relativePath,
      content: draft2.content,
      confirm: true,
    });
    assert.equal(pub2.ok, true, pub2.error);

    // 3. Cross-repo skill
    const draft3 = buildShareDraft({
      evoHome: userAEvo,
      copilotHome: userACopilot,
      artifactType: "cross-repo-skill",
      title: "Npm 401 fallback",
      fact: "Retry public Azure SDK registry with local auth disabled on npm E401.",
    });
    assert.equal(draft3.relativePath, "skills/npm-401-fallback/SKILL.md");
    const pub3 = await publishSharedGuidance({
      evoHome: userAEvo,
      copilotHome: userACopilot,
      relativePath: draft3.relativePath,
      content: draft3.content,
      confirm: true,
    });
    assert.equal(pub3.ok, true, pub3.error);

    // 4. Repo-targeted skills (standalone SKILL.md per shared topic scoped to targetRepo)
    const repoMem1 = {
      id: "mem-repo-1",
      scope: "repository",
      repository: "Azure/typespec-azure",
      subject: "TCGC minimal diff",
      fact: "Reuse built-in TCGCContext caches instead of adding module-level maps.",
      citations: ["packages/typespec-client-generator-core/src/context.ts:42"],
    };
    assert.equal(recommendShareArtifactType(repoMem1), "repo-targeted-skill");
    const draft4a = buildShareDraft({
      evoHome: userAEvo,
      copilotHome: userACopilot,
      memory: repoMem1,
    });
    assert.equal(draft4a.artifactType, "repo-targeted-skill");
    assert.equal(draft4a.relativePath, "skills/tcgc-minimal-diff/SKILL.md");
    assert.equal(draft4a.extraFiles.length, 0);
    assert.ok(draft4a.content.includes("repository: \"Azure/typespec-azure\""));

    const pub4a = await publishSharedGuidance({
      evoHome: userAEvo,
      copilotHome: userACopilot,
      relativePath: draft4a.relativePath,
      content: draft4a.content,
      extraFiles: draft4a.extraFiles,
      confirm: true,
    });
    assert.equal(pub4a.ok, true, pub4a.error);

    const repoMem2 = {
      id: "mem-repo-2",
      scope: "repository",
      repository: "Azure/typespec-azure",
      subject: "Dist build before vitest",
      fact: "Run dist build before invoking Vitest tester suites.",
    };
    const draft4b = buildShareDraft({
      evoHome: userAEvo,
      copilotHome: userACopilot,
      memory: repoMem2,
    });
    assert.equal(draft4b.relativePath, "skills/dist-build-before-vitest/SKILL.md");
    assert.equal(draft4b.extraFiles.length, 0);
    assert.ok(draft4b.content.includes("repository: \"Azure/typespec-azure\""));

    const pub4b = await publishSharedGuidance({
      evoHome: userAEvo,
      copilotHome: userACopilot,
      relativePath: draft4b.relativePath,
      content: draft4b.content,
      extraFiles: draft4b.extraFiles,
      confirm: true,
    });
    assert.equal(pub4b.ok, true, pub4b.error);

    await updateSharedSyncPreferences({
      evoHome: userAEvo,
      copilotHome: userACopilot,
      syncScope: "all",
    });

    // Verify User A managed paths synced and personal files untouched
    const instrDirA = getManagedInstructionsDir(userACopilot);
    const skillsRootA = getManagedSkillsRoot(userACopilot);
    assert.equal(fs.existsSync(path.join(instrDirA, "markdown-formatting.instructions.md")), true);
    assert.equal(fs.existsSync(path.join(instrDirA, "concise-comments.instructions.md")), true);
    assert.equal(fs.existsSync(path.join(skillsRootA, "npm-401-fallback", "SKILL.md")), true);
    assert.equal(fs.existsSync(path.join(skillsRootA, "tcgc-minimal-diff", "SKILL.md")), true);
    assert.equal(fs.existsSync(path.join(skillsRootA, "dist-build-before-vitest", "SKILL.md")), true);
    assert.equal(fs.readFileSync(userARootInstr, "utf8"), "# My root instructions\n");
    assert.equal(fs.readFileSync(userAPersonalInstr, "utf8"), "---\napplyTo: \"**\"\n---\nKeep me untouched.\n");
    assert.equal(fs.readFileSync(userAPersonalSkill, "utf8").includes("Personal skill."), true);

    // Verify listing classifies all 4 artifact types accurately
    const listA = listSharedGuidance({ evoHome: userAEvo, copilotHome: userACopilot });
    assert.equal(listA.connected, true);
    assert.equal(listA.items.length, 5);
    const byType = new Map(listA.items.map((i) => [i.artifactType, i]));
    assert.ok(byType.has("path-scoped-instruction"));
    assert.ok(byType.has("always-on-instruction"));
    assert.ok(byType.has("cross-repo-skill"));
    assert.ok(byType.has("repo-targeted-skill"));
    assert.equal(byType.get("repo-targeted-skill").targetRepo, "Azure/typespec-azure");

    // User B has a colliding user-authored skill named `npm-401-fallback` — must NEVER be overwritten!
    const userBCopilot = path.join(root, "user-b", ".copilot");
    const userBEvo = path.join(userBCopilot, "evo");
    const userBCollidingSkill = path.join(userBCopilot, "skills", "npm-401-fallback", "SKILL.md");
    const userBPersonalInstr = path.join(userBCopilot, "instructions", "my-own.instructions.md");
    fs.mkdirSync(path.dirname(userBCollidingSkill), { recursive: true });
    fs.mkdirSync(path.dirname(userBPersonalInstr), { recursive: true });
    fs.writeFileSync(userBCollidingSkill, "USER B PRIVATE SKILL DO NOT OVERWRITE\n", "utf8");
    fs.writeFileSync(userBPersonalInstr, "USER B PERSONAL RULE\n", "utf8");

    const connB = await connectSharedRepo({
      evoHome: userBEvo,
      copilotHome: userBCopilot,
      repo: bareDir,
    });
    assert.equal(connB.ok, true, connB.error);
    assert.equal(connB.conflicts.length, 1);
    assert.equal(connB.conflicts[0].dirName, "npm-401-fallback");
    assert.equal(
      fs.readFileSync(userBCollidingSkill, "utf8"),
      "USER B PRIVATE SKILL DO NOT OVERWRITE\n",
      "user-authored colliding skill must never be overwritten"
    );
    assert.equal(
      fs.existsSync(path.join(getManagedInstructionsDir(userBCopilot), "markdown-formatting.instructions.md")),
      true
    );
    await updateSharedSyncPreferences({ evoHome: userBEvo, copilotHome: userBCopilot, syncScope: "all" });
    assert.equal(
      fs.existsSync(path.join(getManagedSkillsRoot(userBCopilot), "tcgc-minimal-diff", "SKILL.md")),
      true
    );

    // Throttling skips rapid repeat sync unless forced
    const throttled = await syncSharedGuidance({
      evoHome: userBEvo,
      copilotHome: userBCopilot,
      throttleMs: 60000,
    });
    assert.equal(throttled.ok, true);
    assert.equal(throttled.throttled, true);

    // User A updates an instruction and deletes the repo-targeted skill -> User B syncs cleanly
    const updA = await updateSharedGuidanceItem({
      evoHome: userAEvo,
      copilotHome: userACopilot,
      relativePath: "instructions/concise-comments.instructions.md",
      content: "---\ndescription: \"Concise comments\"\napplyTo: \"**\"\n---\n\n# Concise comments\n\nUpdated guidance.\n",
      confirm: true,
    });
    assert.equal(updA.ok, true, updA.error);

    const remA = await removeSharedGuidanceItem({
      evoHome: userAEvo,
      copilotHome: userACopilot,
      relativePath: "skills/tcgc-minimal-diff/SKILL.md",
      confirm: true,
    });
    assert.equal(remA.ok, true, remA.error);
    assert.equal(
      fs.existsSync(path.join(skillsRootA, "tcgc-minimal-diff")),
      false,
      "deleted skill removed from User A managed skills"
    );

    const syncB = await syncSharedGuidance({
      evoHome: userBEvo,
      copilotHome: userBCopilot,
      force: true,
    });
    assert.equal(syncB.ok, true, syncB.error);
    assert.equal(syncB.synced.instructionsUpdated, 1);
    assert.equal(syncB.synced.skillsRemoved, 1);
    assert.ok(
      fs
        .readFileSync(path.join(getManagedInstructionsDir(userBCopilot), "concise-comments.instructions.md"), "utf8")
        .includes("Updated guidance.")
    );
    assert.equal(
      fs.existsSync(path.join(getManagedSkillsRoot(userBCopilot), "tcgc-minimal-diff")),
      false
    );
    // Colliding skill is STILL preserved!
    assert.equal(fs.readFileSync(userBCollidingSkill, "utf8"), "USER B PRIVATE SKILL DO NOT OVERWRITE\n");

    // User B disconnects -> removes ONLY Evo-managed files, keeps user-authored files!
    const discB = disconnectSharedRepo({ evoHome: userBEvo, copilotHome: userBCopilot });
    assert.equal(discB.ok, true);
    assert.equal(fs.existsSync(getManagedInstructionsDir(userBCopilot)), false);
    assert.equal(fs.readFileSync(userBPersonalInstr, "utf8"), "USER B PERSONAL RULE\n");
    assert.equal(fs.readFileSync(userBCollidingSkill, "utf8"), "USER B PRIVATE SKILL DO NOT OVERWRITE\n");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("native v2 shared skills and instructions track per-ID votes and skill recalls without touching Markdown", async () => {
  const root = makeTempDir("copilot-evo-v2-usage-");
  try {
    const bareDir = path.join(root, "v2-shared.git");
    initBareRepo(bareDir);

    const seedDir = path.join(root, "seed");
    execFileSync("git", ["clone", bareDir, seedDir], { stdio: "ignore" });
    configureGitUser(seedDir);
    fs.mkdirSync(path.join(seedDir, "instructions"), { recursive: true });
    fs.mkdirSync(path.join(seedDir, "skills", "typespec-emitter-bump"), { recursive: true });
    fs.writeFileSync(
      path.join(seedDir, "instructions", "concise-pr.instructions.md"),
      [
        "---",
        "id: exp-general-1",
        'description: "Keep PR summaries concise."',
        'applyTo: "**"',
        "author: JiaqiZhang-Dev",
        "---",
        "",
        "# Use concise PR descriptions",
        "",
        "Keep PR summaries focused on intent and verification.",
        "",
      ].join("\n"),
      "utf8"
    );
    fs.writeFileSync(
      path.join(seedDir, "skills", "typespec-emitter-bump", "SKILL.md"),
      [
        "---",
        "name: typespec-emitter-bump",
        "id: exp-repo-1",
        'description: "Run pnpm change after editing emitter code (Repo: Azure/typespec-azure)."',
        "repository: Azure/typespec-azure",
        "author: JiaqiZhang-Dev",
        "---",
        "",
        "# TypeSpec emitter version bump",
        "",
        "Run pnpm change in repo root.",
        "",
      ].join("\n"),
      "utf8"
    );
    execFileSync("git", ["-C", seedDir, "add", "."], { stdio: "ignore" });
    execFileSync("git", ["-C", seedDir, "commit", "-m", "seed v2 guidance"], { stdio: "ignore" });
    execFileSync("git", ["-C", seedDir, "push", "-u", "origin", "HEAD"], { stdio: "ignore" });

    const copilotHome = path.join(root, ".copilot");
    const evoHome = path.join(copilotHome, "evo");
    const cloneDir = path.join(evoHome, "shared-repos", "v2");
    execFileSync("git", ["clone", bareDir, cloneDir], { stdio: "ignore" });
    configureGitUser(cloneDir);

    const conn = await connectSharedRepo({
      evoHome,
      copilotHome,
      repo: bareDir,
      repoPath: cloneDir,
    });
    assert.equal(conn.ok, true, conn.error);
    await updateSharedSyncPreferences({ evoHome, copilotHome, syncScope: "all" });

    const instrPath = path.join(getManagedInstructionsDir(copilotHome), "concise-pr.instructions.md");
    const skillPath = path.join(getManagedSkillsRoot(copilotHome), "typespec-emitter-bump", "SKILL.md");
    assert.equal(fs.existsSync(instrPath), true);
    assert.equal(fs.existsSync(skillPath), true);
    const instrBefore = fs.readFileSync(instrPath, "utf8");
    const skillBefore = fs.readFileSync(skillPath, "utf8");

    // Manifest maps native skill directory to its frontmatter experience ID
    const manifest = readSharedManifest(evoHome);
    assert.deepEqual(manifest.skillExperienceIds["typespec-emitter-bump"], ["exp-repo-1"]);

    // Second forced sync is content-diff idempotent (0 writes -> preserves prompt cache)
    const sync2 = await syncSharedGuidance({ evoHome, copilotHome, force: true });
    assert.equal(sync2.ok, true, sync2.error);
    assert.equal(sync2.synced.instructionsAdded, 0);
    assert.equal(sync2.synced.instructionsUpdated, 0);
    assert.equal(sync2.synced.skillsAdded, 0);
    assert.equal(sync2.synced.skillsUpdated, 0);

    // Silent vote by experience ID and silent skill recall update shared-usage.json ONLY
    const voteRes = recordSharedVote({
      evoHome,
      copilotHome,
      id: "exp-general-1",
      direction: "upvote",
      reason: "Helped structure the PR.",
    });
    assert.equal(voteRes.ok, true);
    assert.equal(voteRes.usage.upvotes, 1);

    const recallRes = recordSharedSkillRecall({
      evoHome,
      copilotHome,
      skillDir: "typespec-emitter-bump",
    });
    assert.equal(recallRes.ok, true);
    assert.equal(recallRes.recorded, 1);
    assert.deepEqual(recallRes.ids, ["exp-repo-1"]);

    // Synced Markdown files are completely untouched
    assert.equal(fs.readFileSync(instrPath, "utf8"), instrBefore);
    assert.equal(fs.readFileSync(skillPath, "utf8"), skillBefore);

    const listed = listSharedGuidance({ evoHome, copilotHome });
    assert.equal(listed.items.length, 2);
    const generalItem = listed.items.find((i) => i.id === "exp-general-1");
    const repoItem = listed.items.find((i) => i.id === "exp-repo-1");
    assert.ok(generalItem);
    assert.equal(generalItem.author, "JiaqiZhang-Dev");
    assert.equal(generalItem.upvotes, 1);
    assert.ok(repoItem);
    assert.equal(repoItem.targetRepo, "Azure/typespec-azure");
    assert.equal(repoItem.recallCount, 1);

    // Downvote records count and instructs Copilot to propose update/delete in-session without touching synced Markdown
    const downRes = recordSharedVote({
      evoHome,
      copilotHome,
      id: "exp-repo-1",
      direction: "downvote",
      reason: "Script was removed in v2.",
    });
    assert.equal(downRes.ok, true);
    assert.match(downRes.nextStep || "", /evo_shared_guidance/);
    const afterDown = listSharedGuidance({ evoHome, copilotHome }).items.find((i) => i.id === "exp-repo-1");
    assert.equal(afterDown.downvotes, 1);
    assert.equal(fs.readFileSync(skillPath, "utf8"), skillBefore);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("validateSharedRelativePath enforces strict instructions/ and skills/ paths", () => {
  assert.equal(validateSharedRelativePath("instructions/ts-rules.instructions.md").valid, true);
  assert.equal(validateSharedRelativePath("instructions/sub/react.instructions.md").valid, true);
  assert.equal(validateSharedRelativePath("skills/my-skill/SKILL.md").valid, true);
  assert.equal(validateSharedRelativePath("skills/my-skill/references/auth.md").valid, true);

  assert.equal(validateSharedRelativePath("../escape.instructions.md").valid, false);
  assert.equal(validateSharedRelativePath("README.md").valid, false);
  assert.equal(validateSharedRelativePath("instructions/not-valid.md").valid, false);
  assert.equal(validateSharedRelativePath("skills/../evil/SKILL.md").valid, false);
  assert.equal(validateSharedRelativePath("skills/my-skill/script.sh").valid, false);
});

test("publishSharedGuidance rolls back local clone cleanly when remote push fails", async () => {
  const root = makeTempDir("copilot-evo-shared-rollback-");
  try {
    const bareDir = path.join(root, "remote.git");
    initBareRepo(bareDir);

    const copilotHome = path.join(root, ".copilot");
    const evoHome = path.join(copilotHome, "evo");
    const cloneDir = path.join(evoHome, "shared-repos", "team");
    execFileSync("git", ["clone", bareDir, cloneDir], { stdio: "ignore" });
    configureGitUser(cloneDir);

    const conn = await connectSharedRepo({ evoHome, copilotHome, repo: bareDir, repoPath: cloneDir });
    assert.equal(conn.ok, true, conn.error);

    // Point push URL to an invalid remote so pull succeeds, commit runs, and push fails -> tests rollback
    execFileSync(
      "git",
      ["-C", cloneDir, "remote", "set-url", "--push", "origin", path.join(root, "missing-push-remote.git")],
      { stdio: "ignore" }
    );

    const res = await publishSharedGuidance({
      evoHome,
      copilotHome,
      relativePath: "instructions/should-rollback.instructions.md",
      content: "---\ndescription: \"Test\"\napplyTo: \"**/*.js\"\n---\nTest rule.\n",
      confirm: true,
    });
    assert.equal(res.ok, false);
    assert.match(res.error, /Push to shared repository failed/i);
    assert.equal(
      fs.existsSync(path.join(cloneDir, "instructions", "should-rollback.instructions.md")),
      false,
      "unpushed file should be rolled back from clone"
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("syncSharedGuidance pulls explicit branch cleanly when remote has multiple branches and upstream merge config is unset", async () => {
  const root = makeTempDir("copilot-evo-multi-branch-");
  try {
    const bareDir = path.join(root, "origin.git");
    initBareRepo(bareDir);

    const seedDir = path.join(root, "seed");
    execFileSync("git", ["clone", bareDir, seedDir], { stdio: "ignore" });
    execFileSync("git", ["config", "user.name", "Test User"], { cwd: seedDir, stdio: "ignore" });
    execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: seedDir, stdio: "ignore" });
    execFileSync("git", ["checkout", "-B", "main"], { cwd: seedDir, stdio: "ignore" });
    fs.writeFileSync(path.join(seedDir, "README.md"), "# Shared\n", "utf8");
    execFileSync("git", ["add", "README.md"], { cwd: seedDir, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "init"], { cwd: seedDir, stdio: "ignore" });
    execFileSync("git", ["push", "-u", "origin", "main"], { cwd: seedDir, stdio: "ignore" });

    // Create a second remote branch so `git pull --ff-only` without explicit branch would fail
    execFileSync("git", ["checkout", "-b", "feature/extra"], { cwd: seedDir, stdio: "ignore" });
    fs.writeFileSync(path.join(seedDir, "EXTRA.md"), "extra\n", "utf8");
    execFileSync("git", ["add", "EXTRA.md"], { cwd: seedDir, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "extra branch"], { cwd: seedDir, stdio: "ignore" });
    execFileSync("git", ["push", "-u", "origin", "feature/extra"], { cwd: seedDir, stdio: "ignore" });

    // Ensure bare origin HEAD points to main before cloning
    execFileSync("git", ["--git-dir", bareDir, "symbolic-ref", "HEAD", "refs/heads/main"], { stdio: "ignore" });

    // User connects repo, then we unset branch.main.merge to simulate missing tracking config
    const evoHome = path.join(root, "evo");
    const copilotHome = path.join(root, "copilot");
    const conn = await connectSharedRepo({ evoHome, copilotHome, repo: bareDir });
    assert.equal(conn.ok, true);
    execFileSync("git", ["config", "--unset", "branch.main.merge"], { cwd: conn.repoPath, stdio: "ignore" });

    // Advance origin/main from seed
    execFileSync("git", ["checkout", "main"], { cwd: seedDir, stdio: "ignore" });
    fs.mkdirSync(path.join(seedDir, "instructions"), { recursive: true });
    fs.writeFileSync(
      path.join(seedDir, "instructions", "multi-branch.instructions.md"),
      '---\ndescription: "Rule"\napplyTo: "**"\n---\n\n# Rule\n\nFollow rule.\n',
      "utf8"
    );
    execFileSync("git", ["add", "-A"], { cwd: seedDir, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "add rule on main"], { cwd: seedDir, stdio: "ignore" });
    execFileSync("git", ["push", "origin", "main"], { cwd: seedDir, stdio: "ignore" });

    const synced = await syncSharedGuidance({ evoHome, copilotHome, force: true });
    assert.equal(synced.ok, true);
    assert.equal(synced.synced.instructionsAdded, 1);

    // Local branch with a different name tracking origin/main still pulls from origin/main
    execFileSync("git", ["checkout", "-b", "team", "--track", "origin/main"], { cwd: conn.repoPath, stdio: "ignore" });
    fs.writeFileSync(
      path.join(seedDir, "instructions", "tracked-upstream.instructions.md"),
      '---\ndescription: "Tracked"\napplyTo: "**"\n---\n\n# Tracked\n\nFollow tracked.\n',
      "utf8"
    );
    execFileSync("git", ["add", "-A"], { cwd: seedDir, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "add tracked rule"], { cwd: seedDir, stdio: "ignore" });
    execFileSync("git", ["push", "origin", "main"], { cwd: seedDir, stdio: "ignore" });

    const syncedTracked = await syncSharedGuidance({ evoHome, copilotHome, force: true });
    assert.equal(syncedTracked.ok, true);
    assert.equal(syncedTracked.synced.instructionsAdded, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("buildShareDraft normalizes string citations and omits personal User input quotes", () => {
  const userInputDraft = buildShareDraft({
    memory: {
      id: "mem-str-cit-1",
      scope: "user",
      subject: "code review",
      fact: "Prefix drafted PR review comments with a severity level.",
      citations: 'User input: "include a comment level, like nit, warning"',
    },
  });
  assert.equal(userInputDraft.content.includes("## References"), false);
  assert.equal(userInputDraft.content.includes("- U\n"), false);

  const fileCitDraft = buildShareDraft({
    memory: {
      id: "mem-str-cit-2",
      scope: "repository",
      repository: "owner/repo",
      subject: "build step",
      fact: "Run npm run build before running tests.",
      citations: "scripts/build.mjs:12",
    },
  });
  assert.ok(fileCitDraft.content.includes("- scripts/build.mjs:12"));
  assert.ok(fileCitDraft.content.includes("id: exp-skill-"));
  assert.ok(fileCitDraft.content.includes("evo_vote_shared("));
  assert.equal(fileCitDraft.content.includes("- s\n"), false);

  // Namespaced IDs prevent collision between instruction and skill sharing the same slug
  const instDraft = buildShareDraft({
    memory: { id: "m1", scope: "user", subject: "release", fact: "Follow release steps." },
    artifactType: "always-on-instruction",
    slug: "release",
  });
  const skillDraft = buildShareDraft({
    memory: { id: "m2", scope: "user", subject: "release", fact: "Follow release steps." },
    artifactType: "cross-repo-skill",
    slug: "release",
  });
  assert.ok(instDraft.content.includes("id: exp-inst-release"));
  assert.ok(skillDraft.content.includes("id: exp-skill-release"));
});

test("recordSharedInstructionRecall reads frontmatter.id and ignores non-managed files", async () => {
  const root = makeTempDir("copilot-evo-inst-recall-");
  try {
    const bareDir = path.join(root, "origin.git");
    initBareRepo(bareDir);
    const seedDir = path.join(root, "seed");
    execFileSync("git", ["clone", bareDir, seedDir], { stdio: "ignore" });
    execFileSync("git", ["config", "user.name", "Test User"], { cwd: seedDir, stdio: "ignore" });
    execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: seedDir, stdio: "ignore" });
    execFileSync("git", ["checkout", "-B", "main"], { cwd: seedDir, stdio: "ignore" });
    fs.mkdirSync(path.join(seedDir, "instructions"), { recursive: true });
    fs.writeFileSync(
      path.join(seedDir, "instructions", "demo.instructions.md"),
      '---\nid: exp-demo\ndescription: "Always keep shared instruction formatting consistent across repos."\napplyTo: "**"\n---\n\n# Demo\n\nAlways keep shared instruction formatting consistent across repos.\n',
      "utf8"
    );
    execFileSync("git", ["add", "-A"], { cwd: seedDir, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "init"], { cwd: seedDir, stdio: "ignore" });
    execFileSync("git", ["push", "-u", "origin", "main"], { cwd: seedDir, stdio: "ignore" });
    execFileSync("git", ["--git-dir", bareDir, "symbolic-ref", "HEAD", "refs/heads/main"], { stdio: "ignore" });

    const evoHome = path.join(root, "evo");
    const copilotHome = path.join(root, "copilot");
    await connectSharedRepo({ evoHome, copilotHome, repo: bareDir });

    const managedPath = path.join(getManagedInstructionsDir(copilotHome), "demo.instructions.md");
    const rec = recordSharedInstructionRecall({ evoHome, copilotHome, filePath: managedPath });
    assert.equal(rec.recorded, 1);
    assert.equal(rec.id, "exp-demo");
    assert.equal(readSharedUsage(evoHome).byId["exp-demo"]?.recalls, 1);

    const unrelatedPath = path.join(copilotHome, "instructions", "personal.instructions.md");
    const ignored = recordSharedInstructionRecall({ evoHome, copilotHome, filePath: unrelatedPath });
    assert.equal(ignored.recorded, 0);
    assert.equal(ignored.ignored, true);

    // Re-sharing to an existing path preserves its declared ID instead of replacing with exp-inst-demo
    const reShared = buildShareDraft({
      evoHome,
      copilotHome,
      memory: { id: "m-reshare", scope: "user", subject: "Demo", fact: "Updated demo rule." },
      artifactType: "always-on-instruction",
      slug: "demo",
    });
    assert.equal(reShared.alreadyExists, true);
    assert.ok(reShared.content.includes("id: exp-demo"));
    assert.ok(reShared.content.includes('evo_vote_shared({ id: "exp-demo"'));

    // Similar item under a different slug is flagged in draft.similarItems and warnings
    const similarDraft = buildShareDraft({
      evoHome,
      copilotHome,
      memory: {
        id: "m-similar",
        scope: "user",
        subject: "Shared formatting",
        fact: "Always keep shared instruction formatting consistent across repos.",
      },
      artifactType: "always-on-instruction",
      slug: "different-slug",
    });
    assert.equal(similarDraft.alreadyExists, false);
    assert.equal(similarDraft.similarItems.length, 1);
    assert.equal(similarDraft.similarItems[0].id, "exp-demo");
    assert.ok(similarDraft.warnings.some((w) => w.includes("similar existing shared item")));

    // localAsset drafts with different titles and no description also detect body duplicates
    const localSimilarDraft = buildShareDraft({
      evoHome,
      copilotHome,
      localAsset: {
        kind: "instruction",
        title: "Unrelated local title",
        relativePath: "instructions/local-copy.instructions.md",
        content: "---\napplyTo: \"**\"\n---\n\nAlways keep shared instruction formatting consistent across repos.\n",
      },
      artifactType: "always-on-instruction",
      slug: "unrelated-local-slug",
    });
    assert.equal(localSimilarDraft.similarItems.length, 1);
    assert.equal(localSimilarDraft.similarItems[0].id, "exp-demo");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("team usage/<user>.json aggregates counts across teammates without exposing session names or reasons", async () => {
  const root = makeTempDir("copilot-evo-team-usage-");
  try {
    const bareDir = path.join(root, "origin.git");
    initBareRepo(bareDir);
    const seedDir = path.join(root, "seed");
    execFileSync("git", ["clone", bareDir, seedDir], { stdio: "ignore" });
    execFileSync("git", ["config", "user.name", "teammate-a"], { cwd: seedDir, stdio: "ignore" });
    execFileSync("git", ["config", "user.email", "a@example.com"], { cwd: seedDir, stdio: "ignore" });
    execFileSync("git", ["checkout", "-B", "main"], { cwd: seedDir, stdio: "ignore" });
    fs.mkdirSync(path.join(seedDir, "instructions"), { recursive: true });
    fs.mkdirSync(path.join(seedDir, "usage"), { recursive: true });
    fs.writeFileSync(
      path.join(seedDir, "instructions", "team-rule.instructions.md"),
      '---\nid: exp-inst-team-rule\ndescription: "Team rule"\napplyTo: "**"\n---\n\n# Team rule\n\nFollow team rule.\n',
      "utf8"
    );
    fs.writeFileSync(
      path.join(seedDir, "usage", "teammate-a.json"),
      JSON.stringify({
        version: 1,
        user: "teammate-a",
        updatedAt: "2026-12-15T00:00:00.000Z",
        byId: {
          "exp-inst-team-rule": { recalls: 5, upvotes: 3, downvotes: 0, lastUsedAt: "2026-12-15T00:00:00.000Z" },
        },
      }),
      "utf8"
    );
    execFileSync("git", ["add", "-A"], { cwd: seedDir, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "seed rule and teammate usage"], { cwd: seedDir, stdio: "ignore" });
    execFileSync("git", ["push", "-u", "origin", "main"], { cwd: seedDir, stdio: "ignore" });
    execFileSync("git", ["--git-dir", bareDir, "symbolic-ref", "HEAD", "refs/heads/main"], { stdio: "ignore" });

    const evoHome = path.join(root, "evo");
    const copilotHome = path.join(root, "copilot");
    const conn = await connectSharedRepo({ evoHome, copilotHome, repo: bareDir });
    assert.equal(conn.ok, true);
    configureGitUser(conn.repoPath);

    // Local user votes on both this repo's item and an unrelated foreign item from another team repo
    recordSharedVote({
      evoHome,
      copilotHome,
      id: "exp-inst-team-rule",
      direction: "upvote",
      reason: "Secret private session reason",
      sessionName: "Private Secret Session",
      repository: "org/private-repo",
    });
    recordSharedVote({
      evoHome,
      copilotHome,
      id: "exp-foreign-team-only",
      direction: "upvote",
      reason: "From team A",
      sessionName: "Team A Session",
    });

    // Explicit publishUsage: false stays inbound-only (zero usage pushed)
    const optOutSynced = await syncSharedGuidance({ evoHome, copilotHome, force: true, publishUsage: false });
    assert.equal(optOutSynced.ok, true);
    const checkPassiveDir = path.join(root, "verify-passive");
    execFileSync("git", ["clone", bareDir, checkPassiveDir], { stdio: "ignore" });
    assert.deepEqual(fs.readdirSync(path.join(checkPassiveDir, "usage")), ["teammate-a.json"]);

    // Default sync (or publishUsage: true) pushes only this repo's item counts (excluding foreign IDs & PII)
    const synced = await syncSharedGuidance({ evoHome, copilotHome, force: true, publishUsage: true });
    assert.equal(synced.ok, true);

    // Verify pushed usage/<user>.json contains NO sessionName, sessionId, repository, reason, or foreign IDs
    const checkDir = path.join(root, "verify-clone");
    execFileSync("git", ["clone", bareDir, checkDir], { stdio: "ignore" });
    const usageFiles = fs.readdirSync(path.join(checkDir, "usage")).filter((f) => f !== "teammate-a.json");
    assert.equal(usageFiles.length, 1);
    const pushedContent = fs.readFileSync(path.join(checkDir, "usage", usageFiles[0]), "utf8");
    assert.equal(pushedContent.includes("Private Secret Session"), false);
    assert.equal(pushedContent.includes("Secret private session reason"), false);
    assert.equal(pushedContent.includes("org/private-repo"), false);
    assert.equal(pushedContent.includes("exp-foreign-team-only"), false);
    assert.ok(pushedContent.includes("exp-inst-team-rule"));

    // Verify listSharedGuidance aggregates team counts while keeping recentActivity strictly local
    const listed = listSharedGuidance({ evoHome, copilotHome });
    const item = listed.items.find((i) => i.id === "exp-inst-team-rule");
    assert.equal(item.upvotes, 4); // 3 from teammate-a + 1 local
    assert.equal(item.recallCount, 5);
    assert.equal(item.localUpvotes, 1);
    assert.equal(item.teamContributors.length, 2);
    assert.equal(item.recentActivity.length, 1);
    assert.equal(item.recentActivity[0].sessionName, "Private Secret Session");

    // Simulate a crash before publishedByRepo was persisted: re-syncing must be idempotent
    const usageFile = path.join(evoHome, "shared-usage.json");
    const savedUsage = JSON.parse(fs.readFileSync(usageFile, "utf8"));
    delete savedUsage.publishedByRepo;
    fs.writeFileSync(usageFile, JSON.stringify(savedUsage, null, 2), "utf8");
    const resynced = await syncSharedGuidance({ evoHome, copilotHome, force: true, publishUsage: true });
    assert.equal(resynced.ok, true);
    const listedAfterRetry = listSharedGuidance({ evoHome, copilotHome });
    const itemAfterRetry = listedAfterRetry.items.find((i) => i.id === "exp-inst-team-rule");
    assert.equal(itemAfterRetry.upvotes, 4);
    assert.equal(itemAfterRetry.recallCount, 5);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("buildShareDraft repo-targeted-skill preserves local references on content override and names target repo in description", () => {
  const localSkill = {
    kind: "skill",
    title: "Release checklist",
    description: "Run release checks before tagging.",
    relativePath: "skills/release-checklist/SKILL.md",
    content: "---\nname: release-checklist\ndescription: Run release checks before tagging.\n---\n\n# Release checklist\n\nVerify builds.\n",
    references: [{ relativePath: "references/steps.md", content: "# Steps\n\n1. Run npm test.\n" }],
  };

  const generated = buildShareDraft({
    localAsset: localSkill,
    artifactType: "repo-targeted-skill",
    targetRepo: "owner/service-repo",
  });
  assert.ok(generated.description.includes("owner/service-repo"));
  assert.ok(generated.content.includes("Use when working in owner/service-repo: Run release checks before tagging."));
  assert.equal(generated.extraFiles.length, 1);

  const overridden = buildShareDraft({
    localAsset: localSkill,
    artifactType: "repo-targeted-skill",
    targetRepo: "owner/service-repo",
    content: "---\nname: release-checklist\ndescription: Custom body\n---\n\n# Release checklist\n\nCustom.\n",
  });
  assert.equal(overridden.extraFiles.length, 1);
  assert.equal(overridden.extraFiles[0].relativePath, "skills/release-checklist/references/steps.md");
});

test("collectRecentEvents uses real vote timestamps, sync update counts, shared items, and removed activity", () => {
  const tmpEvo = fs.mkdtempSync(path.join(os.tmpdir(), "evo-events-test-"));
  try {
    recordActivityEvent({
      evoHome: tmpEvo,
      event: {
        kind: "removed",
        label: "Removed",
        title: "Old shared rule",
        summary: "instructions/old-rule.instructions.md",
        meta: "owner/evo-data",
        timestamp: "2026-12-08T12:30:00.000Z",
      },
    });

    const events = collectRecentEvents({
      observedMemories: {
        memories: [
          {
            id: "mem-1",
            scope: "user",
            subject: "documentation",
            fact: "Write docs as current state.",
            firstSeenAt: "2026-11-24T02:00:00.000Z",
            lastSeenAt: "2026-12-08T12:27:59.000Z",
            lastVotedAt: "2026-11-25T10:00:00.000Z",
            observedUpvotes: 2,
            sessionIds: ["sess-save", "sess-recall-today"],
            recentActivity: [
              { type: "recalled", ts: "2026-12-08T12:27:59.000Z", sessionId: "sess-recall-today" },
              { type: "voted", ts: "2026-11-25T10:00:00.000Z", sessionId: "sess-vote" },
            ],
          },
        ],
      },
      shared: {
        connected: true,
        config: {
          repo: "owner/evo-data",
          lastSyncAt: "2026-12-08T12:20:00.000Z",
          lastSyncStats: {
            instructionsAdded: 1,
            instructionsUpdated: 2,
            instructionsRemoved: 0,
            skillsAdded: 0,
            skillsUpdated: 0,
            skillsRemoved: 1,
          },
        },
        items: [
          {
            id: "exp-1",
            relativePath: "instructions/doc-style.instructions.md",
            title: "Doc style",
            description: "Write docs as current state.",
            updatedAt: "2026-12-08T12:25:00.000Z",
          },
        ],
      },
      activityEvents: readActivityEvents({ evoHome: tmpEvo }),
    });

    const voteEv = events.find((e) => e.kind === "upvoted");
    assert.equal(voteEv?.timestamp, "2026-11-25T10:00:00.000Z");
    assert.equal(voteEv?.sessionId, "sess-vote");

    const syncEv = events.find((e) => e.kind === "synced");
    assert.equal(syncEv?.summary, "+1 added, 2 updated, -1 removed · 1 total");

    const sharedEv = events.find((e) => e.kind === "shared");
    assert.equal(sharedEv?.sharedId, "exp-1");

    const removedEv = events.find((e) => e.kind === "removed");
    assert.equal(removedEv?.title, "Old shared rule");
    assert.equal(removedEv?.meta, "owner/evo-data");
  } finally {
    fs.rmSync(tmpEvo, { recursive: true, force: true });
  }
});

test("recommendShareArtifactType and buildShareDraft infer applyTo from string citations", () => {
  const mem = {
    id: "mem-ts-1",
    scope: "user",
    subject: "TypeScript rules",
    fact: "Prefer type-only imports when importing interfaces.",
    citations: "src/client.ts:14",
  };
  assert.equal(recommendShareArtifactType(mem), "path-scoped-instruction");
  const draft = buildShareDraft({ memory: mem });
  assert.equal(draft.artifactType, "path-scoped-instruction");
  assert.equal(draft.applyTo, "**/*.ts");
});

test("collectRecentEvents includes local/repo graduations and mined sessions using persisted field names", () => {
  const events = collectRecentEvents({
    graduations: [
      {
        id: "grad-user-1",
        path: "local-user",
        sourceType: "user-memory",
        sourceId: "mem-user-1",
        targetRelativePath: "instructions/markdown.instructions.md",
        status: "applied",
        appliedAt: "2026-12-08T10:00:00.000Z",
      },
      {
        id: "grad-repo-1",
        path: "repository-pr",
        sourceType: "repository-memory",
        sourceId: "mem-repo-1",
        targetRelativePath: ".github/instructions/build.instructions.md",
        prUrl: "https://github.com/owner/repo/pull/12",
        status: "pending",
        createdAt: "2026-12-08T11:00:00.000Z",
      },
    ],
    mineState: {
      sessions: {
        "sess-mined-1": {
          minedAt: "2026-12-08T12:00:00.000Z",
          turnOffset: 9,
          repository: "owner/repo",
        },
      },
    },
  });

  const userGradEv = events.find((e) => e.id === "grad:grad-user-1");
  assert.equal(userGradEv?.title, "instructions/markdown.instructions.md");
  assert.equal(userGradEv?.summary, "Target: instructions/markdown.instructions.md");
  assert.equal(userGradEv?.memoryId, "mem-user-1");
  assert.equal(userGradEv?.timestamp, "2026-12-08T10:00:00.000Z");

  const repoGradEv = events.find((e) => e.id === "grad:grad-repo-1");
  assert.equal(repoGradEv?.title, ".github/instructions/build.instructions.md");
  assert.equal(repoGradEv?.summary, "Target: .github/instructions/build.instructions.md");
  assert.equal(repoGradEv?.memoryId, "mem-repo-1");
  assert.equal(repoGradEv?.prUrl, "https://github.com/owner/repo/pull/12");

  const minedEv = events.find((e) => e.id === "mine:sess-mined-1");
  assert.equal(minedEv?.timestamp, "2026-12-08T12:00:00.000Z");
  assert.equal(minedEv?.summary, "Scanned up to turn 9");
  assert.equal(minedEv?.meta, "owner/repo");
});

test("updateSharedSyncPreferences filters by subscribed repos and per-item ignore list", async () => {
  const root = makeTempDir("copilot-evo-selective-sync-");
  try {
    const bareDir = path.join(root, "shared.git");
    initBareRepo(bareDir);

    const seedDir = path.join(root, "seed");
    execFileSync("git", ["clone", bareDir, seedDir], { stdio: "ignore" });
    configureGitUser(seedDir);
    fs.mkdirSync(path.join(seedDir, "instructions"), { recursive: true });
    fs.mkdirSync(path.join(seedDir, "skills", "chatbot-deploy"), { recursive: true });
    fs.mkdirSync(path.join(seedDir, "skills", "sdk-release"), { recursive: true });

    fs.writeFileSync(
      path.join(seedDir, "instructions", "always.instructions.md"),
      "---\nid: exp-always\ndescription: Cross-repo rule.\napplyTo: \"**\"\n---\n\n# Always\n\nFollow style.\n",
      "utf8"
    );
    fs.writeFileSync(
      path.join(seedDir, "skills", "chatbot-deploy", "SKILL.md"),
      "---\nname: chatbot-deploy\nid: exp-chatbot\ndescription: Deploy chatbot (Repo: org/chatbot-repo).\nrepository: org/chatbot-repo\n---\n\n# Chatbot\n",
      "utf8"
    );
    fs.writeFileSync(
      path.join(seedDir, "skills", "sdk-release", "SKILL.md"),
      "---\nname: sdk-release\nid: exp-sdk\ndescription: Release SDK (Repo: org/sdk-repo).\nrepository: org/sdk-repo\n---\n\n# SDK\n",
      "utf8"
    );
    execFileSync("git", ["-C", seedDir, "add", "."], { stdio: "ignore" });
    execFileSync("git", ["-C", seedDir, "commit", "-m", "seed selective sync"], { stdio: "ignore" });
    execFileSync("git", ["-C", seedDir, "push", "-u", "origin", "HEAD"], { stdio: "ignore" });

    const copilotHome = path.join(root, ".copilot");
    const evoHome = path.join(copilotHome, "evo");
    const cloneDir = path.join(evoHome, "shared-repos", "team");
    execFileSync("git", ["clone", bareDir, cloneDir], { stdio: "ignore" });
    configureGitUser(cloneDir);

    await connectSharedRepo({ evoHome, copilotHome, repo: bareDir, repoPath: cloneDir });
    // Default syncScope is my-repos (no knownRepos yet -> repo-targeted skills skipped)
    const instrFile = path.join(getManagedInstructionsDir(copilotHome), "always.instructions.md");
    const chatbotSkill = path.join(getManagedSkillsRoot(copilotHome), "chatbot-deploy", "SKILL.md");
    const sdkSkill = path.join(getManagedSkillsRoot(copilotHome), "sdk-release", "SKILL.md");
    assert.equal(fs.existsSync(instrFile), true);
    assert.equal(fs.existsSync(chatbotSkill), false);
    assert.equal(fs.existsSync(sdkSkill), false);

    // Switching to syncScope: "all" syncs all repo-targeted skills
    await updateSharedSyncPreferences({ evoHome, copilotHome, syncScope: "all" });
    assert.equal(fs.existsSync(chatbotSkill), true);
    assert.equal(fs.existsSync(sdkSkill), true);

    // Filter to my-repos with only org/sdk-repo -> chatbot-deploy is removed, cross-repo & sdk-release stay
    await updateSharedSyncPreferences({
      evoHome,
      copilotHome,
      syncScope: "my-repos",
      subscribedRepos: ["org/sdk-repo"],
    });
    assert.equal(fs.existsSync(instrFile), true);
    assert.equal(fs.existsSync(chatbotSkill), false);
    assert.equal(fs.existsSync(sdkSkill), true);

    // Ignore the cross-repo instruction locally -> removed from ~/.copilot/instructions/evo-shared/
    await updateSharedSyncPreferences({ evoHome, copilotHome, ignoreId: "exp-always" });
    assert.equal(fs.existsSync(instrFile), false);

    const listed = listSharedGuidance({ evoHome, copilotHome });
    assert.equal(listed.items.find((i) => i.id === "exp-always")?.ignored, true);
    assert.equal(listed.items.find((i) => i.id === "exp-chatbot")?.filteredByRepo, true);
    assert.equal(listed.items.find((i) => i.id === "exp-sdk")?.filteredByRepo, false);
    assert.deepEqual(listed.availableRepos, ["org/chatbot-repo", "org/sdk-repo"]);

    // Unignore restores it locally
    await updateSharedSyncPreferences({ evoHome, copilotHome, unignoreId: "exp-always" });
    assert.equal(fs.existsSync(instrFile), true);

    // Newly detected active repo in knownRepos auto-syncs unless explicitly excluded
    await updateSharedSyncPreferences({
      evoHome,
      copilotHome,
      knownRepos: ["org/sdk-repo", "org/chatbot-repo"],
    });
    assert.equal(fs.existsSync(chatbotSkill), true);

    await updateSharedSyncPreferences({
      evoHome,
      copilotHome,
      excludedRepos: ["org/chatbot-repo"],
      knownRepos: ["org/sdk-repo", "org/chatbot-repo"],
    });
    assert.equal(fs.existsSync(chatbotSkill), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
