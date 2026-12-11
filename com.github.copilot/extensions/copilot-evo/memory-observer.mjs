import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  decodeHtmlEntities,
  detectRepoSlug,
  getEvoHome,
  getSessionStateDir,
  normalizeRepoSlug,
  parseSimpleYamlMap,
  readJsonSafe,
  runExecFile,
  writeJson,
} from "./common.mjs";

export const COPILOT_MEMORY_SETTINGS_URL = "https://github.com/settings/copilot/memory";
export const COPILOT_MEMORY_DOCS_URL =
  "https://docs.github.com/en/copilot/how-tos/use-copilot-agents/copilot-memory/manage-for-yourself";
export const COPILOT_CLOUD_MEMORY_BASE_URL = "https://api.githubcopilot.com/agents/swe/internal/memory/v0";
export const CLOUD_MEMORY_TTL_MS = 60 * 1000;
export const CLOUD_MEMORY_FAILURE_BACKOFF_MS = 5 * 60 * 1000;
export const CLOUD_MEMORY_LIMIT = 200;
export const MAX_CLOUD_SYNC_REPOS = 20;
const CLOUD_SYNC_CONCURRENCY = 4;
export const USER_SNAPSHOT_PRUNE_CAP = 20;
const AUTH_TOKEN_TTL_MS = 5 * 60 * 1000;

export const OBSERVER_CAVEAT =
  "Observed from local Copilot session logs (injected <memories> snapshots, confirmed store_memory saves, and locally observed vote_memory calls). Unvisited repositories may be absent, snapshots are capped per session, observed vote counts exclude cloud or teammate votes, and memories deleted on GitHub.com can linger in older local logs. Manage or delete memories in GitHub Copilot Memory settings.";

export const OBSERVER_CAVEAT_CLOUD =
  "User memories are synced from GitHub Copilot's live cloud memory service and enriched with local session logs (recalled sessions and locally observed vote_memory counts). Repository memories are synced for active repositories when available and otherwise observed from local session logs. Manage or delete memories in GitHub Copilot Memory settings.";

