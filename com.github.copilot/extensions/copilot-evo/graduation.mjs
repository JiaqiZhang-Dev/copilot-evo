import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  getCopilotHome,
  getEvoHome,
  jaccardOverlap,
  normalizeRepoSlug,
  parseFrontmatter,
  readJsonSafe,
  runExecFile,
  safeResolveInside,
  slugify,
  tokenizeForSimilarity,
  writeJson,
} from "./common.mjs";
import { fullLeakCheck, redactString } from "./sanitize.mjs";
import { readSharedManifest } from "./shared-guidance.mjs";
import { makeObservedMemoryId } from "./memory-observer.mjs";

export const USER_GRADUATION_TARGETS = [
  "copilot-instructions",
  "instructions-file",
  "skill",
];

export const REPO_GRADUATION_TARGETS = [
  "copilot-instructions",
  "agents-md",
  "instructions-file",
  "prompt-file",
  "skill",
];

export const PROPOSAL_KINDS = ["graduate", "revise"];

export const GRADUATE_PROPOSAL_TARGETS = [
  "local-instruction",
  "local-skill",
  "repo-pr",
  "share",
];

export const REVISE_PROPOSAL_TARGETS = ["update", "delete"];

export const PROPOSAL_TARGETS = [
  ...GRADUATE_PROPOSAL_TARGETS,
  ...REVISE_PROPOSAL_TARGETS,
];

function graduationsPath(evoHome) {
  return path.join(evoHome, "graduations.json");
}

function proposalsPath(evoHome) {
  return path.join(evoHome, "proposals.json");
}

export function loadGraduations(evoHome) {
  const loaded = readJsonSafe(graduationsPath(evoHome), null);
  return {
    version: 1,
    records: Array.isArray(loaded?.records) ? loaded.records : [],
  };
}

function saveGraduations(evoHome, records) {
  writeJson(graduationsPath(evoHome), {
    version: 1,
    records: records.slice(0, 500),
  });
}

export function recordSharedMemoryGraduation({
  evoHome,
  copilotHome,
  memoryId,
  relativePath,
  repository = "",
} = {}) {
  const resolvedEvoHome = getEvoHome(evoHome, copilotHome);
  const sourceId = String(memoryId || "").trim();
  const targetRelativePath = String(relativePath || "").trim();
  if (!sourceId || !targetRelativePath) return { ok: false };
  const state = loadGraduations(resolvedEvoHome);
  const existingIdx = state.records.findIndex(
    (r) => r.path === "shared-team" && r.sourceId === sourceId && r.targetRelativePath === targetRelativePath
  );
  const now = new Date().toISOString();
  const record = {
    id: existingIdx >= 0 ? state.records[existingIdx].id : `grad-shared-${crypto.randomBytes(4).toString("hex")}`,
    path: "shared-team",
    sourceType: "memory",
    sourceId,
    targetRelativePath,
    repository: String(repository || "").trim(),
    status: "shared",
    createdAt: existingIdx >= 0 ? state.records[existingIdx].createdAt : now,
    appliedAt: now,
  };
  const next = existingIdx >= 0 ? state.records.filter((_, i) => i !== existingIdx) : state.records;
  saveGraduations(resolvedEvoHome, [record, ...next]);
  return { ok: true, record };
}

export function loadMemoryProposals(evoHome) {
  const loaded = readJsonSafe(proposalsPath(evoHome), null);
  return {
    version: 1,
    records: Array.isArray(loaded?.records) ? loaded.records : [],
  };
}

function saveMemoryProposals(evoHome, records) {
  writeJson(proposalsPath(evoHome), {
    version: 1,
    records: records.slice(0, 500),
  });
}

