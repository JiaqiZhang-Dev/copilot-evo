import fs from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { getEvoHome, parseFrontmatter, readJsonSafe, safeResolveInside, writeJson } from "./common.mjs";

const MAX_CONTENT_PREVIEW = 16_000;
const MAX_REFERENCE_PREVIEW = 8_000;
const MAX_ACTIVITY_EVENTS = 100;

function activityLogPath(evoHome, copilotHome) {
  return join(getEvoHome(evoHome, copilotHome), "activity-log.json");
}

export function readActivityEvents({ evoHome, copilotHome } = {}) {
  const data = readJsonSafe(activityLogPath(evoHome, copilotHome), null);
  return Array.isArray(data?.events) ? data.events : [];
}

export function recordActivityEvent({ evoHome, copilotHome, event } = {}) {
  if (!event || typeof event !== "object") return null;
  const timestamp = event.timestamp || new Date().toISOString();
  const entry = {
    id: event.id || `${event.kind || "event"}:${timestamp}:${Math.random().toString(36).slice(2, 8)}`,
    kind: String(event.kind || "event"),
    label: String(event.label || event.kind || "Event"),
    title: String(event.title || ""),
    summary: String(event.summary || ""),
    meta: String(event.meta || ""),
    timestamp,
  };
  const filePath = activityLogPath(evoHome, copilotHome);
  const existing = readActivityEvents({ evoHome, copilotHome });
  const next = [entry, ...existing].slice(0, MAX_ACTIVITY_EVENTS);
  try {
    writeJson(filePath, { version: 1, events: next });
  } catch {
    // Non-fatal: activity log is best-effort telemetry for the Events timeline.
  }
  return entry;
}