export function normalizeFactKey(fact) {
  return decodeHtmlEntities(String(fact || ""))
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

export function makeObservedMemoryId({ scope, repository = null, fact = "" }) {
  const normalizedScope = scope === "repository" ? "repository" : "user";
  const normalizedRepo = normalizedScope === "repository" ? String(repository || "").trim().toLowerCase() : "";
  const hash = crypto
    .createHash("sha256")
    .update(`${normalizedScope}\n${normalizedRepo}\n${normalizeFactKey(fact)}`)
    .digest("hex")
    .slice(0, 10);
  return `mem-${normalizedScope === "repository" ? "repo" : "user"}-${hash}`;
}

function parseSectionHeading(line) {
  const trimmed = line.trim();
  const userMatch = trimmed.match(/^##\s+User memories(?:\s+for\s+`?@?([^`\s]+)`?)?/i);
  if (userMatch) {
    return {
      scope: "user",
      repository: null,
      userHandle: userMatch[1] ? `@${userMatch[1].replace(/^@/, "")}` : null,
    };
  }

  const repoMatch = trimmed.match(/^##\s+Repository memories(?:\s+for\s+`?([^`\s]+)`?)?/i);
  if (repoMatch) {
    return {
      scope: "repository",
      repository: normalizeRepoSlug(repoMatch[1] || "") || null,
      userHandle: null,
    };
  }

  return null;
}

function isSubjectHeadingLine(line) {
  return line.startsWith("**") && line.endsWith("**") && line.length > 4 && !line.slice(2, -2).includes("**");
}

function hasUpcomingCitationsBeforeNextEntry(lines, startIdx) {
  for (let i = startIdx; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    if (parseSectionHeading(trimmed) || isSubjectHeadingLine(trimmed) || /^-\s*Fact:\s*/i.test(trimmed)) {
      return false;
    }
    if (/^-\s*Citations:\s*/i.test(trimmed)) {
      return true;
    }
  }
  return false;
}

function parseMemoriesXmlBlockInternal(
  rawContent,
  { observedAt = "", sessionId = "", fallbackRepository = "" } = {}
) {
  const text = String(rawContent || "");
  if (!text.includes("<memories>")) {
    return { entries: [], hasUserSection: false, rawUserItemCount: 0, userSnapshotIncomplete: false };
  }

  const results = [];
  let hasUserSection = false;
  let parsedUserCount = 0;
  let rawUserSubjects = 0;
  let rawUserFacts = 0;
  let userSnapshotIncomplete = false;

  const openTagCount = (text.match(/<memories>/gi) || []).length;
  const closeTagCount = (text.match(/<\/memories>/gi) || []).length;
  if (openTagCount !== closeTagCount) {
    userSnapshotIncomplete = true;
  }

  const blockRegex = /<memories>([\s\S]*?)<\/memories>/gi;
  let blockMatch;

  while ((blockMatch = blockRegex.exec(text)) !== null) {
    const body = blockMatch[1];
    const lines = body.split(/\r?\n/);

    let currentSection = null;
    let currentEntry = null;
    let activeField = null;

    const flushEntry = () => {
      if (!currentEntry || !currentSection) return;
      const fact = decodeHtmlEntities(currentEntry.fact.trim());
      if (!fact) {
        if (currentSection.scope === "user") userSnapshotIncomplete = true;
        currentEntry = null;
        activeField = null;
        return;
      }
      const repository =
        currentSection.scope === "repository"
          ? currentSection.repository || normalizeRepoSlug(fallbackRepository) || null
          : null;
      if (currentSection.scope === "user") parsedUserCount += 1;
      results.push({
        scope: currentSection.scope,
        repository,
        userHandle: currentSection.userHandle || null,
        subject: decodeHtmlEntities(currentEntry.subject.trim()) || "general",
        fact,
        citations: decodeHtmlEntities(currentEntry.citations.trim()),
        reason: "",
        source: "snapshot",
        observedAt: observedAt || "",
        sessionId: sessionId || "",
      });
      currentEntry = null;
      activeField = null;
    };

    for (let idx = 0; idx < lines.length; idx += 1) {
      const rawLine = lines[idx];
      const line = rawLine.trim();
      if (!line) {
        // Keep multiline facts open across blank lines only when a - Citations: line belongs to this entry.
        if (activeField === "fact" && hasUpcomingCitationsBeforeNextEntry(lines, idx + 1)) {
          continue;
        }
        activeField = null;
        continue;
      }

      const heading = parseSectionHeading(line);
      if (heading) {
        flushEntry();
        currentSection = heading;
        if (heading.scope === "user") hasUserSection = true;
        continue;
      }

      if (!currentSection) continue;

      if (isSubjectHeadingLine(line)) {
        flushEntry();
        if (currentSection.scope === "user") rawUserSubjects += 1;
        currentEntry = { subject: line.slice(2, -2).trim(), fact: "", citations: "" };
        activeField = null;
        continue;
      }

      const factMatch = line.match(/^-\s*Fact:\s*(.*)$/i);
      if (factMatch) {
        if (currentEntry && currentEntry.fact) {
          flushEntry();
        }
        if (currentSection.scope === "user") rawUserFacts += 1;
        if (!currentEntry) {
          currentEntry = { subject: "general", fact: "", citations: "" };
        }
        currentEntry.fact = factMatch[1].trim();
        activeField = "fact";
        continue;
      }

      const citationsMatch = line.match(/^-\s*Citations:\s*(.*)$/i);
      if (citationsMatch) {
        if (!currentEntry) {
          currentEntry = { subject: "general", fact: "", citations: "" };
        }
        currentEntry.citations = citationsMatch[1].trim();
        activeField = "citations";
        continue;
      }

      if (currentEntry && activeField === "fact" && !line.startsWith("## ")) {
        currentEntry.fact = currentEntry.fact ? `${currentEntry.fact}\n${line}` : line;
      } else if (currentEntry && activeField === "citations" && !line.startsWith("## ") && !line.startsWith("- ")) {
        currentEntry.citations = currentEntry.citations ? `${currentEntry.citations} ${line}`.trim() : line;
      } else {
        activeField = null;
      }
    }

    flushEntry();
  }

  if (hasUserSection && (rawUserFacts !== parsedUserCount || rawUserSubjects > parsedUserCount)) {
    userSnapshotIncomplete = true;
  }

  return {
    entries: results,
    hasUserSection,
    rawUserItemCount: Math.max(parsedUserCount, rawUserFacts, rawUserSubjects),
    userSnapshotIncomplete,
  };
}

export function parseMemoriesXmlBlock(rawContent, options = {}) {
  return parseMemoriesXmlBlockInternal(rawContent, options).entries;
}

function normalizeScopeArg(rawScope) {
  const s = String(rawScope || "").trim().toLowerCase();
  if (s === "user") return "user";
  if (s === "repository" || s === "repo") return "repository";
  return "";
}

export function parseSessionEventsFile(
  eventsPath,
  { sessionId = "", sessionName = "", workspaceRepository = "", fallbackTimestamp = "" } = {}
) {
  const entries = [];
  const votes = [];
  let latestUserSnapshot = null;
  let parseWarnings = 0;

  if (!eventsPath || !fs.existsSync(eventsPath)) {
    return { entries, votes, latestUserSnapshot, parseWarnings };
  }

  let content = "";
  try {
    content = fs.readFileSync(eventsPath, "utf8");
  } catch {
    return { entries, votes, latestUserSnapshot, parseWarnings: 1 };
  }

  const normalizedWsRepo = normalizeRepoSlug(workspaceRepository);
  let lastSnapshotRepo = normalizedWsRepo;
  const pendingStoreCalls = new Map();
  const pendingVoteCalls = new Map();

  // Skip splitting large transcripts that contain no memory snapshots or memory tool calls.
  if (
    !content.includes("<memories>") &&
    !content.includes('"store_memory"') &&
    !content.includes('"vote_memory"')
  ) {
    return { entries, votes, latestUserSnapshot, parseWarnings };
  }

  for (const line of content.split(/\r?\n/)) {
    if (!line.trim()) continue;
    // Fast-path filter to avoid JSON-parsing unrelated tool/delta events.
    const maybeRelevant =
      line.includes("<memories>") ||
      line.includes('"store_memory"') ||
      line.includes('"vote_memory"') ||
      ((pendingStoreCalls.size > 0 || pendingVoteCalls.size > 0) && line.includes('"tool.execution_complete"'));
    if (!maybeRelevant) continue;

    let ev;
    try {
      ev = JSON.parse(line);
    } catch {
      parseWarnings++;
      continue;
    }

    const evTs = String(ev?.timestamp || fallbackTimestamp || "");

    const snapshotText =
      ev?.type === "system.message" && typeof ev?.data?.content === "string"
        ? ev.data.content
        : ev?.type === "user.message" && typeof ev?.data?.transformedContent === "string"
          ? ev.data.transformedContent
          : "";
    if (snapshotText && snapshotText.includes("<memories>")) {
      const blockResult = parseMemoriesXmlBlockInternal(snapshotText, {
        observedAt: evTs,
        sessionId,
        fallbackRepository: normalizedWsRepo,
      });
      const userFactKeys = [];
      for (const item of blockResult.entries) {
        if (item.scope === "repository" && item.repository) {
          lastSnapshotRepo = item.repository;
        }
        if (item.scope === "user") {
          const fk = normalizeFactKey(item.fact);
          if (fk) userFactKeys.push(fk);
        }
        item.sessionName = sessionName || "";
        item.sessionRepository = normalizedWsRepo || item.repository || "";
        entries.push(item);
      }
      if (
        (blockResult.hasUserSection || blockResult.rawUserItemCount > 0) &&
        evTs &&
        (!latestUserSnapshot || compareIsoTimestamps(evTs, latestUserSnapshot.ts) >= 0)
      ) {
        latestUserSnapshot = {
          ts: evTs,
          facts: userFactKeys,
          count: blockResult.rawUserItemCount,
          incomplete: blockResult.userSnapshotIncomplete,
        };
      }
      continue;
    }

    if (ev?.type === "tool.execution_start" && ev?.data?.toolName === "store_memory") {
      const callId = String(ev.data.toolCallId || "");
      if (callId) {
        pendingStoreCalls.set(callId, {
          args: ev.data.arguments && typeof ev.data.arguments === "object" ? ev.data.arguments : {},
          timestamp: evTs,
        });
      }
      continue;
    }

    if (ev?.type === "tool.execution_start" && ev?.data?.toolName === "vote_memory") {
      const callId = String(ev.data.toolCallId || "");
      if (callId) {
        pendingVoteCalls.set(callId, {
          args: ev.data.arguments && typeof ev.data.arguments === "object" ? ev.data.arguments : {},
          timestamp: evTs,
        });
      }
      continue;
    }

    if (ev?.type === "tool.execution_complete" && (pendingStoreCalls.size > 0 || pendingVoteCalls.size > 0)) {
      const callId = String(ev?.data?.toolCallId || "");
      if (!callId) continue;

      if (pendingStoreCalls.has(callId)) {
        const pending = pendingStoreCalls.get(callId);
        pendingStoreCalls.delete(callId);

        // Only count confirmed store_memory saves; ignore failed, rejected, or cancelled tool calls.
        if (ev.data.success !== true) continue;

        const args = pending.args;
        const scope = normalizeScopeArg(args.scope);
        const fact = decodeHtmlEntities(String(args.fact || "").trim());
        if (!scope || !fact) continue;

        const repository =
          scope === "repository"
            ? normalizeRepoSlug(args.repository || "") || normalizedWsRepo || lastSnapshotRepo || null
            : null;

        entries.push({
          scope,
          repository,
          userHandle: null,
          subject: decodeHtmlEntities(String(args.subject || "").trim()) || "general",
          fact,
          citations: decodeHtmlEntities(String(args.citations || "").trim()),
          reason: decodeHtmlEntities(String(args.reason || "").trim()),
          source: "store_memory",
          observedAt: evTs || pending.timestamp || fallbackTimestamp || "",
          sessionId,
          sessionName: sessionName || "",
          sessionRepository: normalizedWsRepo || repository || "",
        });
        continue;
      }

      if (pendingVoteCalls.has(callId)) {
        const pending = pendingVoteCalls.get(callId);
        pendingVoteCalls.delete(callId);

        // Only count confirmed vote_memory calls.
        if (ev.data.success !== true) continue;

        const args = pending.args;
        const direction = String(args.direction || "").trim().toLowerCase();
        if (direction !== "upvote" && direction !== "downvote") continue;

        const fact = decodeHtmlEntities(String(args.fact || "").trim());
        if (!fact) continue;

        const scope = normalizeScopeArg(args.scope);
        const repository =
          scope === "repository" || !scope
            ? normalizeRepoSlug(args.repository || "") || normalizedWsRepo || lastSnapshotRepo || null
            : null;

        votes.push({
          scope,
          repository,
          fact,
          direction,
          reason: decodeHtmlEntities(String(args.reason || "").trim()),
          observedAt: evTs || pending.timestamp || fallbackTimestamp || "",
          sessionId,
          sessionName: sessionName || "",
          sessionRepository: normalizedWsRepo || repository || "",
        });
      }
    }
  }

  return { entries, votes, latestUserSnapshot, parseWarnings };
}

function compareIsoTimestamps(a, b) {
  const ta = a ? Date.parse(a) : Number.NaN;
  const tb = b ? Date.parse(b) : Number.NaN;
  const validA = Number.isFinite(ta);
  const validB = Number.isFinite(tb);
  if (validA && validB) return ta - tb;
  if (validA) return 1;
  if (validB) return -1;
  return String(a || "").localeCompare(String(b || ""));
}

function mergeObservedEntries(rawEntries, rawVotes = [], cloudCache = null, latestUserSnapshot = null) {
  const byKey = new Map();
  const activityById = new Map();

  const recordActivity = (memId, ev) => {
    if (!activityById.has(memId)) {
      activityById.set(memId, { recallsBySession: new Map(), events: [] });
    }
    const bucket = activityById.get(memId);
    if (ev.type === "recalled" && ev.sessionId) {
      const prev = bucket.recallsBySession.get(ev.sessionId);
      if (!prev || compareIsoTimestamps(ev.ts, prev.ts) >= 0) {
        bucket.recallsBySession.set(ev.sessionId, ev);
      }
      return;
    }
    bucket.events.push(ev);
  };

  for (const item of rawEntries) {
    const scope = item.scope === "repository" ? "repository" : "user";
    const repository = scope === "repository" ? item.repository || null : null;
    const factKey = normalizeFactKey(item.fact);
    if (!factKey) continue;

    const key = `${scope}|${(repository || "").toLowerCase()}|${factKey}`;
    const existing = byKey.get(key);
    const ts = item.observedAt || "";
    const activityType = item.source === "store_memory" ? "stored" : "recalled";
    const activityEv = {
      type: activityType,
      ts,
      sessionId: item.sessionId || "",
      sessionName: item.sessionName || "",
      repository: item.sessionRepository || repository || "",
    };

    if (!existing) {
      const record = {
        id: makeObservedMemoryId({ scope, repository, fact: item.fact }),
        scope,
        repository,
        userHandle: item.userHandle || null,
        subject: item.subject || "general",
        fact: item.fact,
        citations: item.citations || "",
        reason: item.reason || "",
        sources: item.source ? [item.source] : [],
        firstSeenAt: ts,
        lastSeenAt: ts,
        seenCount: 1,
        observedUpvotes: 0,
        observedDownvotes: 0,
        lastVotedAt: "",
        sessionIds: item.sessionId ? [item.sessionId] : [],
      };
      byKey.set(key, record);
      recordActivity(record.id, activityEv);
      continue;
    }

    recordActivity(existing.id, activityEv);

    existing.seenCount += 1;
    if (item.source && !existing.sources.includes(item.source)) {
      existing.sources.push(item.source);
    }
    if (item.sessionId && !existing.sessionIds.includes(item.sessionId) && existing.sessionIds.length < 10) {
      existing.sessionIds.push(item.sessionId);
    }
    if (!existing.userHandle && item.userHandle) {
      existing.userHandle = item.userHandle;
    }

    const isNewer = compareIsoTimestamps(ts, existing.lastSeenAt) >= 0;
    const isOlder = ts && (!existing.firstSeenAt || compareIsoTimestamps(ts, existing.firstSeenAt) < 0);
    if (isOlder) existing.firstSeenAt = ts;
    if (isNewer) {
      if (ts) existing.lastSeenAt = ts;
      if (item.subject) existing.subject = item.subject;
      if (item.citations) existing.citations = item.citations;
      if (item.fact) existing.fact = item.fact;
    } else {
      if (!existing.citations && item.citations) existing.citations = item.citations;
    }
    if (item.reason && (!existing.reason || isNewer)) {
      existing.reason = item.reason;
    }
  }

  // Reconcile cloud memories before matching votes so local vote_memory calls targeting
  // cloud-only memories are counted and recorded in recentActivity.
  const cloud = reconcileCloudIntoMap(byKey, cloudCache, latestUserSnapshot);

  const byFactKey = new Map();
  for (const record of byKey.values()) {
    const fk = normalizeFactKey(record.fact);
    if (!fk) continue;
    if (!byFactKey.has(fk)) byFactKey.set(fk, []);
    byFactKey.get(fk).push(record);
  }

  for (const vote of rawVotes) {
    const factKey = normalizeFactKey(vote.fact);
    if (!factKey) continue;

    let target = null;
    if (vote.scope === "user") {
      target = byKey.get(`user||${factKey}`) || null;
    } else if (vote.scope === "repository") {
      const repoLower = String(vote.repository || "").toLowerCase();
      target = byKey.get(`repository|${repoLower}|${factKey}`) || null;
      if (!target && !repoLower) {
        const candidates = (byFactKey.get(factKey) || []).filter((r) => r.scope === "repository");
        if (candidates.length === 1) target = candidates[0];
      }
    } else {
      // Legacy vote_memory calls without explicit scope: match unique fact or repo-aligned fact.
      const candidates = byFactKey.get(factKey) || [];
      if (candidates.length === 1) {
        target = candidates[0];
      } else if (vote.repository) {
        const repoLower = String(vote.repository).toLowerCase();
        target =
          candidates.find((r) => r.scope === "repository" && String(r.repository || "").toLowerCase() === repoLower) ||
          candidates.find((r) => r.scope === "user") ||
          null;
      }
    }

    if (!target) continue;
    if (vote.direction === "upvote") target.observedUpvotes += 1;
    else if (vote.direction === "downvote") target.observedDownvotes += 1;
    if (vote.observedAt && compareIsoTimestamps(vote.observedAt, target.lastVotedAt) >= 0) {
      target.lastVotedAt = vote.observedAt;
    }
    recordActivity(target.id, {
      type: vote.direction === "upvote" ? "voted" : "downvoted",
      ts: vote.observedAt || "",
      sessionId: vote.sessionId || "",
      sessionName: vote.sessionName || "",
      repository: vote.sessionRepository || vote.repository || target.repository || "",
      reason: vote.reason || "",
    });
  }

  const results = Array.from(byKey.values());
  for (const record of results) {
    const bucket = activityById.get(record.id);
    if (!bucket) {
      record.recentActivity = [];
      continue;
    }
    // Always preserve high-signal vote/store events before filling remaining slots with
    // per-session recalls, otherwise frequent <memories> injections evict all votes past the cap.
    const highSignal = [...bucket.events].sort((a, b) => compareIsoTimestamps(b.ts, a.ts)).slice(0, 12);
    const remainingSlots = Math.max(0, 12 - highSignal.length);
    const recentRecalls =
      remainingSlots > 0
        ? [...bucket.recallsBySession.values()]
            .sort((a, b) => compareIsoTimestamps(b.ts, a.ts))
            .slice(0, remainingSlots)
        : [];
    const combined = [...highSignal, ...recentRecalls];
    combined.sort((a, b) => compareIsoTimestamps(b.ts, a.ts));
    record.recentActivity = combined;
  }

  return { memories: results, cloud };
}

const sessionParseCache = new Map();
const cloudSyncInFlight = new Map();
const cloudSyncQueueByEvoHome = new Map();
const cloudSyncLastAttempt = new Map();
let cachedAuthToken = { value: "", fetchedAtMs: 0 };

export function clearMemoryObserverCache() {
  sessionParseCache.clear();
  cloudSyncLastAttempt.clear();
  cachedAuthToken = { value: "", fetchedAtMs: 0 };
}

function getCloudMemoriesCachePath(evoHome, copilotHome) {
  return path.join(getEvoHome(evoHome, copilotHome), "cloud-memories.json");
}

function normalizeCloudCitations(citations) {
  if (Array.isArray(citations)) {
    return citations
      .map((c) => decodeHtmlEntities(String(c || "").trim()))
      .filter(Boolean)
      .join("; ");
  }
  return decodeHtmlEntities(String(citations || "").trim());
}

function normalizeCloudMemoryItem(raw, { scope, repository = null, existingFirstSeenByKey, nowIso }) {
  const fact = decodeHtmlEntities(String(raw?.fact || "").trim());
  if (!fact) return null;
  const cloudId = String(raw?.cloudId || raw?.id || "").trim();
  const factKey = normalizeFactKey(fact);
  // Only fall back to fact-based firstSeenAt lookup when no cloudId is present, so a remote
  // re-save of an earlier fact under a new cloudId receives nowIso instead of the old timestamp.
  const firstSeenAt =
    String(raw?.firstSeenAt || "").trim() ||
    (cloudId
      ? existingFirstSeenByKey.get(`id:${cloudId}`) || nowIso
      : existingFirstSeenByKey.get(`fact:${factKey}`) || nowIso);
  const interactionId = String(raw?.interactionId || raw?.source?.interactionId || "").trim();
  return {
    cloudId,
    scope: scope === "repository" ? "repository" : "user",
    repository: scope === "repository" ? repository || null : null,
    subject: decodeHtmlEntities(String(raw?.subject || "").trim()) || "general",
    fact,
    citations: normalizeCloudCitations(raw?.citations),
    reason: decodeHtmlEntities(String(raw?.reason || "").trim()),
    interactionId,
    firstSeenAt,
  };
}

function cloudBucketFingerprint(memories) {
  return (Array.isArray(memories) ? memories : [])
    .map((m) =>
      JSON.stringify([
        m.cloudId || "",
        m.subject || "",
        normalizeFactKey(m.fact || ""),
        m.citations || "",
        m.reason || "",
        m.interactionId || "",
      ])
    )
    .join("\n");
}

function buildFirstSeenLookup(prevMemories) {
  const map = new Map();
  for (const m of Array.isArray(prevMemories) ? prevMemories : []) {
    if (!m?.firstSeenAt) continue;
    if (m.cloudId) map.set(`id:${m.cloudId}`, m.firstSeenAt);
    const fk = normalizeFactKey(m.fact || "");
    if (fk) map.set(`fact:${fk}`, m.firstSeenAt);
  }
  return map;
}

export function readCachedCloudMemories({ evoHome, copilotHome } = {}) {
  const raw = readJsonSafe(getCloudMemoriesCachePath(evoHome, copilotHome), null);
  if (!raw || typeof raw !== "object") return null;
  const user = raw.user && typeof raw.user === "object" ? raw.user : null;
  const repositories = raw.repositories && typeof raw.repositories === "object" ? raw.repositories : {};
  return {
    version: 1,
    user: user
      ? {
          fetchedAt: String(user.fetchedAt || ""),
          lastFailedAt: String(user.lastFailedAt || ""),
          limit: Number(user.limit) || CLOUD_MEMORY_LIMIT,
          memories: Array.isArray(user.memories) ? user.memories : [],
        }
      : null,
    repositories,
  };
}

async function resolveGitHubAuthToken({ token = "", getAuthToken = null } = {}) {
  const direct = String(token || "").trim();
  if (direct) return direct;
  if (typeof getAuthToken === "function") {
    try {
      return String((await getAuthToken()) || "").trim();
    } catch {
      return "";
    }
  }
  const now = Date.now();
  if (cachedAuthToken.value && now - cachedAuthToken.fetchedAtMs < AUTH_TOKEN_TTL_MS) {
    return cachedAuthToken.value;
  }
  let resolved = "";
  try {
    resolved = String(await runExecFile("gh", ["auth", "token"], { timeout: 5000 })).trim();
  } catch {
    resolved = "";
  }
  if (!resolved) {
    resolved = String(process.env.GH_TOKEN || process.env.GITHUB_TOKEN || "").trim();
  }
  if (resolved) {
    cachedAuthToken = { value: resolved, fetchedAtMs: now };
  }
  return resolved;
}

async function fetchCloudMemoryList(url, { token, fetchImpl, timeoutMs, signal }) {
  if (signal?.aborted) return { ok: false, status: 0, items: null };
  let parsedUrl;
  try {
    parsedUrl = new URL(url);
  } catch {
    return { ok: false, status: 0, items: null };
  }
  if (parsedUrl.protocol !== "https:") {
    return { ok: false, status: 0, items: null };
  }
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  signal?.addEventListener("abort", onExternalAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();
  try {
    const res = await fetchImpl(parsedUrl.href, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        "Copilot-Integration-Id": "copilot-developer-cli",
      },
      signal: controller.signal,
    });
    if (!res || !res.ok) {
      return { ok: false, status: res?.status || 0, items: null };
    }
    const data = await res.json();
    if (!Array.isArray(data)) {
      return { ok: false, status: res.status, items: null };
    }
    return { ok: true, status: res.status, items: data };
  } catch {
    return { ok: false, status: 0, items: null };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onExternalAbort);
  }
}

function shouldSkipBucketSync(bucket, throttleKey, { force, ttlMs, failureBackoffMs, nowMs }) {
  if (force) return false;
  const lastAttempt = cloudSyncLastAttempt.get(throttleKey) || 0;
  if (lastAttempt && nowMs - lastAttempt < ttlMs) return true;
  const fetchedMs = bucket?.fetchedAt ? Date.parse(bucket.fetchedAt) : Number.NaN;
  if (Number.isFinite(fetchedMs) && nowMs - fetchedMs < ttlMs) return true;
  const failedMs = bucket?.lastFailedAt ? Date.parse(bucket.lastFailedAt) : Number.NaN;
  if (Number.isFinite(failedMs) && nowMs - failedMs < failureBackoffMs) return true;
  return false;
}

export function collectKnownRepositories({
  sessionStateDir,
  copilotHome,
  evoHome,
  extraRepos = [],
  maxSessions = 150,
  maxRepos = MAX_CLOUD_SYNC_REPOS,
} = {}) {
  const safeMaxRepos = Math.max(1, Number(maxRepos) || MAX_CLOUD_SYNC_REPOS);
  const seen = new Set();
  const repos = [];
  const addRepo = (raw) => {
    if (repos.length >= safeMaxRepos) return;
    const slug = normalizeRepoSlug(raw || "");
    if (!slug) return;
    const key = slug.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    repos.push(slug);
  };

  for (const r of Array.isArray(extraRepos) ? extraRepos : []) {
    addRepo(r);
  }

  const resolvedEvoHome = evoHome || copilotHome || !sessionStateDir ? getEvoHome(evoHome, copilotHome) : "";
  // Prioritize fresh local activity (mine-state imports/sessions and recent workspace.yaml)
  // ahead of previously cached cloud buckets so stale or failed cache entries cannot starve new repos.
  if (resolvedEvoHome) {
    const mineState = readJsonSafe(path.join(resolvedEvoHome, "mine-state.json"), null);
    if (mineState && typeof mineState === "object") {
      const importedEntries = Object.values(mineState.importedExternalIds || {}).sort(
        (a, b) => compareIsoTimestamps(b?.importedAt || "", a?.importedAt || "")
      );
      for (const item of importedEntries) {
        addRepo(item?.repository);
      }
      const minedSessions = Object.values(mineState.sessions || {}).sort(
        (a, b) => compareIsoTimestamps(b?.minedAt || "", a?.minedAt || "")
      );
      for (const info of minedSessions) {
        addRepo(info?.repository);
      }
    }
  }

  const resolvedSessionDir = getSessionStateDir(sessionStateDir, copilotHome);
  if (repos.length < safeMaxRepos && resolvedSessionDir && fs.existsSync(resolvedSessionDir)) {
    try {
      const dirEntries = fs.readdirSync(resolvedSessionDir, { withFileTypes: true }).filter((d) => d.isDirectory());
      const wsFiles = [];
      for (const dir of dirEntries) {
        const wsPath = path.join(resolvedSessionDir, dir.name, "workspace.yaml");
        try {
          const stat = fs.statSync(wsPath);
          wsFiles.push({ wsPath, mtimeMs: stat.mtimeMs });
        } catch {
          // Ignore sessions without workspace.yaml.
        }
      }
      wsFiles.sort((a, b) => b.mtimeMs - a.mtimeMs);
      const limit = maxSessions > 0 ? Math.min(maxSessions, wsFiles.length) : wsFiles.length;
      for (let i = 0; i < limit && repos.length < safeMaxRepos; i += 1) {
        try {
          const ws = parseSimpleYamlMap(fs.readFileSync(wsFiles[i].wsPath, "utf8"));
          addRepo(ws.repository);
        } catch {
          // Ignore unreadable workspace.yaml.
        }
      }
    } catch {
      // Ignore unreadable session-state directory.
    }
  }

  if (repos.length < safeMaxRepos && resolvedEvoHome) {
    const cached = readCachedCloudMemories({ evoHome: resolvedEvoHome });
    const cachedEntries = Object.entries(cached?.repositories || {}).sort((a, b) =>
      compareIsoTimestamps(b[1]?.fetchedAt || "", a[1]?.fetchedAt || "")
    );
    for (const [repoKey, bucket] of cachedEntries) {
      addRepo(bucket?.repository || repoKey);
    }
  }

  return repos;
}

async function runWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let nextIdx = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
  return results;
}