export function recordMemoryProposal({
  evoHome,
  copilotHome,
  memoryId = "",
  scope = "",
  repository = "",
  fact = "",
  kind = "",
  target = "",
  reason = "",
  suggestedFact = "",
} = {}) {
  const resolvedEvoHome = getEvoHome(evoHome, copilotHome);
  const normalizedKind = String(kind || "").trim().toLowerCase();
  const normalizedTarget = String(target || "").trim().toLowerCase();
  if (!PROPOSAL_KINDS.includes(normalizedKind)) {
    return { ok: false, error: `Invalid proposal kind "${kind}". Expected: ${PROPOSAL_KINDS.join(", ")}.` };
  }
  const allowedTargets = normalizedKind === "graduate" ? GRADUATE_PROPOSAL_TARGETS : REVISE_PROPOSAL_TARGETS;
  if (!allowedTargets.includes(normalizedTarget)) {
    return {
      ok: false,
      error: `Invalid proposal target "${target}" for kind "${normalizedKind}". Expected: ${allowedTargets.join(", ")}.`,
    };
  }

  // Fall back to the observer's canonical hash when vote_memory callers only pass scope + fact.
  let resolvedId = String(memoryId || "").trim();
  if (!resolvedId && fact) {
    const normalizedScope = String(scope || "").trim().toLowerCase() === "repository" ? "repository" : "user";
    const normalizedRepo = normalizedScope === "repository" ? normalizeRepoSlug(repository || "") : null;
    resolvedId = makeObservedMemoryId({ scope: normalizedScope, repository: normalizedRepo, fact });
  }
  if (!resolvedId) {
    return { ok: false, error: "A memoryId (or scope + fact) is required to record a proposal." };
  }

  const cleanReason = String(reason || "").trim();
  if (!cleanReason) {
    return { ok: false, error: "A short reason explaining the proposal is required." };
  }

  const state = loadMemoryProposals(resolvedEvoHome);
  const existing = state.records.find((r) => r.memoryId === resolvedId);
  // Preserve dismissed tombstones so repeated votes do not undo the user's dismissal.
  if (existing?.status === "dismissed") {
    return { ok: true, skipped: true, proposal: existing };
  }
  const now = new Date().toISOString();
  const record = {
    memoryId: resolvedId,
    kind: normalizedKind,
    target: normalizedTarget,
    reason: cleanReason.slice(0, 500),
    ...(normalizedTarget === "update" && String(suggestedFact || "").trim()
      ? { suggestedFact: String(suggestedFact).trim().slice(0, 1000) }
      : {}),
    status: "open",
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
  const next = [record, ...state.records.filter((r) => r.memoryId !== resolvedId)];
  saveMemoryProposals(resolvedEvoHome, next);
  return { ok: true, proposal: record };
}

export function dismissMemoryProposal({ evoHome, copilotHome, memoryId = "" } = {}) {
  const resolvedEvoHome = getEvoHome(evoHome, copilotHome);
  const id = String(memoryId || "").trim();
  if (!id) return { ok: false, error: "memoryId is required." };

  const state = loadMemoryProposals(resolvedEvoHome);
  const idx = state.records.findIndex((r) => r.memoryId === id);
  if (idx < 0) return { ok: false, error: `Proposal not found for memory: ${id}` };

  // Keep a dismissed tombstone instead of deleting so future upvotes do not re-propose this memory.
  const updated = {
    ...state.records[idx],
    status: "dismissed",
    dismissedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  state.records[idx] = updated;
  saveMemoryProposals(resolvedEvoHome, state.records);
  return { ok: true, proposal: updated };
}

export function clearMemoryProposal({ evoHome, copilotHome, memoryId = "" } = {}) {
  const resolvedEvoHome = getEvoHome(evoHome, copilotHome);
  const id = String(memoryId || "").trim();
  if (!id) return { ok: false };

  const state = loadMemoryProposals(resolvedEvoHome);
  const next = state.records.filter((r) => r.memoryId !== id);
  if (next.length !== state.records.length) {
    saveMemoryProposals(resolvedEvoHome, next);
  }
  return { ok: true };
}

function listMarkdownFilesRecursive(rootDir, relPrefix = "", suffix = ".md") {
  if (!fs.existsSync(rootDir)) return [];
  const out = [];
  let entries;
  try {
    entries = fs.readdirSync(rootDir, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    const full = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listMarkdownFilesRecursive(full, rel, suffix));
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith(suffix)) {
      out.push({ rel, full });
    }
  }
  return out;
}

function listSkillFiles(skillsRoot) {
  if (!fs.existsSync(skillsRoot)) return [];
  const out = [];
  let entries;
  try {
    entries = fs.readdirSync(skillsRoot, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    const full = path.join(skillsRoot, entry.name, "SKILL.md");
    if (fs.existsSync(full)) {
      out.push({ dirName: entry.name, rel: `${entry.name}/SKILL.md`, full });
    }
  }
  return out;
}

function findPotentialDuplicates(existingFiles, candidateText, targetRelativePath = "") {
  const candTokens = tokenizeForSimilarity(candidateText);
  const duplicates = [];
  const normalizedTarget = String(targetRelativePath || "").replace(/\\/g, "/").toLowerCase();

  for (const file of existingFiles) {
    const fileRel = String(file.relativePath || "").replace(/\\/g, "/");
    const samePath = normalizedTarget && fileRel.toLowerCase() === normalizedTarget;
    const fileTokens = tokenizeForSimilarity(`${file.description || ""} ${file.content || ""}`);
    const overlap = jaccardOverlap(candTokens, fileTokens);
    const exactPhraseMatch =
      candidateText.trim().length >= 24 &&
      String(file.content || "").toLowerCase().includes(candidateText.trim().toLowerCase().slice(0, 60));

    if (samePath || exactPhraseMatch || overlap >= 0.35) {
      duplicates.push({
        relativePath: fileRel,
        fullPath: file.fullPath,
        managedByShared: Boolean(file.managedByShared),
        samePath: Boolean(samePath),
        exactPhraseMatch: Boolean(exactPhraseMatch),
        similarity: Number(overlap.toFixed(2)),
      });
    }
  }
  duplicates.sort((a, b) => Number(b.samePath) - Number(a.samePath) || b.similarity - a.similarity);
  return duplicates;
}

function normalizeCitationList(citations) {
  if (Array.isArray(citations)) return citations;
  if (typeof citations === "string" && citations.trim()) return [citations.trim()];
  return [];
}

function inferApplyToGlob(citations = []) {
  const counts = new Map();
  for (const raw of normalizeCitationList(citations)) {
    const text = String(raw || "");
    const matches = text.match(/\.[a-z0-9]{1,8}(?=[:\s,)\]]|$)/gi) || [];
    for (const m of matches) {
      const ext = m.toLowerCase();
      if ([".com", ".org", ".io", ".net", ".dev"].includes(ext)) continue;
      counts.set(ext, (counts.get(ext) || 0) + 1);
    }
  }
  if (!counts.size) return "";
  const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
  return `**/*${best}`;
}

function yamlQuote(value) {
  return JSON.stringify(String(value || "").replace(/\r?\n/g, " ").trim());
}

function buildRootAppendContent(existingContent, { heading, body }) {
  const existing = String(existingContent || "");
  const block = `## ${heading}\n\n${body.trim()}\n`;
  if (!existing.trim()) {
    return `# Copilot Instructions\n\n${block}`;
  }
  const trimmed = existing.trimEnd();
  return `${trimmed}\n\n${block}`;
}

// ============================================================================
// 4a. Graduate user memory -> local ~/.copilot/
// ============================================================================

export function inspectLocalUserCustomizations({ copilotHome, evoHome } = {}) {
  const resolvedCopilotHome = getCopilotHome(copilotHome);
  const resolvedEvoHome = getEvoHome(evoHome, resolvedCopilotHome);
  const sharedManifest = readSharedManifest(resolvedEvoHome);
  const managedSkillSet = new Set((sharedManifest.managedSkills || []).map((s) => String(s).toLowerCase()));
  const files = [];

  const rootInstr = path.join(resolvedCopilotHome, "copilot-instructions.md");
  if (fs.existsSync(rootInstr)) {
    const content = fs.readFileSync(rootInstr, "utf8");
    files.push({
      kind: "copilot-instructions",
      relativePath: "copilot-instructions.md",
      fullPath: rootInstr,
      managedByShared: false,
      description: "Always-on local user instructions",
      content,
    });
  }

  const instrRoot = path.join(resolvedCopilotHome, "instructions");
  for (const f of listMarkdownFilesRecursive(instrRoot, "", ".instructions.md")) {
    const content = fs.readFileSync(f.full, "utf8");
    const { frontmatter } = parseFrontmatter(content);
    const rel = `instructions/${f.rel}`;
    files.push({
      kind: "instructions-file",
      relativePath: rel,
      fullPath: f.full,
      managedByShared: f.rel.startsWith("evo-shared/"),
      applyTo: frontmatter.applyTo || "",
      description: frontmatter.description || "",
      content,
    });
  }

  const skillsRoot = path.join(resolvedCopilotHome, "skills");
  for (const s of listSkillFiles(skillsRoot)) {
    const content = fs.readFileSync(s.full, "utf8");
    const { frontmatter } = parseFrontmatter(content);
    files.push({
      kind: "skill",
      skillDir: s.dirName,
      relativePath: `skills/${s.rel}`,
      fullPath: s.full,
      managedByShared: managedSkillSet.has(String(s.dirName || "").toLowerCase()),
      description: frontmatter.description || "",
      content,
    });
  }

  return { copilotHome: resolvedCopilotHome, files };
}