function extractPreviewDescription(body) {
  const lines = String(body || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#") && !line.startsWith("<!--") && !line.startsWith("```"));
  const first = lines[0] || "";
  return first.length > 180 ? `${first.slice(0, 177)}…` : first;
}

function extractHeadingTitle(body) {
  const match = String(body || "").match(/^#\s+(.+)$/m);
  return match ? match[1].trim() : "";
}

function readSkillReferences(skillDir) {
  const refDir = join(skillDir, "references");
  const references = [];
  try {
    for (const name of fs.readdirSync(refDir).sort()) {
      if (name.startsWith(".") || !name.endsWith(".md")) continue;
      const abs = join(refDir, name);
      try {
        const stat = fs.statSync(abs);
        if (!stat.isFile()) continue;
        const raw = fs.readFileSync(abs, "utf8");
        references.push({
          relativePath: `references/${name}`,
          content: raw.length > MAX_REFERENCE_PREVIEW ? `${raw.slice(0, MAX_REFERENCE_PREVIEW)}\n\n…(truncated)` : raw,
        });
      } catch {
        // Skip unreadable reference files.
      }
    }
  } catch {
    // references/ directory is optional.
  }
  return references;
}

function buildManagedSkillSet({ managedSkills, sharedItems = [] } = {}) {
  const set = new Set();
  // Authoritative source: manifest.managedSkills tracks the exact ~/.copilot/skills/<dir>/ folders owned by Shared sync.
  if (Array.isArray(managedSkills)) {
    for (const dir of managedSkills) {
      const clean = String(dir || "").trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
      if (clean) set.add(clean.toLowerCase());
    }
    return set;
  }
  // Fallback when callers pass only sharedItems: include only synced, non-conflicted skills.
  for (const item of Array.isArray(sharedItems) ? sharedItems : []) {
    if (item?.conflict || item?.synced === false) continue;
    const rel = String(item?.relativePath || "").replace(/\\/g, "/");
    const m = rel.match(/^skills\/([^/]+)\/SKILL\.md$/i);
    if (m) set.add(m[1].toLowerCase());
  }
  return set;
}

function isManagedLocalSkill(relativePath, managedSkillSet) {
  const m = String(relativePath || "").replace(/\\/g, "/").match(/^skills\/([^/]+)\/SKILL\.md$/i);
  return Boolean(m && managedSkillSet.has(m[1].toLowerCase()));
}

function readLocalAssetFile({ filePath, scope, kind, artifactType, relativePath, managedSkillSet }) {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return null;
    const raw = fs.readFileSync(filePath, "utf8");
    const { frontmatter, body } = parseFrontmatter(raw);
    const title =
      String(frontmatter.name || "").trim() ||
      extractHeadingTitle(body) ||
      basename(relativePath).replace(/\.(instructions\.md|md)$/i, "");
    const description = String(frontmatter.description || "").trim() || extractPreviewDescription(body);
    const applyTo = String(frontmatter.applyTo || "").trim();
    const content = raw.length > MAX_CONTENT_PREVIEW ? `${raw.slice(0, MAX_CONTENT_PREVIEW)}\n\n…(truncated)` : raw;
    const bodyPreview =
      body.length > MAX_CONTENT_PREVIEW ? `${body.slice(0, MAX_CONTENT_PREVIEW)}\n\n…(truncated)` : body;
    const references = kind === "skill" ? readSkillReferences(dirname(filePath)) : [];

    return {
      id: `${scope}:${relativePath}`,
      title,
      description,
      scope,
      kind,
      artifactType,
      relativePath,
      filePath,
      applyTo,
      updatedAt: stat.mtime.toISOString(),
      sizeBytes: stat.size,
      managedByShared: scope === "user" && isManagedLocalSkill(relativePath, managedSkillSet),
      body: bodyPreview,
      content,
      ...(references.length ? { references } : {}),
    };
  } catch {
    return null;
  }
}

export function listLocalAssets({ copilotHome, workingDirectory = "", sharedItems = [], managedSkills } = {}) {
  const items = [];
  const seenPaths = new Set();
  const managedSkillSet = buildManagedSkillSet({ managedSkills, sharedItems });

  const pushFile = (spec) => {
    const abs = resolve(spec.filePath);
    if (seenPaths.has(abs)) return;
    const entry = readLocalAssetFile({ ...spec, filePath: abs, managedSkillSet });
    if (entry) {
      seenPaths.add(abs);
      items.push(entry);
    }
  };

  if (copilotHome) {
    pushFile({
      filePath: join(copilotHome, "copilot-instructions.md"),
      scope: "user",
      kind: "instruction",
      artifactType: "always-on-instruction",
      relativePath: "copilot-instructions.md",
    });

    const userInstDir = join(copilotHome, "instructions");
    try {
      for (const name of fs.readdirSync(userInstDir)) {
        if (!name.endsWith(".md")) continue;
        pushFile({
          filePath: join(userInstDir, name),
          scope: "user",
          kind: "instruction",
          artifactType: "path-scoped-instruction",
          relativePath: `instructions/${name}`,
        });
      }
    } catch {
      // Directory may not exist yet.
    }

    const userSkillsDir = join(copilotHome, "skills");
    try {
      for (const entry of fs.readdirSync(userSkillsDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        pushFile({
          filePath: join(userSkillsDir, entry.name, "SKILL.md"),
          scope: "user",
          kind: "skill",
          artifactType: "skill",
          relativePath: `skills/${entry.name}/SKILL.md`,
        });
      }
    } catch {
      // Directory may not exist yet.
    }
  }

  if (workingDirectory) {
    pushFile({
      filePath: join(workingDirectory, "AGENTS.md"),
      scope: "repo",
      kind: "instruction",
      artifactType: "always-on-instruction",
      relativePath: "AGENTS.md",
    });

    const ghDir = join(workingDirectory, ".github");
    pushFile({
      filePath: join(ghDir, "copilot-instructions.md"),
      scope: "repo",
      kind: "instruction",
      artifactType: "always-on-instruction",
      relativePath: ".github/copilot-instructions.md",
    });

    const repoInstDir = join(ghDir, "instructions");
    try {
      for (const name of fs.readdirSync(repoInstDir)) {
        if (!name.endsWith(".md")) continue;
        pushFile({
          filePath: join(repoInstDir, name),
          scope: "repo",
          kind: "instruction",
          artifactType: "path-scoped-instruction",
          relativePath: `.github/instructions/${name}`,
        });
      }
    } catch {
      // Directory may not exist.
    }

    const repoSkillsDir = join(ghDir, "skills");
    try {
      for (const entry of fs.readdirSync(repoSkillsDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        pushFile({
          filePath: join(repoSkillsDir, entry.name, "SKILL.md"),
          scope: "repo",
          kind: "skill",
          artifactType: "skill",
          relativePath: `.github/skills/${entry.name}/SKILL.md`,
        });
      }
    } catch {
      // Directory may not exist.
    }
  }

  items.sort((a, b) => {
    if (a.scope !== b.scope) return a.scope === "repo" ? -1 : 1;
    if (a.kind !== b.kind) return a.kind === "instruction" ? -1 : 1;
    return String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""));
  });

  return items;
}

export function findLocalUserAsset({ copilotHome, relativePath = "", sharedItems = [], managedSkills } = {}) {
  const normalized = String(relativePath || "").trim().replace(/\\/g, "/").replace(/^\/+/, "");
  if (!normalized || !copilotHome) return null;
  const items = listLocalAssets({ copilotHome, workingDirectory: "", sharedItems, managedSkills });
  return (
    items.find(
      (item) => item.scope === "user" && !item.managedByShared && (item.relativePath === normalized || item.id === normalized)
    ) || null
  );
}

export function readFullLocalUserAsset({ copilotHome, relativePath = "", sharedItems = [], managedSkills } = {}) {
  const asset = findLocalUserAsset({ copilotHome, relativePath, sharedItems, managedSkills });
  if (!asset) return null;
  let rawContent = asset.content || "";
  try {
    rawContent = fs.readFileSync(asset.filePath, "utf8");
  } catch {
    // Fall back to preview content if re-read fails.
  }
  const references = [];
  if (asset.kind === "skill") {
    const refDir = join(dirname(asset.filePath), "references");
    try {
      for (const name of fs.readdirSync(refDir).sort()) {
        if (name.startsWith(".") || !name.endsWith(".md")) continue;
        const abs = join(refDir, name);
        try {
          const stat = fs.statSync(abs);
          if (!stat.isFile()) continue;
          references.push({
            name,
            relativePath: `references/${name}`,
            content: fs.readFileSync(abs, "utf8"),
          });
        } catch {
          // Skip unreadable reference files.
        }
      }
    } catch {
      // references/ directory is optional.
    }
  }
  return { ...asset, rawContent, references };
}

function verifySafeDeleteTarget(copilotHome, segments) {
  let realHome;
  try {
    realHome = fs.realpathSync(copilotHome);
  } catch {
    return { ok: false, error: "Copilot home directory is unavailable." };
  }

  // Reject symlinked roots or targets so deletion can never escape Copilot home.
  let current = copilotHome;
  for (const seg of segments) {
    current = join(current, seg);
    let stat;
    try {
      stat = fs.lstatSync(current);
    } catch {
      return { ok: false, notFound: true, error: "Local asset not found." };
    }
    if (stat.isSymbolicLink()) {
      return {
        ok: false,
        error: `Refused to delete through symbolic link "${segments.join("/")}".`,
      };
    }
  }

  let realTarget;
  try {
    realTarget = fs.realpathSync(current);
  } catch {
    return { ok: false, notFound: true, error: "Local asset not found." };
  }

  const rel = relative(realHome, realTarget);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) {
    return { ok: false, error: "Refused to delete path outside Copilot home." };
  }
  return { ok: true, targetPath: realTarget };
}