export async function syncCloudMemories({
  evoHome,
  copilotHome,
  repository = "",
  repositories = [],
  force = false,
  ttlMs = CLOUD_MEMORY_TTL_MS,
  failureBackoffMs = CLOUD_MEMORY_FAILURE_BACKOFF_MS,
  timeoutMs = 8000,
  limit = CLOUD_MEMORY_LIMIT,
  baseUrl = COPILOT_CLOUD_MEMORY_BASE_URL,
  fetchImpl = globalThis.fetch,
  token = "",
  getAuthToken = null,
  signal = undefined,
} = {}) {
  const resolvedEvoHome = getEvoHome(evoHome, copilotHome);
  const cachePath = getCloudMemoriesCachePath(resolvedEvoHome);
  const targetRepos = [];
  const seenRepoKeys = new Set();
  for (const rawRepo of [repository, ...(Array.isArray(repositories) ? repositories : [])]) {
    const slug = normalizeRepoSlug(rawRepo || "");
    if (!slug) continue;
    const key = slug.toLowerCase();
    if (seenRepoKeys.has(key)) continue;
    seenRepoKeys.add(key);
    targetRepos.push({ slug, key });
  }
  const safeLimit = Math.max(1, Math.min(500, Number(limit) || CLOUD_MEMORY_LIMIT));
  const flightKey = `${resolvedEvoHome}|${targetRepos
    .map((r) => r.key)
    .sort()
    .join(",")}`;

  if (!force && cloudSyncInFlight.has(flightKey)) {
    return cloudSyncInFlight.get(flightKey);
  }

  // Serialize cache read/modify/write cycles per evoHome so concurrent repo syncs
  // and overlapping forced refreshes never overwrite each other's buckets.
  const prevQueue = cloudSyncQueueByEvoHome.get(resolvedEvoHome) || Promise.resolve();
  const runSync = async () => {
    const existing = readCachedCloudMemories({ evoHome: resolvedEvoHome }) || {
      version: 1,
      user: null,
      repositories: {},
    };
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    const userThrottleKey = `${resolvedEvoHome}|user`;
    const needUser = !shouldSkipBucketSync(existing.user, userThrottleKey, {
      force,
      ttlMs,
      failureBackoffMs,
      nowMs,
    });
    const reposToFetch = targetRepos.filter(
      (r) =>
        !shouldSkipBucketSync(existing.repositories?.[r.key], `${resolvedEvoHome}|repo:${r.key}`, {
          force,
          ttlMs,
          failureBackoffMs,
          nowMs,
        })
    );

    if (!needUser && reposToFetch.length === 0) {
      return {
        ok: Boolean(existing.user?.fetchedAt),
        skipped: true,
        changed: false,
        userSynced: Boolean(existing.user?.fetchedAt),
        fetchedAt: existing.user?.fetchedAt || "",
      };
    }

    if (typeof fetchImpl !== "function") {
      return { ok: false, skipped: true, changed: false, userSynced: Boolean(existing.user?.fetchedAt) };
    }

    const authToken = await resolveGitHubAuthToken({ token, getAuthToken });
    if (!authToken) {
      if (needUser) cloudSyncLastAttempt.set(userThrottleKey, nowMs);
      for (const r of reposToFetch) {
        cloudSyncLastAttempt.set(`${resolvedEvoHome}|repo:${r.key}`, nowMs);
      }
      return {
        ok: false,
        unavailable: true,
        changed: false,
        userSynced: Boolean(existing.user?.fetchedAt),
        fetchedAt: existing.user?.fetchedAt || "",
      };
    }

    const cleanBase = String(baseUrl || COPILOT_CLOUD_MEMORY_BASE_URL).replace(/\/+$/, "");
    let changed = false;
    let shouldWriteCache = false;
    const nextCache = {
      version: 1,
      user: existing.user ? { ...existing.user } : null,
      repositories: { ...(existing.repositories || {}) },
    };

    const fetchJobs = [];
    if (needUser) {
      cloudSyncLastAttempt.set(userThrottleKey, nowMs);
      fetchJobs.push({ kind: "user", url: `${cleanBase}/user/recent?limit=${safeLimit}` });
    }
    for (const r of reposToFetch) {
      cloudSyncLastAttempt.set(`${resolvedEvoHome}|repo:${r.key}`, nowMs);
      const [owner, repoName] = r.slug.split("/");
      fetchJobs.push({
        kind: "repository",
        repo: r,
        url: `${cleanBase}/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/recent?limit=${safeLimit}`,
      });
    }

    const fetchResults = await runWithConcurrency(fetchJobs, CLOUD_SYNC_CONCURRENCY, async (job) => ({
      job,
      res: await fetchCloudMemoryList(job.url, {
        token: authToken,
        fetchImpl,
        timeoutMs,
        signal,
      }),
    }));

    for (const { job, res } of fetchResults) {
      if (job.kind === "user") {
        if (res.ok) {
          const prevMemories = existing.user?.memories || [];
          const firstSeenLookup = buildFirstSeenLookup(prevMemories);
          const normalized = res.items
            .map((item) =>
              normalizeCloudMemoryItem(item, {
                scope: "user",
                existingFirstSeenByKey: firstSeenLookup,
                nowIso,
              })
            )
            .filter(Boolean);
          const bucketChanged =
            !existing.user?.fetchedAt ||
            cloudBucketFingerprint(prevMemories) !== cloudBucketFingerprint(normalized);
          if (bucketChanged) changed = true;
          // Always persist fetchedAt and limit so reconciliation advances past deleted local saves.
          shouldWriteCache = true;
          nextCache.user = {
            fetchedAt: nowIso,
            lastFailedAt: "",
            limit: safeLimit,
            memories: normalized,
          };
        } else {
          shouldWriteCache = true;
          nextCache.user = {
            fetchedAt: existing.user?.fetchedAt || "",
            lastFailedAt: nowIso,
            limit: existing.user?.limit || safeLimit,
            memories: existing.user?.memories || [],
          };
        }
      } else {
        const { slug, key } = job.repo;
        const prevRepoBucket = existing.repositories?.[key] || null;
        if (res.ok) {
          const prevMemories = prevRepoBucket?.memories || [];
          const firstSeenLookup = buildFirstSeenLookup(prevMemories);
          const normalized = res.items
            .map((item) =>
              normalizeCloudMemoryItem(item, {
                scope: "repository",
                repository: slug,
                existingFirstSeenByKey: firstSeenLookup,
                nowIso,
              })
            )
            .filter(Boolean);
          const bucketChanged =
            !prevRepoBucket?.fetchedAt ||
            cloudBucketFingerprint(prevMemories) !== cloudBucketFingerprint(normalized);
          if (bucketChanged) changed = true;
          // Always persist fetchedAt and limit so reconciliation advances past deleted local saves.
          shouldWriteCache = true;
          nextCache.repositories[key] = {
            repository: slug,
            fetchedAt: nowIso,
            lastFailedAt: "",
            limit: safeLimit,
            memories: normalized,
          };
        } else {
          shouldWriteCache = true;
          nextCache.repositories[key] = {
            repository: slug,
            fetchedAt: prevRepoBucket?.fetchedAt || "",
            lastFailedAt: nowIso,
            limit: prevRepoBucket?.limit || safeLimit,
            memories: prevRepoBucket?.memories || [],
          };
        }
      }
    }

    if (shouldWriteCache) {
      try {
        writeJson(cachePath, nextCache);
      } catch {
        // Ignore read-only cache directory errors.
      }
    }

    const syncedRepos = Object.values(nextCache.repositories || {})
      .filter((b) => Boolean(b?.fetchedAt))
      .map((b) => b.repository)
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b));

    return {
      ok: Boolean(nextCache.user?.fetchedAt || syncedRepos.length > 0),
      changed,
      userSynced: Boolean(nextCache.user?.fetchedAt),
      fetchedAt: nextCache.user?.fetchedAt || "",
      userCount: nextCache.user?.memories?.length || 0,
      syncedRepos,
    };
  };

  const task = prevQueue.catch(() => {}).then(runSync);
  const queueTail = task.catch(() => {});
  cloudSyncQueueByEvoHome.set(resolvedEvoHome, queueTail);
  if (!force) {
    cloudSyncInFlight.set(flightKey, task);
  }
  try {
    return await task;
  } finally {
    if (cloudSyncInFlight.get(flightKey) === task) {
      cloudSyncInFlight.delete(flightKey);
    }
    if (cloudSyncQueueByEvoHome.get(resolvedEvoHome) === queueTail) {
      cloudSyncQueueByEvoHome.delete(resolvedEvoHome);
    }
  }
}