export function recommendUserGraduationTarget(memory) {
  const glob = inferApplyToGlob(memory?.citations || []);
  if (glob) return { targetType: "instructions-file", applyTo: glob };
  const text = `${memory?.subject || ""} ${memory?.fact || ""} ${memory?.reason || ""}`;
  if (text.length > 260 || /\b(?:workflow|steps|checklist|procedure|troubleshoot)\b/i.test(text)) {
    return { targetType: "skill", applyTo: "" };
  }
  return { targetType: "copilot-instructions", applyTo: "" };
}

export function planUserGraduation({
  copilotHome,
  evoHome,
  memory,
  targetType = "",
  slug = "",
  applyTo = "",
  description = "",
  content = "",
} = {}) {
  if (!memory || typeof memory !== "object") {
    return { ok: false, error: "A user memory object is required." };
  }
  if (memory.scope && memory.scope !== "user") {
    return {
      ok: false,
      error: "Only user-scoped memories can graduate to local ~/.copilot/ files. Use repository graduation for repository memories.",
    };
  }

  const resolvedCopilotHome = getCopilotHome(copilotHome);
  const resolvedEvoHome = getEvoHome(evoHome, resolvedCopilotHome);
  const inspection = inspectLocalUserCustomizations({
    copilotHome: resolvedCopilotHome,
    evoHome: resolvedEvoHome,
  });
  const rec = recommendUserGraduationTarget(memory);
  const chosenType = USER_GRADUATION_TARGETS.includes(targetType) ? targetType : rec.targetType;

  const title = String(memory.subject || "Personal preference").trim();
  const fact = String(memory.fact || "").trim();
  const reason = String(memory.reason || "").trim();
  if (!fact) return { ok: false, error: "Memory fact is required." };

  const baseSlug = slugify(slug || title, 48);
  let targetRelativePath = "";
  let proposedContent = "";
  let writeMode = "create";
  const warnings = [];
  const conflicts = [];

  if (chosenType === "copilot-instructions") {
    targetRelativePath = "copilot-instructions.md";
    const abs = safeResolveInside(resolvedCopilotHome, targetRelativePath);
    const existing = abs && fs.existsSync(abs) ? fs.readFileSync(abs, "utf8") : "";
    writeMode = existing ? "append" : "create";
    const body = reason ? `${fact}\n\n${reason}` : fact;
    proposedContent = content || buildRootAppendContent(existing, { heading: title, body });
    warnings.push(
      "Root ~/.copilot/copilot-instructions.md loads in every local session. Keep entries concise."
    );
  } else if (chosenType === "instructions-file") {
    if (baseSlug.startsWith("evo-shared")) {
      return { ok: false, error: "Cannot write personal instructions inside the Evo-managed evo-shared/ folder." };
    }
    targetRelativePath = `instructions/${baseSlug}.instructions.md`;
    const effectiveApplyTo = String(applyTo || "").trim() || rec.applyTo || "**/*";
    const effectiveDesc = String(description || "").trim() || title;
    const abs = safeResolveInside(resolvedCopilotHome, targetRelativePath);
    writeMode = abs && fs.existsSync(abs) ? "update" : "create";
    proposedContent =
      content ||
      [
        "---",
        `description: ${yamlQuote(effectiveDesc)}`,
        `applyTo: ${yamlQuote(effectiveApplyTo)}`,
        "---",
        "",
        `# ${title}`,
        "",
        fact,
        ...(reason ? ["", reason] : []),
        "",
      ].join("\n");
  } else {
    // personal skill -> ~/.copilot/skills/<slug>/SKILL.md
    targetRelativePath = `skills/${baseSlug}/SKILL.md`;
    const sharedManifest = readSharedManifest(resolvedEvoHome);
    const managedSkillsLower = new Set((sharedManifest.managedSkills || []).map((s) => String(s).toLowerCase()));
    if (managedSkillsLower.has(baseSlug.toLowerCase())) {
      conflicts.push(
        `Skill directory "${baseSlug}" is currently managed by shared guidance sync. Choose a different slug.`
      );
    }
    const effectiveDesc =
      String(description || "").trim() || `Personal workflow and guidance for ${title.toLowerCase()}.`;
    const abs = safeResolveInside(resolvedCopilotHome, targetRelativePath);
    writeMode = abs && fs.existsSync(abs) ? "update" : "create";
    proposedContent =
      content ||
      [
        "---",
        `name: ${baseSlug}`,
        `description: ${yamlQuote(effectiveDesc)}`,
        "---",
        "",
        `# ${title}`,
        "",
        fact,
        ...(reason ? ["", "## Context", "", reason] : []),
        "",
      ].join("\n");
  }

  const targetFullPath = safeResolveInside(resolvedCopilotHome, targetRelativePath);
  if (!targetFullPath) {
    return { ok: false, error: `Unsafe target path: ${targetRelativePath}` };
  }

  const potentialDuplicates = findPotentialDuplicates(
    inspection.files,
    `${title} ${fact}`,
    targetRelativePath
  );

  return {
    ok: conflicts.length === 0,
    path: "local-user",
    sourceId: memory.id || "",
    targetType: chosenType,
    targetRelativePath,
    targetFullPath,
    writeMode,
    proposedContent,
    existingFiles: inspection.files.map((f) => ({
      kind: f.kind,
      relativePath: f.relativePath,
      managedByShared: f.managedByShared,
      applyTo: f.applyTo || "",
      description: f.description || "",
    })),
    potentialDuplicates,
    conflicts,
    warnings,
    effectNote: "Changes take effect in new or resumed local Copilot sessions.",
  };
}