export function deleteLocalAsset({ evoHome, copilotHome, relativePath = "", sharedItems = [], managedSkills } = {}) {
  if (!copilotHome) return { ok: false, error: "Copilot home directory is unavailable." };
  const normalized = String(relativePath || "").trim().replace(/\\/g, "/").replace(/^\/+/, "");
  if (!normalized || normalized.includes("..")) {
    return { ok: false, error: `Invalid local asset path: ${relativePath}` };
  }

  // Capture the human-readable title before deleting so the Events timeline can record it.
  const existingAsset = readFullLocalUserAsset({
    copilotHome,
    relativePath: normalized,
    sharedItems,
    managedSkills,
  });
  const assetTitle = existingAsset?.title || normalized;

  // Only personal ~/.copilot/ instructions and user-authored skills can be deleted here.
  const managedSkillSet = buildManagedSkillSet({ managedSkills, sharedItems });

  if (normalized === "copilot-instructions.md") {
    const abs = safeResolveInside(copilotHome, normalized);
    if (!abs) return { ok: false, error: "Local instruction file not found." };
    const check = verifySafeDeleteTarget(copilotHome, ["copilot-instructions.md"]);
    if (!check.ok) {
      return { ok: false, error: check.notFound ? "Local instruction file not found." : check.error };
    }
    fs.unlinkSync(check.targetPath);
    recordActivityEvent({
      evoHome,
      copilotHome,
      event: {
        kind: "removed",
        label: "Removed",
        title: assetTitle,
        summary: normalized,
        meta: "Local ~/.copilot/",
      },
    });
    return { ok: true, relativePath: normalized, removedType: "file" };
  }

  const instMatch = normalized.match(/^instructions\/([^/]+\.md)$/);
  if (instMatch) {
    const abs = safeResolveInside(copilotHome, normalized);
    if (!abs) return { ok: false, error: "Local instruction file not found." };
    const check = verifySafeDeleteTarget(copilotHome, ["instructions", instMatch[1]]);
    if (!check.ok) {
      return { ok: false, error: check.notFound ? "Local instruction file not found." : check.error };
    }
    fs.unlinkSync(check.targetPath);
    recordActivityEvent({
      evoHome,
      copilotHome,
      event: {
        kind: "removed",
        label: "Removed",
        title: assetTitle,
        summary: normalized,
        meta: "Local ~/.copilot/",
      },
    });
    return { ok: true, relativePath: normalized, removedType: "file" };
  }

  const skillMatch = normalized.match(/^skills\/([^/]+)\/SKILL\.md$/);
  if (skillMatch) {
    const dirName = skillMatch[1];
    // Compare case-insensitively to prevent bypassing managed-skill protection on Windows/macOS filesystems.
    if (managedSkillSet.has(dirName.toLowerCase())) {
      return {
        ok: false,
        error: `Skill "${dirName}" is managed by Shared guidance sync. Remove it from the Shared tab instead.`,
      };
    }
    const skillDir = safeResolveInside(copilotHome, `skills/${dirName}`);
    const skillFile = safeResolveInside(copilotHome, normalized);
    if (!skillDir || !skillFile) {
      return { ok: false, error: "Local skill not found." };
    }
    const fileCheck = verifySafeDeleteTarget(copilotHome, ["skills", dirName, "SKILL.md"]);
    if (!fileCheck.ok) {
      return { ok: false, error: fileCheck.notFound ? "Local skill not found." : fileCheck.error };
    }
    const dirCheck = verifySafeDeleteTarget(copilotHome, ["skills", dirName]);
    if (!dirCheck.ok) {
      return { ok: false, error: dirCheck.notFound ? "Local skill not found." : dirCheck.error };
    }
    fs.rmSync(dirCheck.targetPath, { recursive: true, force: true });
    recordActivityEvent({
      evoHome,
      copilotHome,
      event: {
        kind: "removed",
        label: "Removed",
        title: assetTitle,
        summary: normalized,
        meta: "Local ~/.copilot/",
      },
    });
    return { ok: true, relativePath: normalized, removedType: "skill-dir" };
  }

  return {
    ok: false,
    error: `Refused to delete unsupported path "${normalized}". Only ~/.copilot/copilot-instructions.md, ~/.copilot/instructions/*.md, and user-authored ~/.copilot/skills/<name>/SKILL.md are allowed.`,
  };
}

