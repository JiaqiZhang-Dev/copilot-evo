import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  decodeHtmlEntities,
  detectRepoSlug,
  getSessionStateDir,
  normalizeRepoSlug,
  parseSimpleYamlMap,
} from "./common.mjs";

export const COPILOT_MEMORY_SETTINGS_URL = "https://github.com/settings/copilot/memory";
export const COPILOT_MEMORY_DOCS_URL =
  "https://docs.github.com/en/copilot/how-tos/use-copilot-agents/copilot-memory/manage-for-yourself";

export const OBSERVER_CAVEAT =
  "Observed from local Copilot session logs (injected <memories> snapshots, confirmed store_memory saves, and locally observed vote_memory calls). Unvisited repositories may be absent, snapshots are capped per session, observed vote counts exclude cloud or teammate votes, and memories deleted on GitHub.com can linger in older local logs. Manage or delete memories in GitHub Copilot Memory settings.";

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

export function parseMemoriesXmlBlock(
  rawContent,
  { observedAt = "", sessionId = "", fallbackRepository = "" } = {}
) {
  const text = String(rawContent || "");
  if (!text.includes("<memories>")) return [];

  const results = [];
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
        currentEntry = null;
        activeField = null;
        return;
      }
      const repository =
        currentSection.scope === "repository"
          ? currentSection.repository || normalizeRepoSlug(fallbackRepository) || null
          : null;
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

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) {
        activeField = null;
        continue;
      }

      const heading = parseSectionHeading(line);
      if (heading) {
        flushEntry();
        currentSection = heading;
        continue;
      }

      if (!currentSection) continue;

      const subjectMatch = line.match(/^\*\*([^*]+)\*\*$/);
      if (subjectMatch) {
        flushEntry();
        currentEntry = { subject: subjectMatch[1].trim(), fact: "", citations: "" };
        activeField = null;
        continue;
      }

      const factMatch = line.match(/^-\s*Fact:\s*(.+)$/i);
      if (factMatch) {
        if (!currentEntry) {
          currentEntry = { subject: "general", fact: "", citations: "" };
        }
        currentEntry.fact = factMatch[1].trim();
        activeField = "fact";
        continue;
      }

      const citationsMatch = line.match(/^-\s*Citations:\s*(.+)$/i);
      if (citationsMatch) {
        if (!currentEntry) {
          currentEntry = { subject: "general", fact: "", citations: "" };
        }
        currentEntry.citations = citationsMatch[1].trim();
        activeField = "citations";
        continue;
      }

      // Stop entry continuation if trailing narrative text starts outside list fields.
      if (currentEntry && activeField && !line.startsWith("## ") && !line.startsWith("- ")) {
        currentEntry[activeField] = `${currentEntry[activeField]} ${line}`.trim();
      } else {
        activeField = null;
      }
    }

    flushEntry();
  }

  return results;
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
  let parseWarnings = 0;

  if (!eventsPath || !fs.existsSync(eventsPath)) {
    return { entries, votes, parseWarnings };
  }

  let content = "";
  try {
    content = fs.readFileSync(eventsPath, "utf8");
  } catch {
    return { entries, votes, parseWarnings: 1 };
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
    return { entries, votes, parseWarnings };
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

    if (ev?.type === "system.message" && typeof ev?.data?.content === "string" && ev.data.content.includes("<memories>")) {
      const parsed = parseMemoriesXmlBlock(ev.data.content, {
        observedAt: evTs,
        sessionId,
        fallbackRepository: normalizedWsRepo,
      });
      for (const item of parsed) {
        if (item.scope === "repository" && item.repository) {
          lastSnapshotRepo = item.repository;
        }
        item.sessionName = sessionName || "";
        item.sessionRepository = normalizedWsRepo || item.repository || "";
        entries.push(item);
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

  return { entries, votes, parseWarnings };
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

function mergeObservedEntries(rawEntries, rawVotes = []) {
  const byKey = new Map();
  const byFactKey = new Map();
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
      if (!byFactKey.has(factKey)) byFactKey.set(factKey, []);
      byFactKey.get(factKey).push(record);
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

  return results;
}

const sessionParseCache = new Map();

export function clearMemoryObserverCache() {
  sessionParseCache.clear();
}

export function observeCopilotMemories({
  sessionStateDir,
  copilotHome,
  scope = "all",
  repository = "",
  includeUserWithRepo = false,
  query = "",
  maxSessions = 200,
  days = 0,
} = {}) {
  const resolvedDir = getSessionStateDir(sessionStateDir, copilotHome);
  const baseMeta = {
    sessionStateDir: resolvedDir,
    settingsUrl: COPILOT_MEMORY_SETTINGS_URL,
    docsUrl: COPILOT_MEMORY_DOCS_URL,
    caveat: OBSERVER_CAVEAT,
  };

  if (!fs.existsSync(resolvedDir)) {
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

  let dirEntries;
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
  }

  const merged = mergeObservedEntries(allRawEntries, allRawVotes);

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