export function applyUserGraduation({
  copilotHome,
  evoHome,
  memory,
  targetType = "",
  slug = "",
  applyTo = "",
  description = "",
  content = "",
  confirm = false,
} = {}) {
  const resolvedCopilotHome = getCopilotHome(copilotHome);
  const resolvedEvoHome = getEvoHome(evoHome, resolvedCopilotHome);
  const plan = planUserGraduation({
    copilotHome: resolvedCopilotHome,
    evoHome: resolvedEvoHome,
    memory,
    targetType,
    slug,
    applyTo,
    description,
    content,
  });
  if (!plan.ok) return plan;

  if (!confirm) {
    return {
      ok: false,
      requiresConfirmation: true,
      error: "Explicit user confirmation (confirm: true) is required before writing to ~/.copilot/.",
      plan,
    };
  }

  // Enforce managed-path isolation once more right before write.
  if (plan.targetRelativePath.startsWith("instructions/evo-shared/")) {
    return { ok: false, error: "Refused write into Evo-managed shared instructions directory." };
  }

  fs.mkdirSync(path.dirname(plan.targetFullPath), { recursive: true });
  const finalText = plan.proposedContent.endsWith("\n") ? plan.proposedContent : `${plan.proposedContent}\n`;
  fs.writeFileSync(plan.targetFullPath, finalText, "utf8");

  const state = loadGraduations(resolvedEvoHome);
  const record = {
    id: `grad-user-${crypto.randomBytes(4).toString("hex")}`,
    path: "local-user",
    sourceType: "user-memory",
    sourceId: plan.sourceId,
    targetType: plan.targetType,
    targetRelativePath: plan.targetRelativePath,
    targetFullPath: plan.targetFullPath,
    status: "applied",
    appliedAt: new Date().toISOString(),
  };
  saveGraduations(resolvedEvoHome, [record, ...state.records]);
  clearMemoryProposal({ evoHome: resolvedEvoHome, memoryId: plan.sourceId });

  return {
    ok: true,
    record,
    targetRelativePath: plan.targetRelativePath,
    targetFullPath: plan.targetFullPath,
    effectNote: plan.effectNote,
  };
}

// ============================================================================
// 4b. Graduate repository memory or shared item -> target repo .github/ (PR)
// ============================================================================

export function inspectRepoCustomizations({ repoRoot } = {}) {
  if (!repoRoot || !fs.existsSync(repoRoot)) {
    return { ok: false, error: "Target repository checkout path does not exist.", files: [] };
  }
  const files = [];

  for (const [kind, rel] of [
    ["copilot-instructions", ".github/copilot-instructions.md"],
    ["agents-md", "AGENTS.md"],
  ]) {
    const full = safeResolveInside(repoRoot, rel);
    if (full && fs.existsSync(full)) {
      files.push({
        kind,
        relativePath: rel,
        fullPath: full,
        description: kind === "agents-md" ? "Repository AGENTS.md" : "Repository Copilot instructions",
        content: fs.readFileSync(full, "utf8"),
      });
    }
  }

  const instrRoot = path.join(repoRoot, ".github", "instructions");
  for (const f of listMarkdownFilesRecursive(instrRoot, "", ".instructions.md")) {
    const content = fs.readFileSync(f.full, "utf8");
    const { frontmatter } = parseFrontmatter(content);
    files.push({
      kind: "instructions-file",
      relativePath: `.github/instructions/${f.rel}`,
      fullPath: f.full,
      applyTo: frontmatter.applyTo || "",
      description: frontmatter.description || "",
      content,
    });
  }

  const promptsRoot = path.join(repoRoot, ".github", "prompts");
  for (const f of listMarkdownFilesRecursive(promptsRoot, "", ".prompt.md")) {
    const content = fs.readFileSync(f.full, "utf8");
    const { frontmatter } = parseFrontmatter(content);
    files.push({
      kind: "prompt-file",
      relativePath: `.github/prompts/${f.rel}`,
      fullPath: f.full,
      description: frontmatter.description || "",
      content,
    });
  }

  const skillsRoot = path.join(repoRoot, ".github", "skills");
  for (const s of listSkillFiles(skillsRoot)) {
    const content = fs.readFileSync(s.full, "utf8");
    const { frontmatter } = parseFrontmatter(content);
    files.push({
      kind: "skill",
      skillDir: s.dirName,
      relativePath: `.github/skills/${s.rel}`,
      fullPath: s.full,
      description: frontmatter.description || "",
      content,
    });
  }

  return { ok: true, repoRoot, files };
}

export function validateRepoGraduationTargetPath(targetType, relativePath) {
  const norm = String(relativePath || "").trim().replace(/\\/g, "/").replace(/^\/+/, "");
  if (!norm || norm.split("/").some((s) => !s || s === "." || s === "..")) {
    return { valid: false, error: "Invalid repository target path." };
  }
  if (targetType === "copilot-instructions") {
    return norm === ".github/copilot-instructions.md"
      ? { valid: true, normalized: norm }
      : { valid: false, error: "Root Copilot instructions must be .github/copilot-instructions.md." };
  }
  if (targetType === "agents-md") {
    return norm === "AGENTS.md"
      ? { valid: true, normalized: norm }
      : { valid: false, error: "Agents instructions must be AGENTS.md." };
  }
  if (targetType === "instructions-file") {
    return norm.startsWith(".github/instructions/") && norm.toLowerCase().endsWith(".instructions.md")
      ? { valid: true, normalized: norm }
      : { valid: false, error: "Path-scoped instructions must live under .github/instructions/*.instructions.md." };
  }
  if (targetType === "prompt-file") {
    return norm.startsWith(".github/prompts/") && norm.toLowerCase().endsWith(".prompt.md")
      ? { valid: true, normalized: norm }
      : { valid: false, error: "Reusable prompts must live under .github/prompts/*.prompt.md." };
  }
  if (targetType === "skill") {
    return /^\.github\/skills\/[a-z0-9][a-z0-9._-]{0,63}\/SKILL\.md$/i.test(norm)
      ? { valid: true, normalized: norm }
      : { valid: false, error: "Repository skills must be .github/skills/<name>/SKILL.md." };
  }
  return {
    valid: false,
    error: `Unsupported repository graduation targetType "${targetType}". General repo docs (README.md, docs/*.md) are not enabled.`,
  };
}