function reconcileCloudIntoMap(byKey, cloudCache, latestUserSnapshot = null) {
  if (!cloudCache || typeof cloudCache !== "object") {
    return { userSynced: false, userFetchedAt: "", syncedRepos: [], repoFetchedAt: {} };
  }

  const applyBucket = (bucket, { scope, repository = null }) => {
    if (!bucket?.fetchedAt || !Array.isArray(bucket.memories)) return false;
    const repoLower = scope === "repository" ? String(repository || "").toLowerCase() : "";
    const liveFactKeys = new Set();

    for (let idx = 0; idx < bucket.memories.length; idx += 1) {
      const cm = bucket.memories[idx];
      const fact = decodeHtmlEntities(String(cm?.fact || "").trim());
      const factKey = normalizeFactKey(fact);
      if (!factKey) continue;
      liveFactKeys.add(factKey);

      const key = `${scope}|${repoLower}|${factKey}`;
      const existing = byKey.get(key);
      const cloudCitations = normalizeCloudCitations(cm.citations);
      const cloudReason = decodeHtmlEntities(String(cm.reason || "").trim());
      const cloudSubject = decodeHtmlEntities(String(cm.subject || "").trim()) || "general";
      const cloudId = String(cm.cloudId || cm.id || "").trim();
      const cloudSessionId = String(cm.interactionId || cm.source?.interactionId || "").trim();
      const stableTs = String(cm.firstSeenAt || bucket.fetchedAt || "");

      if (existing) {
        if (cloudId) existing.cloudId = cloudId;
        if (!Number.isInteger(existing.cloudRank) || idx < existing.cloudRank) existing.cloudRank = idx;
        if (!existing.sources.includes("cloud")) existing.sources.unshift("cloud");
        if (cloudSubject) existing.subject = cloudSubject;
        if (cloudCitations) existing.citations = cloudCitations;
        if (cloudReason) existing.reason = cloudReason;
        if (cloudSessionId && !existing.sessionIds.includes(cloudSessionId) && existing.sessionIds.length < 10) {
          existing.sessionIds.push(cloudSessionId);
        }
      } else {
        byKey.set(key, {
          id: makeObservedMemoryId({ scope, repository, fact }),
          ...(cloudId ? { cloudId } : {}),
          cloudRank: idx,
          scope,
          repository: scope === "repository" ? repository || null : null,
          userHandle: null,
          subject: cloudSubject,
          fact,
          citations: cloudCitations,
          reason: cloudReason,
          sources: ["cloud"],
          firstSeenAt: stableTs,
          lastSeenAt: stableTs,
          seenCount: 1,
          observedUpvotes: 0,
          observedDownvotes: 0,
          lastVotedAt: "",
          sessionIds: cloudSessionId ? [cloudSessionId] : [],
          recentActivity: [],
        });
      }
    }

    // Only prune stale local-only records when the cloud response was not capped by limit.
    const bucketLimit = Number(bucket.limit) || CLOUD_MEMORY_LIMIT;
    if (bucket.memories.length < bucketLimit) {
      for (const [key, record] of byKey.entries()) {
        if (record.scope !== scope) continue;
        if (scope === "repository" && String(record.repository || "").toLowerCase() !== repoLower) continue;
        const factKey = normalizeFactKey(record.fact);
        if (liveFactKeys.has(factKey)) continue;
        // Preserve any local observation (store_memory or newer <memories> snapshot) newer than the cached cloud fetch.
        const observedAfterFetch =
          Boolean(record.lastSeenAt) && compareIsoTimestamps(record.lastSeenAt, bucket.fetchedAt) > 0;
        if (!observedAfterFetch) {
          byKey.delete(key);
        }
      }
    }

    return true;
  };

  const userCloudFirstSeenByFact = new Map();
  if (Array.isArray(cloudCache.user?.memories)) {
    for (const cm of cloudCache.user.memories) {
      const fk = normalizeFactKey(cm?.fact || "");
      const ts = String(cm?.firstSeenAt || cloudCache.user?.fetchedAt || "");
      if (fk && ts) {
        const prev = userCloudFirstSeenByFact.get(fk);
        if (!prev || compareIsoTimestamps(ts, prev) > 0) {
          userCloudFirstSeenByFact.set(fk, ts);
        }
      }
    }
  }

  const userSynced = applyBucket(cloudCache.user, { scope: "user" });
  // GitHub's /user/recent endpoint can still return user memories soft-deleted in settings,
  // whereas Copilot's injected <memories> snapshot excludes them immediately. When the newest
  // local user snapshot is uncapped (< USER_SNAPSHOT_PRUNE_CAP raw items), prune user records
  // that already existed at or before that snapshot and were omitted from it.
  const snapshotItemCount = Number.isFinite(latestUserSnapshot?.count)
    ? latestUserSnapshot.count
    : Array.isArray(latestUserSnapshot?.facts)
      ? latestUserSnapshot.facts.length
      : Infinity;
  if (
    userSynced &&
    latestUserSnapshot?.ts &&
    !latestUserSnapshot.incomplete &&
    Array.isArray(latestUserSnapshot.facts) &&
    snapshotItemCount < USER_SNAPSHOT_PRUNE_CAP
  ) {
    const snapshotFacts = new Set(latestUserSnapshot.facts);
    for (const [key, record] of byKey.entries()) {
      if (record.scope !== "user") continue;
      const fk = normalizeFactKey(record.fact);
      if (snapshotFacts.has(fk)) continue;
      const seenAtOrBeforeSnapshot =
        Boolean(record.firstSeenAt) && compareIsoTimestamps(record.firstSeenAt, latestUserSnapshot.ts) <= 0;
      const updatedAfterSnapshot =
        Boolean(record.lastSeenAt) && compareIsoTimestamps(record.lastSeenAt, latestUserSnapshot.ts) > 0;
      const cloudFirstSeenAt = userCloudFirstSeenByFact.get(fk) || "";
      const cloudObservedAfterSnapshot =
        Boolean(cloudFirstSeenAt) && compareIsoTimestamps(cloudFirstSeenAt, latestUserSnapshot.ts) > 0;
      if (seenAtOrBeforeSnapshot && !updatedAfterSnapshot && !cloudObservedAfterSnapshot) {
        byKey.delete(key);
      }
    }
  }
  const syncedRepos = [];
  const repoFetchedAt = {};
  for (const [repoKey, repoBucket] of Object.entries(cloudCache.repositories || {})) {
    const repoName = normalizeRepoSlug(repoBucket?.repository || repoKey);
    if (!repoName) continue;
    if (applyBucket(repoBucket, { scope: "repository", repository: repoName })) {
      syncedRepos.push(repoName);
      repoFetchedAt[repoName.toLowerCase()] = String(repoBucket.fetchedAt || "");
    }
  }
  syncedRepos.sort((a, b) => a.localeCompare(b));

  return {
    userSynced,
    userFetchedAt: userSynced ? String(cloudCache.user.fetchedAt || "") : "",
    syncedRepos,
    repoFetchedAt,
  };
}