export function collectRecentEvents({
  observedMemories,
  graduations = [],
  mineState = {},
  shared = {},
  activityEvents = [],
} = {}) {
  const events = [];
  const memories = Array.isArray(observedMemories?.memories) ? observedMemories.memories : [];

  for (const m of memories) {
    const scopeLabel = m.scope === "repository" ? m.repository || "Repository" : "Cross-repo";
    const firstSessionId = Array.isArray(m.sessionIds) && m.sessionIds.length ? m.sessionIds[0] : "";
    const latestSessionId = Array.isArray(m.sessionIds) && m.sessionIds.length ? m.sessionIds[m.sessionIds.length - 1] : "";
    const activity = Array.isArray(m.recentActivity) ? m.recentActivity : [];
    const latestStored = activity.find((ev) => ev.type === "stored");
    const latestUpvote = activity.find((ev) => ev.type === "voted");
    const latestDownvote = activity.find((ev) => ev.type === "downvoted");
    if (m.firstSeenAt) {
      events.push({
        id: `save:${m.id}`,
        kind: "saved",
        label: "Saved",
        title: m.subject || "Memory saved",
        summary: m.fact || "",
        meta: scopeLabel,
        sessionId: latestStored?.sessionId || firstSessionId,
        memoryId: m.id,
        timestamp: latestStored?.ts || m.firstSeenAt,
      });
    }
    if ((m.observedUpvotes || 0) > 0) {
      events.push({
        id: `up:${m.id}`,
        kind: "upvoted",
        label: `Voted +${m.observedUpvotes}`,
        title: m.subject || "Memory",
        summary: m.fact || "",
        meta: scopeLabel,
        sessionId: latestUpvote?.sessionId || latestSessionId,
        memoryId: m.id,
        // Use the actual vote timestamp rather than lastSeenAt so passive recalls don't spoof a new vote.
        timestamp: latestUpvote?.ts || m.lastVotedAt || m.firstSeenAt || "",
      });
    }
    if ((m.observedDownvotes || 0) > 0) {
      events.push({
        id: `down:${m.id}`,
        kind: "downvoted",
        label: `Downvoted -${m.observedDownvotes}`,
        title: m.subject || "Memory",
        summary: m.fact || "",
        meta: scopeLabel,
        sessionId: latestDownvote?.sessionId || latestSessionId,
        memoryId: m.id,
        timestamp: latestDownvote?.ts || m.lastVotedAt || m.firstSeenAt || "",
      });
    }
  }

  for (const g of Array.isArray(graduations) ? graduations : []) {
    const ts = g.updatedAt || g.createdAt || g.appliedAt;
    if (!ts) continue;
    const targetPath = g.targetPath || g.targetRelativePath || "";
    const isMemorySource =
      !g.sourceType ||
      g.sourceType === "user-memory" ||
      g.sourceType === "repository-memory" ||
      g.sourceType === "memory";
    events.push({
      id: `grad:${g.id}`,
      kind: "graduated",
      label: "Graduated",
      title: g.title || targetPath || "Graduation",
      summary: targetPath ? `Target: ${targetPath}` : g.status || "",
      meta: g.path === "repository-pr" ? `Repo PR · ${g.status || "pending"}` : `~/.copilot/ · ${g.status || "applied"}`,
      memoryId: g.memoryId || (isMemorySource ? g.sourceId || "" : ""),
      prUrl: g.prUrl || "",
      timestamp: ts,
    });
  }

  const minedSessions = mineState?.sessions || {};
  for (const [sessionId, info] of Object.entries(minedSessions)) {
    const ts = info?.lastMinedAt || info?.minedAt || info?.updatedAt;
    if (!ts) continue;
    events.push({
      id: `mine:${sessionId}`,
      kind: "mined",
      label: "Mined",
      title: `Session mined`,
      summary: `Scanned up to turn ${info.lastTurnIndex ?? info.turnOffset ?? 0}`,
      meta: info.repository || "Local session",
      sessionId,
      timestamp: ts,
    });
  }

  const sharedItems = Array.isArray(shared?.items) ? shared.items : [];
  for (const item of sharedItems) {
    if (!item?.updatedAt) continue;
    events.push({
      id: `shared:${item.id || item.relativePath}`,
      kind: "shared",
      label: "Shared",
      title: item.title || item.relativePath,
      summary: item.description || item.relativePath,
      meta: item.targetRepo || shared?.config?.repo || "Shared",
      sharedId: item.id || item.relativePath,
      timestamp: item.updatedAt,
    });
  }

  const lastSyncAt = shared?.config?.lastSyncAt || shared?.lastSyncedAt || "";
  if (shared?.connected && lastSyncAt) {
    const stats = shared?.config?.lastSyncStats || null;
    let syncSummary = `${sharedItems.length} shared item(s)`;
    if (stats && typeof stats === "object") {
      const added = (Number(stats.instructionsAdded) || 0) + (Number(stats.skillsAdded) || 0);
      const updated = (Number(stats.instructionsUpdated) || 0) + (Number(stats.skillsUpdated) || 0);
      const removed = (Number(stats.instructionsRemoved) || 0) + (Number(stats.skillsRemoved) || 0);
      const parts = [];
      if (added > 0) parts.push(`+${added} added`);
      if (updated > 0) parts.push(`${updated} updated`);
      if (removed > 0) parts.push(`-${removed} removed`);
      syncSummary = parts.length
        ? `${parts.join(", ")} · ${sharedItems.length} total`
        : `Up to date · ${sharedItems.length} shared item(s)`;
    }
    events.push({
      id: `sync:${lastSyncAt}`,
      kind: "synced",
      label: "Synced",
      title: "Shared guidance synced",
      summary: syncSummary,
      meta: shared?.config?.repo || shared?.repoUrl || "Shared repo",
      timestamp: lastSyncAt,
    });
  }

  for (const act of Array.isArray(activityEvents) ? activityEvents : []) {
    if (!act?.timestamp || !act?.kind) continue;
    events.push({
      id: act.id || `${act.kind}:${act.timestamp}`,
      kind: act.kind,
      label: act.label || act.kind,
      title: act.title || act.summary || "Activity",
      summary: act.summary || "",
      meta: act.meta || "",
      timestamp: act.timestamp,
    });
  }

  events.sort((a, b) => String(b.timestamp || "").localeCompare(String(a.timestamp || "")));
  return events.slice(0, 200);
}