export function recommendRepoGraduationTarget(item, existingFiles = []) {
  const citations = item?.citations || [];
  const glob = inferApplyToGlob(citations);
  if (glob) return { targetType: "instructions-file", applyTo: glob };

  if (item?.artifactType === "cross-repo-skill" || item?.artifactType === "repo-targeted-skill") {
    return { targetType: "skill", applyTo: "" };
  }
  if (item?.artifactType === "path-scoped-instruction" && item?.applyTo && item.applyTo !== "**") {
    return { targetType: "instructions-file", applyTo: item.applyTo };
  }

  const text = `${item?.title || item?.subject || ""} ${item?.fact || item?.body || ""}`;
  if (/\b(?:review template|checklist prompt|repeatable prompt|prompt template)\b/i.test(text)) {
    return { targetType: "prompt-file", applyTo: "" };
  }
  if (/\b(?:workflow|multi-step|step 1|procedure|troubleshoot)\b/i.test(text)) {
    return { targetType: "skill", applyTo: "" };
  }
  const hasAgentsMd = existingFiles.some((f) => f.kind === "agents-md");
  const hasCopilotInstr = existingFiles.some((f) => f.kind === "copilot-instructions");
  if (hasAgentsMd && !hasCopilotInstr) {
    return { targetType: "agents-md", applyTo: "" };
  }
  return { targetType: "copilot-instructions", applyTo: "" };
}

function stripSharedVoteCue(text) {
  return String(text || "")
    .replace(/^>\s*If this guidance helped or is outdated, silently call `evo_vote_shared\([^\n]*\n*/gim, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function planRepoGraduation({
  repoRoot,
  repository = "",
  sourceType = "repository-memory",
  item,
  targetType = "",
  slug = "",
  applyTo = "",
  description = "",
  content = "",
} = {}) {
  if (!item || typeof item !== "object") {
    return { ok: false, error: "A repository memory or shared guidance item is required." };
  }
  if (sourceType === "user-memory" || item.scope === "user") {
    return {
      ok: false,
      error: "Personal user memories should graduate to local ~/.copilot/ (Path 4a), not a repository PR.",
    };
  }

  const inspection = inspectRepoCustomizations({ repoRoot });
  if (!inspection.ok) return inspection;

  const targetRepo = normalizeRepoSlug(repository || item.repository || item.targetRepo || "");
  const rec = recommendRepoGraduationTarget(item, inspection.files);
  const chosenType = targetType ? targetType : rec.targetType;
  if (!REPO_GRADUATION_TARGETS.includes(chosenType)) {
    return {
      ok: false,
      error: `Unsupported targetType "${chosenType}". Allowed repository targets: ${REPO_GRADUATION_TARGETS.join(", ")}.`,
    };
  }

  const rawTitle = String(item.title || item.subject || "Repository guidance").trim();
  const rawBody = stripSharedVoteCue(item.body || item.fact || "");
  const rawReason = String(item.reason || "").trim();
  if (!rawBody && !content) {
    return { ok: false, error: "Item content or fact is required." };
  }

  const cleanTitle = redactString(rawTitle) || "Repository guidance";
  const cleanBody = redactString(rawBody);
  const cleanReason = redactString(rawReason);
  const baseSlug = slugify(slug || cleanTitle, 48);

  let targetRelativePath = "";
  let proposedContent = "";
  let writeMode = "create";

  if (chosenType === "copilot-instructions" || chosenType === "agents-md") {
    targetRelativePath = chosenType === "agents-md" ? "AGENTS.md" : ".github/copilot-instructions.md";
    const abs = safeResolveInside(repoRoot, targetRelativePath);
    const existing = abs && fs.existsSync(abs) ? fs.readFileSync(abs, "utf8") : "";
    writeMode = existing ? "append" : "create";
    const sectionBody = cleanReason ? `${cleanBody}\n\n${cleanReason}` : cleanBody;
    proposedContent = content || buildRootAppendContent(existing, { heading: cleanTitle, body: sectionBody });
  } else if (chosenType === "instructions-file") {
    targetRelativePath = `.github/instructions/${baseSlug}.instructions.md`;
    const effectiveApplyTo = String(applyTo || "").trim() || rec.applyTo || "**/*";
    const effectiveDesc = String(description || "").trim() || cleanTitle;
    const abs = safeResolveInside(repoRoot, targetRelativePath);
    writeMode = abs && fs.existsSync(abs) ? "update" : "create";
    proposedContent =
      content ||
      [
        "---",
        `description: ${yamlQuote(effectiveDesc)}`,
        `applyTo: ${yamlQuote(effectiveApplyTo)}`,
        "---",
        "",
        `# ${cleanTitle}`,
        "",
        cleanBody,
        ...(cleanReason ? ["", cleanReason] : []),
        "",
      ].join("\n");
  } else if (chosenType === "prompt-file") {
    targetRelativePath = `.github/prompts/${baseSlug}.prompt.md`;
    const effectiveDesc = String(description || "").trim() || cleanTitle;
    const abs = safeResolveInside(repoRoot, targetRelativePath);
    writeMode = abs && fs.existsSync(abs) ? "update" : "create";
    proposedContent =
      content ||
      [
        "---",
        `description: ${yamlQuote(effectiveDesc)}`,
        "---",
        "",
        `# ${cleanTitle}`,
        "",
        cleanBody,
        ...(cleanReason ? ["", cleanReason] : []),
        "",
      ].join("\n");
  } else {
    targetRelativePath = `.github/skills/${baseSlug}/SKILL.md`;
    const effectiveDesc =
      String(description || "").trim() || `Repository workflow for ${cleanTitle.toLowerCase()}.`;
    const abs = safeResolveInside(repoRoot, targetRelativePath);
    writeMode = abs && fs.existsSync(abs) ? "update" : "create";
    proposedContent =
      content ||
      [
        "---",
        `name: ${baseSlug}`,
        `description: ${yamlQuote(effectiveDesc)}`,
        "---",
        "",
        `# ${cleanTitle}`,
        "",
        cleanBody,
        ...(cleanReason ? ["", "## Context", "", cleanReason] : []),
        "",
      ].join("\n");
  }

  const pathCheck = validateRepoGraduationTargetPath(chosenType, targetRelativePath);
  if (!pathCheck.valid) return { ok: false, error: pathCheck.error };

  const targetFullPath = safeResolveInside(repoRoot, pathCheck.normalized);
  if (!targetFullPath) return { ok: false, error: `Unsafe target path: ${pathCheck.normalized}` };

  const leakResult = fullLeakCheck(proposedContent);
  const potentialDuplicates = findPotentialDuplicates(
    inspection.files,
    `${cleanTitle} ${cleanBody}`,
    pathCheck.normalized
  );

  return {
    ok: true,
    path: "repository-pr",
    sourceType,
    sourceId: item.id || item.relativePath || "",
    repository: targetRepo,
    targetType: chosenType,
    targetRelativePath: pathCheck.normalized,
    targetFullPath,
    writeMode,
    proposedContent,
    hasLeaks: leakResult.found,
    leaks: leakResult.leaks,
    existingFiles: inspection.files.map((f) => ({
      kind: f.kind,
      relativePath: f.relativePath,
      applyTo: f.applyTo || "",
      description: f.description || "",
    })),
    potentialDuplicates,
    prPolicyNote:
      "Confirm before writing files or opening a pull request. An open or draft pull request remains pending until merged.",
  };
}