export function observeCopilotMemories({
  sessionStateDir,
  copilotHome,
  evoHome,
  cloudCache,
  scope = "all",
  repository = "",
  includeUserWithRepo = false,
  query = "",
  maxSessions = 200,
  days = 0,
} = {}) {
  const resolvedDir = getSessionStateDir(sessionStateDir, copilotHome);
  // Keep isolated tests using only sessionStateDir free of the host's ~/.copilot/evo/ cache.
  const resolvedCloudCache =
    cloudCache !== undefined
      ? cloudCache
      : evoHome || copilotHome || !sessionStateDir
        ? readCachedCloudMemories({ evoHome, copilotHome })
        : null;
  const baseMeta = {
    sessionStateDir: resolvedDir,
    settingsUrl: COPILOT_MEMORY_SETTINGS_URL,
    docsUrl: COPILOT_MEMORY_DOCS_URL,
    caveat: OBSERVER_CAVEAT,
    cloud: { userSynced: false, userFetchedAt: "", syncedRepos: [], repoFetchedAt: {} },
  };

  if (!fs.existsSync(resolvedDir)) {
    if (!resolvedCloudCache?.user?.fetchedAt && !Object.keys(resolvedCloudCache?.repositories || {}).length) {
      return {
        ok: true,
        memories: [],
        counts: { total: 0, user: 0, repository: 0 },
        repositories: [],
        sessionsScanned: 0,
        sessionsWithMemories: 0,
        parseWarnings: 0,
        ...baseMeta,
      };
    }
  }

  let dirEntries = [];
  if (fs.existsSync(resolvedDir)) {
    try {
      dirEntries = fs.readdirSync(resolvedDir, { withFileTypes: true }).filter((d) => d.isDirectory());
    } catch (err) {
      return {
        ok: false,
        error: `Failed to read session-state directory: ${err.message}`,
        memories: [],
        counts: { total: 0, user: 0, repository: 0 },
        repositories: [],
        sessionsScanned: 0,
        sessionsWithMemories: 0,
        parseWarnings: 0,
        ...baseMeta,
      };
    }
  }

  const cutoffMs = Number(days) > 0 ? Date.now() - Number(days) * 86400000 : 0;
  const sessionCandidates = [];

  for (const dir of dirEntries) {
    const dirPath = path.join(resolvedDir, dir.name);
    const eventsPath = path.join(dirPath, "events.jsonl");
    try {
      const stat = fs.statSync(eventsPath);
      if (cutoffMs && stat.mtimeMs < cutoffMs) continue;
      sessionCandidates.push({
        id: dir.name,
        dirPath,
        eventsPath,
        wsPath: path.join(dirPath, "workspace.yaml"),
        mtimeMs: stat.mtimeMs,
        size: stat.size,
      });
    } catch {
      // Ignore sessions without events.jsonl or unreadable folders.
    }
  }

  sessionCandidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const cappedSessions = maxSessions > 0 ? sessionCandidates.slice(0, maxSessions) : sessionCandidates;

  const allRawEntries = [];
  const allRawVotes = [];
  const cwdRepoCache = new Map();
  let latestUserSnapshot = null;
  let sessionsWithMemories = 0;
  let totalWarnings = 0;

  for (const session of cappedSessions) {
    const cached = sessionParseCache.get(session.eventsPath);
    let parsed;
    if (cached && cached.mtimeMs === session.mtimeMs && cached.size === session.size) {
      parsed = cached;
    } else {
      let wsRepo = "";
      let wsCwd = "";
      let wsName = "";
      if (fs.existsSync(session.wsPath)) {
        try {
          const ws = parseSimpleYamlMap(fs.readFileSync(session.wsPath, "utf8"));
          wsRepo = normalizeRepoSlug(ws.repository || "");
          wsCwd = ws.cwd || ws.git_root || "";
          wsName = String(ws.name || ws.summary || "").trim();
        } catch {
          // Ignore unreadable workspace.yaml.
        }
      }

      const result = parseSessionEventsFile(session.eventsPath, {
        sessionId: session.id,
        sessionName: wsName,
        workspaceRepository: wsRepo,
        fallbackTimestamp: new Date(session.mtimeMs).toISOString(),
      });

      // Lazily resolve repo via git only when a repo-scoped entry or vote still lacks a repository slug.
      const needsRepoLookup =
        !wsRepo &&
        wsCwd &&
        (result.entries.some((e) => e.scope === "repository" && !e.repository) ||
          result.votes.some((v) => v.scope !== "user" && !v.repository));
      if (needsRepoLookup) {
        if (!cwdRepoCache.has(wsCwd)) {
          cwdRepoCache.set(wsCwd, detectRepoSlug(wsCwd));
        }
        const detected = cwdRepoCache.get(wsCwd);
        if (detected) {
          for (const entry of result.entries) {
            if (entry.scope === "repository" && !entry.repository) {
              entry.repository = detected;
            }
            if (!entry.sessionRepository) {
              entry.sessionRepository = detected;
            }
          }
          for (const vote of result.votes) {
            if (vote.scope !== "user" && !vote.repository) {
              vote.repository = detected;
            }
            if (!vote.sessionRepository) {
              vote.sessionRepository = detected;
            }
          }
        }
      }

      parsed = {
        mtimeMs: session.mtimeMs,
        size: session.size,
        entries: result.entries,
        votes: result.votes,
        latestUserSnapshot: result.latestUserSnapshot || null,
        parseWarnings: result.parseWarnings,
      };
      if (sessionParseCache.size >= 500) {
        sessionParseCache.clear();
      }
      sessionParseCache.set(session.eventsPath, parsed);
    }

    totalWarnings += parsed.parseWarnings;
    if (parsed.entries.length) {
      sessionsWithMemories += 1;
      allRawEntries.push(...parsed.entries);
    }
    if (parsed.votes.length) {
      allRawVotes.push(...parsed.votes);
    }
    if (
      parsed.latestUserSnapshot?.ts &&
      (!latestUserSnapshot || compareIsoTimestamps(parsed.latestUserSnapshot.ts, latestUserSnapshot.ts) > 0)
    ) {
      latestUserSnapshot = parsed.latestUserSnapshot;
    }
  }

  const { memories: merged, cloud } = mergeObservedEntries(
    allRawEntries,
    allRawVotes,
    resolvedCloudCache,
    latestUserSnapshot
  );

  const allRepos = Array.from(
    new Set(merged.filter((m) => m.scope === "repository" && m.repository).map((m) => m.repository))
  ).sort((a, b) => a.localeCompare(b));

  const normalizedScopeFilter = String(scope || "all").trim().toLowerCase();
  const normalizedRepoFilter = normalizeRepoSlug(repository) || String(repository || "").trim();
  const repoFilterLower = normalizedRepoFilter.toLowerCase();
  const queryLower = String(query || "").trim().toLowerCase();

  const filtered = merged.filter((item) => {
    if (normalizedScopeFilter === "user" && item.scope !== "user") return false;
    if (normalizedScopeFilter === "repository" && item.scope !== "repository") return false;

    if (repoFilterLower) {
      if (item.scope === "user") {
        if (!includeUserWithRepo) return false;
      } else {
        const repoLower = String(item.repository || "").toLowerCase();
        if (!repoLower || (repoLower !== repoFilterLower && !repoLower.includes(repoFilterLower))) {
          return false;
        }
      }
    }

    if (queryLower) {
      const haystack = [item.subject, item.fact, item.citations, item.reason, item.repository || ""]
        .join("\n")
        .toLowerCase();
      if (!haystack.includes(queryLower)) return false;
    }

    return true;
  });

  filtered.sort((a, b) => {
    const timeDiff = compareIsoTimestamps(b.lastSeenAt, a.lastSeenAt);
    if (timeDiff !== 0) return timeDiff;
    const rankA = Number.isInteger(a.cloudRank) ? a.cloudRank : Number.MAX_SAFE_INTEGER;
    const rankB = Number.isInteger(b.cloudRank) ? b.cloudRank : Number.MAX_SAFE_INTEGER;
    if (rankA !== rankB) return rankA - rankB;
    if (a.scope !== b.scope) return a.scope === "user" ? -1 : 1;
    return a.subject.localeCompare(b.subject);
  });

  const userCount = filtered.filter((m) => m.scope === "user").length;
  const repoCount = filtered.filter((m) => m.scope === "repository").length;

  return {
    ok: true,
    memories: filtered,
    counts: { total: filtered.length, user: userCount, repository: repoCount },
    repositories: allRepos,
    sessionsScanned: cappedSessions.length,
    sessionsWithMemories,
    parseWarnings: totalWarnings,
    ...baseMeta,
    caveat: cloud.userSynced ? OBSERVER_CAVEAT_CLOUD : OBSERVER_CAVEAT,
    cloud,
  };
}

