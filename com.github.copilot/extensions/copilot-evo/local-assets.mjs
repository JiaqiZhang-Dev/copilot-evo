import fs from "node:fs";
import { basename, join, resolve } from "node:path";
import { parseFrontmatter } from "./common.mjs";

const MAX_CONTENT_PREVIEW = 16_000;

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

function readLocalAssetFile({ filePath, scope, kind, artifactType, relativePath, managedSet }) {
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
      managedByShared: managedSet.has(relativePath),
      content,
    };
  } catch {
    return null;
  }
}

export function listLocalAssets({ copilotHome, workingDirectory = "", sharedItems = [] } = {}) {
  const items = [];
  const seenPaths = new Set();
  const managedSet = new Set(
    (Array.isArray(sharedItems) ? sharedItems : []).map((item) => String(item.relativePath || "").replace(/\\/g, "/")),
  );

  const pushFile = (spec) => {
    const abs = resolve(spec.filePath);
    if (seenPaths.has(abs)) return;
    const entry = readLocalAssetFile({ ...spec, filePath: abs, managedSet });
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

export function collectRecentEvents({ observedMemories, graduations = [], mineState = {}, shared = {} } = {}) {
  const events = [];
  const memories = Array.isArray(observedMemories?.memories) ? observedMemories.memories : [];

  for (const m of memories) {
    const scopeLabel = m.scope === "repository" ? m.repository || "Repository" : "Cross-repo";
    const firstSessionId = Array.isArray(m.sessionIds) && m.sessionIds.length ? m.sessionIds[0] : "";
    const latestSessionId = Array.isArray(m.sessionIds) && m.sessionIds.length ? m.sessionIds[m.sessionIds.length - 1] : "";
    if (m.firstSeenAt) {
      events.push({
        id: `save:${m.id}`,
        kind: "saved",
        label: "Saved",
        title: m.subject || "Memory saved",
        summary: m.fact || "",
        meta: scopeLabel,
        sessionId: firstSessionId,
        memoryId: m.id,
        timestamp: m.firstSeenAt,
      });
    }
    if ((m.observedUpvotes || 0) > 0) {
      events.push({
        id: `up:${m.id}`,
        kind: "upvoted",
        label: `Verified +${m.observedUpvotes}`,
        title: m.subject || "Memory",
        summary: m.fact || "",
        meta: scopeLabel,
        sessionId: latestSessionId,
        memoryId: m.id,
        timestamp: m.lastSeenAt || m.firstSeenAt || "",
      });
    }
    if ((m.observedDownvotes || 0) > 0) {
      events.push({
        id: `down:${m.id}`,
        kind: "downvoted",
        label: `Flagged -${m.observedDownvotes}`,
        title: m.subject || "Memory",
        summary: m.fact || "",
        meta: scopeLabel,
        sessionId: latestSessionId,
        memoryId: m.id,
        timestamp: m.lastSeenAt || m.firstSeenAt || "",
      });
    }
  }

  for (const g of Array.isArray(graduations) ? graduations : []) {
    const ts = g.updatedAt || g.createdAt;
    if (!ts) continue;
    events.push({
      id: `grad:${g.id}`,
      kind: "graduated",
      label: "Graduated",
      title: g.title || g.targetPath || "Graduation",
      summary: g.targetPath ? `Target: ${g.targetPath}` : g.status || "",
      meta: g.path === "repository-pr" ? `Repo PR · ${g.status || "pending"}` : `~/.copilot/ · ${g.status || "applied"}`,
      memoryId: g.memoryId || "",
      prUrl: g.prUrl || "",
      timestamp: ts,
    });
  }

  const minedSessions = mineState?.sessions || {};
  for (const [sessionId, info] of Object.entries(minedSessions)) {
    const ts = info?.lastMinedAt || info?.updatedAt;
    if (!ts) continue;
    events.push({
      id: `mine:${sessionId}`,
      kind: "mined",
      label: "Mined",
      title: `Session mined`,
      summary: `Scanned up to turn ${info.lastTurnIndex ?? 0}`,
      meta: info.repository || "Local session",
      sessionId,
      timestamp: ts,
    });
  }

  if (shared?.connected && shared?.lastSyncedAt) {
    events.push({
      id: `sync:${shared.lastSyncedAt}`,
      kind: "synced",
      label: "Synced",
      title: "Shared guidance synced",
      summary: `${shared.items?.length || 0} shared item(s)`,
      meta: shared.repoUrl || "Shared repo",
      timestamp: shared.lastSyncedAt,
    });
  }

  events.sort((a, b) => String(b.timestamp || "").localeCompare(String(a.timestamp || "")));
  return events.slice(0, 200);
}