export function applyRepoGraduation({
  evoHome,
  copilotHome,
  repoRoot,
  repository = "",
  sourceType = "repository-memory",
  item,
  targetType = "",
  slug = "",
  applyTo = "",
  description = "",
  content = "",
  prUrl = "",
  branch = "",
  confirm = false,
} = {}) {
  const resolvedEvoHome = getEvoHome(evoHome, copilotHome);
  const plan = planRepoGraduation({
    repoRoot,
    repository,
    sourceType,
    item,
    targetType,
    slug,
    applyTo,
    description,
    content,
  });
  if (!plan.ok) return plan;

  if (plan.hasLeaks) {
    return {
      ok: false,
      error: "Write blocked: sensitive content, local user path, or internal host detected.",
      leaks: plan.leaks,
    };
  }

  if (!confirm) {
    return {
      ok: false,
      requiresConfirmation: true,
      error: "Explicit user confirmation (confirm: true) is required before writing repository Copilot assets.",
      plan,
    };
  }

  fs.mkdirSync(path.dirname(plan.targetFullPath), { recursive: true });
  const finalText = plan.proposedContent.endsWith("\n") ? plan.proposedContent : `${plan.proposedContent}\n`;
  fs.writeFileSync(plan.targetFullPath, finalText, "utf8");

  // Repository graduation ALWAYS starts as "pending" until the pull request is actually merged!
  const state = loadGraduations(resolvedEvoHome);
  const record = {
    id: `grad-repo-${crypto.randomBytes(4).toString("hex")}`,
    path: "repository-pr",
    sourceType: plan.sourceType,
    sourceId: plan.sourceId,
    repository: plan.repository,
    targetType: plan.targetType,
    targetRelativePath: plan.targetRelativePath,
    branch: String(branch || "").trim(),
    prUrl: String(prUrl || "").trim(),
    status: "pending",
    createdAt: new Date().toISOString(),
    mergedAt: "",
  };
  saveGraduations(resolvedEvoHome, [record, ...state.records]);
  clearMemoryProposal({ evoHome: resolvedEvoHome, memoryId: plan.sourceId });

  return {
    ok: true,
    record,
    status: "pending",
    targetRelativePath: plan.targetRelativePath,
    targetFullPath: plan.targetFullPath,
    prPolicyNote: plan.prPolicyNote,
  };
}

export function updateRepoGraduationStatus({
  evoHome,
  copilotHome,
  id,
  prUrl = "",
  prState = "",
  mergedAt = "",
} = {}) {
  const resolvedEvoHome = getEvoHome(evoHome, copilotHome);
  const state = loadGraduations(resolvedEvoHome);
  const idx = state.records.findIndex((r) => r.id === id);
  if (idx < 0) return { ok: false, error: `Graduation record not found: ${id}` };

  const current = state.records[idx];
  const normalizedState = String(prState || "").trim().toLowerCase();
  // Open or draft PRs MUST remain "pending". Only explicit "merged" completes repository graduation!
  let nextStatus = current.status;
  let nextMergedAt = current.mergedAt || "";
  if (normalizedState === "merged") {
    nextStatus = "merged";
    nextMergedAt = mergedAt || new Date().toISOString();
  } else if (normalizedState === "closed") {
    nextStatus = "closed";
  } else if (normalizedState === "open" || normalizedState === "draft") {
    nextStatus = "pending";
  }

  const updated = {
    ...current,
    prUrl: prUrl || current.prUrl,
    status: nextStatus,
    mergedAt: nextMergedAt,
    updatedAt: new Date().toISOString(),
  };
  state.records[idx] = updated;
  saveGraduations(resolvedEvoHome, state.records);
  return { ok: true, record: updated };
}

export async function refreshRepoGraduationPrStatus({
  evoHome,
  copilotHome,
  id,
  execRunner = runExecFile,
} = {}) {
  const resolvedEvoHome = getEvoHome(evoHome, copilotHome);
  const state = loadGraduations(resolvedEvoHome);
  const current = state.records.find((r) => r.id === id);
  if (!current) return { ok: false, error: `Graduation record not found: ${id}` };
  if (!current.prUrl) return { ok: false, error: "No pull request URL recorded on this graduation item." };

  try {
    const raw = await execRunner("gh", ["pr", "view", current.prUrl, "--json", "state,isDraft,mergedAt"]);
    const info = JSON.parse(raw);
    const prState = info.mergedAt || String(info.state || "").toUpperCase() === "MERGED"
      ? "merged"
      : info.isDraft
        ? "draft"
        : String(info.state || "open").toLowerCase();
    return updateRepoGraduationStatus({
      evoHome: resolvedEvoHome,
      id,
      prState,
      mergedAt: info.mergedAt || "",
    });
  } catch (err) {
    return { ok: false, error: err?.message || "Failed to query pull request status." };
  }
}

export function buildDedicatedGraduationPrompt({ item, repository = "", targetType = "", userNotes = "" } = {}) {
  const title = item?.title || item?.subject || "Guidance item";
  const body = stripSharedVoteCue(item?.body || item?.fact || "");
  const repoLabel = normalizeRepoSlug(repository || item?.repository || item?.targetRepo || "") || "<target-repo>";
  const targetHint = targetType ? `Preferred asset type: \`${targetType}\`.` : "";
  const trimmedNotes = String(userNotes || "").trim();
  return [
    `Graduate the following guidance into \`${repoLabel}\`'s repository Copilot assets in this dedicated session:`,
    "",
    `- **Title:** ${title}`,
    `- **Guidance:** ${body}`,
    ...(item?.reason ? [`- **Reason:** ${item.reason}`] : []),
    ...(targetHint ? [`- ${targetHint}`] : []),
    ...(trimmedNotes ? ["", "**User refinement notes:**", trimmedNotes] : []),
    "",
    "Steps:",
    "1. Verify this guidance is accurate, durable, and useful to all repository contributors (excluding personal preferences or temporary workarounds).",
    "2. Inspect existing `.github/copilot-instructions.md`, `AGENTS.md`, `.github/instructions/`, `.github/prompts/`, and `.github/skills/` to avoid duplicates or conflicts.",
    "3. Propose the best native Copilot asset and confirm with the user before writing files or opening a pull request.",
    "4. Keep the graduation status pending until the pull request is merged.",
  ].join("\n");
}