export function findObservedMemoryById(id, options = {}) {
  const targetId = String(id || "").trim();
  if (!targetId) return null;
  const observed = observeCopilotMemories({ ...options, scope: "all", repository: "", query: "" });
  if (!observed.ok) return null;
  return observed.memories.find((m) => m.id === targetId) || null;
}

// Resolve a vote_memory call to its canonical observed memory ID and scope,
// matching scope-less votes with the same fact/repository rules as observeCopilotMemories.
export function resolveObservedMemoryForVote({
  sessionStateDir,
  copilotHome,
  evoHome,
  scope = "",
  repository = "",
  fact = "",
} = {}) {
  const cleanFact = String(fact || "").trim();
  if (!cleanFact) return null;

  const rawScope = String(scope || "").trim().toLowerCase();
  const explicitScope =
    rawScope === "repository" || rawScope === "repo"
      ? "repository"
      : rawScope === "user"
        ? "user"
        : "";
  const normalizedRepo = normalizeRepoSlug(repository || "") || null;

  if (explicitScope === "user") {
    return {
      memoryId: makeObservedMemoryId({ scope: "user", repository: null, fact: cleanFact }),
      scope: "user",
      repository: null,
    };
  }
  if (explicitScope === "repository" && normalizedRepo) {
    return {
      memoryId: makeObservedMemoryId({ scope: "repository", repository: normalizedRepo, fact: cleanFact }),
      scope: "repository",
      repository: normalizedRepo,
    };
  }

  // Scope-less vote or repository vote with no detectable repo: match observed memories by
  // normalized fact key and skip unresolved or ambiguous matches instead of hashing a null repo.
  const observed = observeCopilotMemories({
    sessionStateDir,
    copilotHome,
    evoHome,
    scope: explicitScope === "repository" ? "repository" : "all",
    repository: "",
    query: "",
  });
  if (!observed.ok) return null;

  const factKey = normalizeFactKey(cleanFact);
  const candidates = observed.memories.filter((m) => normalizeFactKey(m.fact) === factKey);
  if (candidates.length === 1) {
    const match = candidates[0];
    return { memoryId: match.id, scope: match.scope, repository: match.repository || null };
  }
  if (candidates.length > 1 && normalizedRepo) {
    const repoMatches = candidates.filter(
      (m) => m.scope === "repository" && String(m.repository || "").toLowerCase() === normalizedRepo.toLowerCase()
    );
    if (repoMatches.length === 1) {
      const match = repoMatches[0];
      return { memoryId: match.id, scope: match.scope, repository: match.repository || null };
    }
  }
  return null;
}