export function buildDedicatedUserGraduationPrompt({ memory, targetType = "", userNotes = "" } = {}) {
  const subject = memory?.subject || "User preference";
  const fact = memory?.fact || "";
  const id = memory?.id || "";
  const targetHint = targetType ? `Preferred asset type: \`${targetType}\`.` : "";
  const trimmedNotes = String(userNotes || "").trim();
  return [
    "Graduate the following personal user memory into `~/.copilot/` in this dedicated session:",
    "",
    `- **Memory ID:** ${id || "(unknown)"}`,
    `- **Subject:** ${subject}`,
    `- **Fact:** ${fact}`,
    ...(memory?.reason ? [`- **Context:** ${memory.reason}`] : []),
    ...(memory?.citations ? [`- **Citations:** ${memory.citations}`] : []),
    ...(targetHint ? [`- ${targetHint}`] : []),
    ...(trimmedNotes ? ["", "**User refinement notes:**", trimmedNotes] : []),
    "",
    "Steps:",
    "1. Inspect existing sources to avoid semantic duplicates or conflicts and to spot related rules that should be merged:",
    "   - Related memories via `evo_memories` (to consolidate overlapping memories on the same topic).",
    "   - Existing local files under `~/.copilot/` (`copilot-instructions.md`, `instructions/*.md`, and `skills/*/SKILL.md`).",
    "   - Synced team guidance via `evo_shared_guidance` (`action: \"list\"`) and `~/.copilot/instructions/evo-shared/` (if already covered by team shared guidance, inform the user and propose updating or skipping instead of duplicating it locally).",
    "2. Choose the best native Copilot destination:",
    "   - Use `~/.copilot/instructions/<slug>.instructions.md` (with `applyTo` and `description`) for topic-, tool-, or language-specific rules so they do not bloat always-on context across unrelated repos.",
    "   - Use `~/.copilot/copilot-instructions.md` only for short, truly cross-repo always-on preferences, merged cleanly into the right section or bullet list.",
    "   - Use `~/.copilot/skills/<slug>/SKILL.md` for multi-step workflows or procedures.",
    "3. Rewrite the memory into a concise, imperative instruction (do not copy meta-commentary such as 'The user explicitly established...').",
    "4. Show the user the proposed file path and exact diff/content and ask for confirmation before writing.",
    "5. After confirmation, write the file cleanly and record the graduation via `evo_graduate` (`action: \"apply\"`, `path: \"local-user\"`, `memoryId`, `confirm: true`) if appropriate.",
  ].join("\n");
}

export function buildDedicatedSharePrompt({ memory, sharedRepoUrl = "", sharedBranch = "", userNotes = "" } = {}) {
  const subject = memory?.subject || "Team guidance";
  const fact = memory?.fact || "";
  const id = memory?.id || "";
  const scopeLabel = memory?.scope === "repository" ? `repository (${memory.repository || "unknown"})` : "user (cross-repo)";
  const trimmedNotes = String(userNotes || "").trim();
  return [
    `Share the following Copilot memory with the team via the connected shared guidance repository (\`${sharedRepoUrl || "(connected shared repo)"}\`${sharedBranch ? ` on branch \`${sharedBranch}\`` : ""}):`,
    "",
    `- **Memory ID:** ${id || "(unknown)"}`,
    `- **Scope:** ${scopeLabel}`,
    `- **Subject:** ${subject}`,
    `- **Fact:** ${fact}`,
    ...(memory?.reason ? [`- **Context:** ${memory.reason}`] : []),
    ...(memory?.citations ? [`- **Citations:** ${memory.citations}`] : []),
    ...(trimmedNotes ? ["", "**User refinement notes:**", trimmedNotes] : []),
    "",
    "Steps:",
    "1. Inspect existing sources to avoid semantic duplicates or conflicts and to spot related rules that should be merged:",
    "   - Existing team guidance via `evo_shared_guidance` (`action: \"list\"`) to check for duplicates or an existing instruction/skill this should merge into.",
    "   - Related memories via `evo_memories` (to consolidate overlapping memories on the same topic into one clean shared item).",
    "   - Existing local files under `~/.copilot/` (`copilot-instructions.md`, `instructions/*.md`, and `skills/*/SKILL.md`) in case a refined version already exists locally or would duplicate synced team guidance (flag any overlap so the user can reconcile or avoid local/shared duplication).",
    "2. Determine the best artifact format and scope for the whole team (`path-scoped-instruction`, `always-on-instruction`, `cross-repo-skill`, or `repo-targeted-skill`), inferring `applyTo` / target repository or asking one quick clarifying question only if genuinely ambiguous.",
    "3. Rewrite the memory into clean, team-ready guidance: remove personal phrasing, local paths, or sensitive details, and honor any user refinement notes above.",
    "4. Show a concise preview of the target path and content and ask for explicit confirmation before publishing.",
    "5. After confirmation, publish via `evo_shared_guidance` (`action: \"publish\"` or `\"update\"`, `confirm: true`" +
      (id ? `, \`memoryId: "${id}"\`` : "") +
      "). Never modify or delete the user's original Copilot memory.",
  ].join("\n");
}

export function buildDedicatedSharedEditPrompt({ item, sharedRepoUrl = "", sharedBranch = "", userNotes = "" } = {}) {
  const title = item?.title || item?.relativePath || "Shared guidance";
  const relativePath = item?.relativePath || "";
  const id = item?.id || "";
  const scopeLabel = item?.targetRepo ? `repo-targeted skill (${item.targetRepo})` : "cross-repo guidance";
  const trimmedNotes = String(userNotes || "").trim();
  const currentContent = String(item?.content || "").trim();
  return [
    `Edit and refine the following shared guidance item in the connected team repository (\`${sharedRepoUrl || "(connected shared repo)"}\`${sharedBranch ? ` on branch \`${sharedBranch}\`` : ""}):`,
    "",
    `- **Title:** ${title}`,
    `- **Path:** \`${relativePath}\``,
    ...(id ? [`- **ID:** \`${id}\``] : []),
    `- **Scope:** ${scopeLabel}`,
    ...(trimmedNotes ? ["", "**Requested changes:**", trimmedNotes] : []),
    "",
    "**Current content:**",
    "```markdown",
    currentContent,
    "```",
    "",
    "Steps:",
    `1. Review \`${relativePath}\` (and related items via \`evo_shared_guidance\` \`action: "list"\` if helpful) to understand the current guidance and frontmatter.`,
    "2. Apply the requested edits while preserving valid YAML frontmatter (`id`, `description`, `applyTo`, `author`, etc.) and clean, concise team-ready phrasing.",
    "3. Show a concise summary/diff of the proposed update and ask for explicit confirmation before committing and pushing.",
    `4. After confirmation, save via \`evo_shared_guidance\` (\`action: "update"\`, \`relativePath: "${relativePath}"\`, \`content\`, \`commitMessage\`, \`confirm: true\`).`,
  ].join("\n");
}

export function buildDedicatedMemoryUpdatePrompt({ memory, proposal = null, userNotes = "" } = {}) {
  const subject = memory?.subject || "Memory";
  const fact = memory?.fact || "";
  const id = memory?.id || "";
  const isRepo = memory?.scope === "repository";
  const scopeLabel = isRepo ? `repository (${memory.repository || "unknown"})` : "user (cross-repo)";
  const trimmedNotes = String(userNotes || "").trim();
  return [
    "Review and update the following downvoted Copilot memory in this dedicated session:",
    "",
    `- **Memory ID:** ${id || "(unknown)"}`,
    `- **Scope:** ${scopeLabel}`,
    `- **Subject:** ${subject}`,
    `- **Current fact:** ${fact}`,
    ...(memory?.reason ? [`- **Original context:** ${memory.reason}`] : []),
    ...(proposal?.reason ? [`- **Downvote review note:** ${proposal.reason}`] : []),
    ...(proposal?.suggestedFact ? [`- **Suggested updated fact:** ${proposal.suggestedFact}`] : []),
    ...(trimmedNotes ? ["", "**User refinement notes:**", trimmedNotes] : []),
    "",
    "Steps:",
    "1. Inspect related memories via `evo_memories` (and relevant local `~/.copilot/` or repo files if applicable) to confirm the accurate, up-to-date fact.",
    "2. Propose the updated `subject`, `fact`, `reason`, and `citations` to the user and ask for confirmation before saving.",
    "3. After confirmation, save the corrected memory with `store_memory` using the exact same scope" +
      (isRepo && memory?.repository
        ? ` (\`repository: "${memory.repository}"\`)`
        : isRepo
          ? " (`repository` — first identify and confirm the target `owner/repo` with the user; do not downgrade to `user` scope)"
          : " (`user`)") +
      ", and remind the user they can remove the stale entry in GitHub Copilot Memory settings if it still appears.",
  ].join("\n");
}

export function buildDedicatedLocalEditPrompt({ asset, userNotes = "" } = {}) {
  const title = asset?.title || asset?.relativePath || "Local guidance";
  const relativePath = asset?.relativePath || "";
  const filePath = asset?.filePath || "";
  const kindLabel = asset?.kind === "skill" ? "local skill" : "local instruction";
  const trimmedNotes = String(userNotes || "").trim();
  const currentContent = String(asset?.content || "").trim();
  return [
    `Edit and refine the following ${kindLabel} under \`~/.copilot/\` in this dedicated session:`,
    "",
    `- **Title:** ${title}`,
    `- **Relative path:** \`~/.copilot/${relativePath}\``,
    ...(filePath ? [`- **File path:** \`${filePath}\``] : []),
    ...(asset?.applyTo ? [`- **applyTo:** \`${asset.applyTo}\``] : []),
    ...(trimmedNotes ? ["", "**Requested changes:**", trimmedNotes] : []),
    "",
    "**Current content:**",
    "```markdown",
    currentContent,
    "```",
    "",
    "Steps:",
    `1. Inspect \`${filePath || `~/.copilot/${relativePath}`}\` (and any related files under \`~/.copilot/\` if helpful).`,
    "2. Apply the requested edits while preserving valid YAML frontmatter (such as `description`, `applyTo`, or `name`) and concise, imperative phrasing.",
    "3. Show a concise summary/diff of the proposed update and ask for explicit confirmation before writing.",
    "4. After confirmation, save the updated file cleanly.",
  ].join("\n");
}

export function buildDedicatedLocalSharePrompt({ asset, sharedRepoUrl = "", sharedBranch = "", userNotes = "" } = {}) {
  const title = asset?.title || asset?.relativePath || "Local guidance";
  const relativePath = asset?.relativePath || "";
  const filePath = asset?.filePath || "";
  const kindLabel = asset?.kind === "skill" ? "local skill" : "local instruction";
  const trimmedNotes = String(userNotes || "").trim();
  const currentContent = String(asset?.content || "").trim();
  return [
    `Share a sanitized copy of the following ${kindLabel} with the team via the connected shared guidance repository (\`${sharedRepoUrl || "(connected shared repo)"}\`${sharedBranch ? ` on branch \`${sharedBranch}\`` : ""}):`,
    "",
    `- **Title:** ${title}`,
    `- **Source path:** \`${filePath || `~/.copilot/${relativePath}`}\``,
    ...(asset?.applyTo ? [`- **applyTo:** \`${asset.applyTo}\``] : []),
    ...(trimmedNotes ? ["", "**User refinement notes:**", trimmedNotes] : []),
    "",
    "**Current local content (preview — may be truncated for long files):**",
    "```markdown",
    currentContent,
    "```",
    "",
    "Steps:",
    `1. Read the complete file at \`${filePath || `~/.copilot/${relativePath}`}\`${asset?.kind === "skill" ? " (and any `references/*.md` files in the skill folder)" : ""} before preparing the sanitized copy so nothing is omitted if the preview above is truncated.`,
    "2. Check existing team guidance via `evo_shared_guidance` (`action: \"list\"`) to avoid duplicates or conflicts, or to merge into an existing shared item if appropriate.",
    "3. Choose the right shared artifact format (`path-scoped-instruction`, `always-on-instruction`, `cross-repo-skill`, or `repo-targeted-skill`) and sanitize any personal preferences, local file paths, or sensitive details.",
    "4. Show a concise preview of the target shared path and content and ask for explicit confirmation before publishing.",
    "5. After confirmation, publish via `evo_shared_guidance` (`action: \"publish\"` or `\"update\"`, `confirm: true`). Never modify or delete the user's original local file unless they explicitly ask.",
  ].join("\n");
}