export function createTurnMemoryTracker() {
  let turnSaves = [];
  const seenKeys = new Set();

  return {
    recordConfirmedSave({
      scope,
      repository = null,
      subject = "",
      fact = "",
      reason = "",
      citations = "",
      timestamp = new Date().toISOString(),
    } = {}) {
      const normalizedScope = normalizeScopeArg(scope);
      const cleanFact = decodeHtmlEntities(String(fact || "").trim());
      if (!normalizedScope || !cleanFact) return null;

      const cleanRepo = normalizedScope === "repository" ? normalizeRepoSlug(repository || "") || null : null;
      const dedupeKey = `${normalizedScope}|${(cleanRepo || "").toLowerCase()}|${normalizeFactKey(cleanFact)}`;
      if (seenKeys.has(dedupeKey)) return null;
      seenKeys.add(dedupeKey);

      const record = {
        id: makeObservedMemoryId({ scope: normalizedScope, repository: cleanRepo, fact: cleanFact }),
        scope: normalizedScope,
        repository: cleanRepo,
        subject: decodeHtmlEntities(String(subject || "").trim()) || "general",
        fact: cleanFact,
        reason: decodeHtmlEntities(String(reason || "").trim()),
        citations: decodeHtmlEntities(String(citations || "").trim()),
        observedAt: timestamp,
      };
      turnSaves.push(record);
      return record;
    },

    getPendingCount() {
      return turnSaves.length;
    },

    flushTurnSaves() {
      if (!turnSaves.length) return null;
      const saves = turnSaves;
      turnSaves = [];
      seenKeys.clear();
      const count = saves.length;
      const summaryText = `Copilot saved ${count} ${count === 1 ? "memory" : "memories"} · Review`;
      return { count, saves, summaryText };
    },

    reset() {
      turnSaves = [];
      seenKeys.clear();
    },
  };
}
