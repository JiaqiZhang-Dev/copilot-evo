import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  detectRepoSlug,
  getEvoHome,
  getSessionStateDir,
  normalizeRepoSlug,
  parseSimpleYamlMap,
  readJsonSafe,
  runExecFile,
  writeJson,
} from "./common.mjs";
import { fullLeakCheck } from "./sanitize.mjs";

const RUNTIME_WRAPPER_TAGS = [
  "copilot_tauri_workspace",
  "current_datetime",
  "canvas-context",
  "system_reminder",
  "system_notification",
  "app_user_message_source_json",
  "workspace_context",
  "environment_context",
  "attached_files",
  "invoked_skills",
  "memories",
  "session_context",
];

const CLOSED_RUNTIME_TAG_RE = new RegExp(
  `<(${RUNTIME_WRAPPER_TAGS.join("|")})(?:\\s[^>]*)?>[\\s\\S]*?<\\/\\1>`,
  "gi"
);
const UNCLOSED_RUNTIME_TAG_RE = new RegExp(
  `<(${RUNTIME_WRAPPER_TAGS.join("|")})(?:\\s[^>]*)?>[\\s\\S]*$`,
  "gi"
);
const RUNTIME_FOOTER_RE = /This reference identifies this direct user message\.[\s\S]*$/i;

export const STRATEGY_CUE_RE =
  /(?:记住|以后|下次|踩坑|经验|策略|规范|沉淀|固化|避免|总是|不要再|应该|记得|\b(?:always|never|remember|pitfall|workaround|lesson|best practice|convention|we should|make sure to|don't forget to|prefer)\b)/i;
export const CORRECTION_CUE_RE =
  /(?:不对|没用|无效|还是报错|不行|别这么做|错了|过时|不生效|没生效|漏了|\b(?:wrong|didn't work|did not work|doesn't work|not working|still failing|broken|instead of|don't do)\b)/i;

const TRIVIAL_TOOL_FAILURE_RE = {
  create: /(?:already exists|parent directory .* does not exist|does not exist)/i,
  edit: /(?:old_str not found|multiple matches found|does not exist|no match found)/i,
  view: /(?:does not exist|no such file|not found|is a directory)/i,
};

const FILE_CITATION_RE = /^([^\s:][^:]*\.[a-zA-Z0-9_-]{1,12}):(\d+)(?:-(\d+))?$/;

export const DREAMING_NOTE =
  "Where GitHub Copilot Dreaming is enabled, teams can use Copilot Dreaming instead of Evo session mining; Evo's local user graduation and shared guidance remain complementary.";

export function stripRuntimePromptMetadata(rawPrompt) {
  let text = String(rawPrompt || "");
  if (!text) return "";
  text = text.replace(CLOSED_RUNTIME_TAG_RE, " ");
  text = text.replace(UNCLOSED_RUNTIME_TAG_RE, " ");
  text = text.replace(RUNTIME_FOOTER_RE, " ");
  text = text.replace(/^(?:\s*\[\[[A-Z0-9_-]+\]\]\s*)+/g, "");
  return text.replace(/\s+/g, " ").trim();
}

function mineStatePath(evoHome) {
  return path.join(evoHome, "mine-state.json");
}

export function loadMineState(evoHome) {
  const loaded = readJsonSafe(mineStatePath(evoHome), null);
  return {
    version: 1,
    sessions:
      loaded && loaded.sessions && typeof loaded.sessions === "object" && !Array.isArray(loaded.sessions)
        ? loaded.sessions
        : {},
    importedExternalIds:
      loaded &&
      loaded.importedExternalIds &&
      typeof loaded.importedExternalIds === "object" &&
      !Array.isArray(loaded.importedExternalIds)
        ? loaded.importedExternalIds
        : {},
  };
}

function saveMineState(evoHome, state) {
  const sessionEntries = Object.entries(state.sessions || {})
    .sort((a, b) => Date.parse(b[1]?.minedAt || 0) - Date.parse(a[1]?.minedAt || 0))
    .slice(0, 1000);
  const importedEntries = Object.entries(state.importedExternalIds || {})
    .sort((a, b) => Date.parse(b[1]?.importedAt || 0) - Date.parse(a[1]?.importedAt || 0))
    .slice(0, 2000);
  const next = {
    version: 1,
    sessions: Object.fromEntries(sessionEntries),
    importedExternalIds: Object.fromEntries(importedEntries),
  };
  writeJson(mineStatePath(evoHome), next);
  return next;
}

export function markSessionsMined(evoHome, entries = []) {
  const resolvedEvoHome = getEvoHome(evoHome);
  const list = Array.isArray(entries) ? entries : [];
  if (!list.length) return { ok: true, marked: 0, ids: [] };

  const state = loadMineState(resolvedEvoHome);
  const nowIso = new Date().toISOString();
  const ids = [];

  for (const item of list) {
    const id = typeof item === "string" ? item.trim() : String(item?.sessionId || item?.id || "").trim();
    if (!id) continue;
    ids.push(id);
    const prev = state.sessions[id] || {};
    if (typeof item === "string") {
      state.sessions[id] = {
        ...prev,
        minedAt: nowIso,
        lastTimestamp: prev.lastTimestamp || nowIso,
        turnOffset: Number(prev.turnOffset || 0),
        mtimeMs: Number(prev.mtimeMs || Date.now()),
        sizeBytes: Number(prev.sizeBytes || 0),
      };
    } else {
      const repo = item.repository || prev.repository || "";
      state.sessions[id] = {
        minedAt: nowIso,
        lastTimestamp: item.lastTimestamp || prev.lastTimestamp || nowIso,
        turnOffset: Math.max(Number(prev.turnOffset || 0), Number(item.turnOffset || 0)),
        mtimeMs: Number(item.mtimeMs ?? prev.mtimeMs ?? Date.now()),
        sizeBytes: Number(item.sizeBytes ?? prev.sizeBytes ?? 0),
        latestCheckpoint: item.latestCheckpoint || prev.latestCheckpoint || "",
        ...(repo ? { repository: repo } : {}),
      };
    }
  }

  saveMineState(resolvedEvoHome, state);
  return { ok: true, marked: ids.length, ids };
}

export function isTrivialToolFailure(toolName, text) {
  const re = TRIVIAL_TOOL_FAILURE_RE[String(toolName || "").toLowerCase()];
  return Boolean(re && re.test(String(text || "")));
}

const _userTurnCountCache = new Map();
const MAX_USER_TURN_CACHE_ENTRIES = 2000;
const FAST_PEEK_BYTES = 65536;

function countUserMessagesInText(text, stopAt = Infinity) {
  let turns = 0;
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    if (!line || !line.includes("user.message")) continue;
    try {
      const parsed = JSON.parse(line);
      if (parsed?.type === "user.message") {
        turns++;
        if (turns >= stopAt) return turns;
      }
    } catch {
      // Ignore malformed or truncated boundary lines
    }
  }
  return turns;
}

function hasEnoughUserTurns(eventsPath, stat, minTurns) {
  const cached = _userTurnCountCache.get(eventsPath);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.sizeBytes === stat.size) {
    if (cached.turns >= minTurns) return true;
    if (cached.exact) return false;
  }

  // Fast path: when we only need to know if >= 1 user turn exists in a large log, peek the head first.
  if (minTurns === 1 && stat.size > FAST_PEEK_BYTES) {
    let fd;
    try {
      fd = fs.openSync(eventsPath, "r");
      const buf = Buffer.allocUnsafe(FAST_PEEK_BYTES);
      const bytesRead = fs.readSync(fd, buf, 0, FAST_PEEK_BYTES, 0);
      const head = buf.toString("utf8", 0, bytesRead);
      if (countUserMessagesInText(head, 1) >= 1) {
        if (_userTurnCountCache.size >= MAX_USER_TURN_CACHE_ENTRIES) {
          _userTurnCountCache.clear();
        }
        _userTurnCountCache.set(eventsPath, { mtimeMs: stat.mtimeMs, sizeBytes: stat.size, turns: 1, exact: false });
        return true;
      }
    } catch {
      return false;
    } finally {
      if (fd !== undefined) {
        try {
          fs.closeSync(fd);
        } catch {
          // ignore
        }
      }
    }
  }

  let turns = 0;
  try {
    const raw = fs.readFileSync(eventsPath, "utf8");
    turns = countUserMessagesInText(raw);
  } catch {
    return false;
  }

  if (_userTurnCountCache.size >= MAX_USER_TURN_CACHE_ENTRIES) {
    _userTurnCountCache.clear();
  }
  _userTurnCountCache.set(eventsPath, { mtimeMs: stat.mtimeMs, sizeBytes: stat.size, turns, exact: true });
  return turns >= minTurns;
}

function hasNewerCheckpoint(sessionDir, previousCheckpoint = "") {
  const cpDir = path.join(sessionDir, "checkpoints");
  if (!fs.existsSync(cpDir)) return false;
  try {
    const files = fs
      .readdirSync(cpDir)
      .filter((name) => name.endsWith(".md") && name.toLowerCase() !== "index.md");
    if (!files.length) return false;
    if (!previousCheckpoint) return true;
    return files.some((name) => name > previousCheckpoint);
  } catch {
    return false;
  }
}

export function countUnminedSessions({
  evoHome,
  sessionStateDir,
  days = 0,
} = {}) {
  const resolvedEvoHome = getEvoHome(evoHome);
  const resolvedSessionStateDir = getSessionStateDir(sessionStateDir);
  if (!fs.existsSync(resolvedSessionStateDir)) return 0;

  const state = loadMineState(resolvedEvoHome);
  const numericDays = Number(days) || 0;
  const cutoffMs = numericDays > 0 ? Date.now() - numericDays * 24 * 60 * 60 * 1000 : 0;
  let entries;
  try {
    entries = fs.readdirSync(resolvedSessionStateDir, { withFileTypes: true });
  } catch {
    return 0;
  }

  let count = 0;
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const sessionDir = path.join(resolvedSessionStateDir, entry.name);
    const eventsPath = path.join(sessionDir, "events.jsonl");
    let stat;
    try {
      stat = fs.statSync(eventsPath);
    } catch {
      continue;
    }
    if (!stat.isFile() || stat.size < 256 || stat.mtimeMs < cutoffMs) continue;
    const prev = state.sessions[entry.name];
    if (!prev) {
      if (hasEnoughUserTurns(eventsPath, stat, 1) || hasNewerCheckpoint(sessionDir, "")) {
        count++;
      }
      continue;
    }
    const prevSize = Number(prev.sizeBytes || 0);
    const changed = stat.size !== prevSize || stat.mtimeMs > Number(prev.mtimeMs || 0) + 1000;
    if (!changed) continue;
    const prevOffset = stat.size < prevSize ? 0 : Number(prev.turnOffset || 0);
    if (
      hasEnoughUserTurns(eventsPath, stat, prevOffset + 1) ||
      hasNewerCheckpoint(sessionDir, String(prev.latestCheckpoint || ""))
    ) {
      count++;
    }
  }
  return count;
}

function scanNewCheckpoints(sessionDir, previousCheckpoint = "", maxCheckpoints = 3) {
  const cpDir = path.join(sessionDir, "checkpoints");
  if (!fs.existsSync(cpDir)) return { checkpoints: [], latestCheckpoint: previousCheckpoint };
  try {
    const allFiles = fs
      .readdirSync(cpDir)
      .filter((name) => name.endsWith(".md") && name.toLowerCase() !== "index.md")
      .sort();
    const latestCheckpoint = allFiles.length ? allFiles[allFiles.length - 1] : previousCheckpoint;
    const unseen = previousCheckpoint
      ? allFiles.filter((name) => name > previousCheckpoint)
      : allFiles;
    const picked = unseen.slice(-maxCheckpoints).reverse();
    const checkpoints = [];
    for (const file of picked) {
      const content = fs.readFileSync(path.join(cpDir, file), "utf8");
      const overview = content.match(/<overview>([\s\S]*?)<\/overview>/i)?.[1]?.trim() || "";
      const technical = content.match(/<technical_details>([\s\S]*?)<\/technical_details>/i)?.[1]?.trim() || "";
      const excerpt = [overview || content.slice(0, 450).trim(), technical.slice(0, 350)]
        .filter(Boolean)
        .join(" | ")
        .replace(/\s+/g, " ")
        .slice(0, 700);
      if (excerpt) checkpoints.push({ file, excerpt });
    }
    return { checkpoints, latestCheckpoint };
  } catch {
    return { checkpoints: [], latestCheckpoint: previousCheckpoint };
  }
}

function scanIncrementalEvents(eventsPath, previousTurnOffset = 0, maxTurns = 8) {
  let raw = "";
  try {
    raw = fs.readFileSync(eventsPath, "utf8");
  } catch {
    return { totalTurns: 0, newTurnsScanned: 0, latestTimestamp: "", highSignalTurns: [] };
  }

  let turnIndex = 0;
  let newTurnsScanned = 0;
  let latestTimestamp = "";
  let lastPrompt = "";
  let lastFailedTool = null;
  const highSignalTurns = [];
  const startNamesByCallId = new Map();

  for (const line of raw.split(/\r?\n/)) {
    if (!line || line[0] !== "{") continue;
    let ev;
    try {
      ev = JSON.parse(line);
    } catch {
      continue;
    }
    const ts = typeof ev.timestamp === "string" ? ev.timestamp : "";
    if (ts && ts > latestTimestamp) latestTimestamp = ts;

    const type = String(ev.type || "");
    const data = ev.data || {};

    if (type === "user.message") {
      turnIndex++;
      if (turnIndex <= previousTurnOffset) continue;
      newTurnsScanned++;
      const cleaned = stripRuntimePromptMetadata(data.content || data.transformedContent || "");
      if (!cleaned || cleaned.startsWith("[copilot-evo")) continue;
      lastPrompt = cleaned;

      const reasons = [];
      if (STRATEGY_CUE_RE.test(cleaned)) reasons.push("workflow_rule");
      if (CORRECTION_CUE_RE.test(cleaned)) reasons.push("correction_or_pitfall");
      if (reasons.length > 0) {
        highSignalTurns.push({
          turnIndex,
          reason: reasons.join("+"),
          prompt: cleaned.slice(0, 300),
          timestamp: ts,
        });
      }
      continue;
    }

    if (turnIndex <= previousTurnOffset) continue;

    if (type === "tool.execution_start" && data.toolCallId && data.toolName) {
      startNamesByCallId.set(data.toolCallId, String(data.toolName));
    } else if (type === "tool.execution_complete") {
      const toolName = String(data.toolName || data.name || startNamesByCallId.get(data.toolCallId) || "");
      const success = data.success !== false;
      const resultText = String(data.result?.content || data.error?.message || "");
      if (!success && toolName && !isTrivialToolFailure(toolName, resultText)) {
        lastFailedTool = {
          toolName,
          turnIndex,
          error: resultText.replace(/\s+/g, " ").slice(0, 200),
        };
      } else if (success && lastFailedTool && toolName === lastFailedTool.toolName) {
        highSignalTurns.push({
          turnIndex,
          reason: "error_recovery",
          toolName,
          prompt: lastPrompt.slice(0, 220),
          error: lastFailedTool.error,
          timestamp: ts,
        });
        lastFailedTool = null;
      }
    }
  }

  return {
    totalTurns: turnIndex,
    newTurnsScanned,
    latestTimestamp,
    highSignalTurns: highSignalTurns.slice(-maxTurns),
  };
}

const _scanPaginationCache = new Map();
const SCAN_PAGINATION_TTL_MS = 5 * 60 * 1000;
const MAX_SCAN_PAGINATION_ENTRIES = 16;

function buildScanDirsSnapshot(resolvedSessionDir, cutoffMs) {
  let entries = [];
  try {
    entries = fs.readdirSync(resolvedSessionDir, { withFileTypes: true }).filter((d) => d.isDirectory());
  } catch (err) {
    return { ok: false, error: `Failed to read session-state directory: ${err.message}` };
  }

  const dirs = [];
  for (const entry of entries) {
    const dirPath = path.join(resolvedSessionDir, entry.name);
    const eventsPath = path.join(dirPath, "events.jsonl");
    const wsPath = path.join(dirPath, "workspace.yaml");
    try {
      const hasEvents = fs.existsSync(eventsPath);
      const stat = hasEvents ? fs.statSync(eventsPath) : fs.existsSync(wsPath) ? fs.statSync(wsPath) : fs.statSync(dirPath);
      if (cutoffMs > 0 && stat.mtimeMs < cutoffMs) continue;
      dirs.push({
        id: entry.name,
        dirPath,
        eventsPath,
        wsPath,
        hasEvents,
        mtimeMs: stat.mtimeMs,
        sizeBytes: hasEvents ? stat.size : 0,
      });
    } catch {
      // skip unreadable session
    }
  }

  // Deterministic descending mtime order with session ID tie-breaker.
  dirs.sort((a, b) => (b.mtimeMs - a.mtimeMs) || a.id.localeCompare(b.id));
  return { ok: true, dirs };
}

export function scanSessionsForMining({
  evoHome,
  copilotHome,
  sessionStateDir,
  days = 0,
  repo = "",
  query = "",
  limit = 20,
  offset = 0,
  includeMined = false,
} = {}) {
  const resolvedEvoHome = getEvoHome(evoHome, copilotHome);
  const resolvedSessionDir = getSessionStateDir(sessionStateDir, copilotHome);
  const numericDays = Number(days) || 0;
  const cutoffMs = numericDays > 0 ? Date.now() - numericDays * 86400000 : 0;
  // limit=0 returns all matching sessions; positive limits paginate without an artificial max cap.
  const safeLimit = limit === 0 ? Infinity : Math.max(1, Number(limit) || 20);
  const safeOffset = Math.max(0, Math.floor(Number(offset) || 0));
  const repoFilter = normalizeRepoSlug(repo).toLowerCase();
  const queryFilter = String(query || "").trim().toLowerCase();
  const mineState = loadMineState(resolvedEvoHome);

  if (!fs.existsSync(resolvedSessionDir)) {
    return {
      ok: true,
      scannedCount: 0,
      skippedUnchanged: 0,
      offset: safeOffset,
      hasMore: false,
      nextOffset: safeOffset,
      sessions: [],
      watermarks: [],
      dreamingNote: DREAMING_NOTE,
    };
  }

  // Reuse a short-lived directory snapshot + cursor across sequential pages to keep ordering
  // stable and avoid O(N^2) reparsing of earlier pages.
  const cacheKey = `${resolvedEvoHome}|${resolvedSessionDir}|${numericDays}|${repoFilter}|${queryFilter}|${Boolean(includeMined)}`;
  const now = Date.now();
  const cachedPage = _scanPaginationCache.get(cacheKey);
  const canResume =
    safeOffset > 0 &&
    cachedPage &&
    now - cachedPage.createdAt < SCAN_PAGINATION_TTL_MS &&
    cachedPage.matchedSoFar === safeOffset;

  let dirs;
  let startDirIndex = 0;
  let matchedIndex = 0;
  if (canResume) {
    dirs = cachedPage.dirs;
    startDirIndex = cachedPage.nextDirIndex;
    matchedIndex = cachedPage.matchedSoFar;
  } else {
    const snap = buildScanDirsSnapshot(resolvedSessionDir, cutoffMs);
    if (!snap.ok) return snap;
    dirs = snap.dirs;
  }

  let scannedCount = 0;
  let skippedUnchanged = 0;
  let hasMore = false;
  let nextDirIndex = dirs.length;
  const sessions = [];
  const watermarks = [];

  for (let i = startDirIndex; i < dirs.length; i++) {
    const item = dirs[i];
    const prev = mineState.sessions[item.id];
    const isUnchanged =
      !includeMined &&
      prev &&
      Number(prev.mtimeMs || 0) >= item.mtimeMs - 50 &&
      Number(prev.sizeBytes || 0) === item.sizeBytes;
    if (isUnchanged) {
      skippedUnchanged++;
      continue;
    }

    const ws = fs.existsSync(item.wsPath)
      ? parseSimpleYamlMap(fs.readFileSync(item.wsPath, "utf8"))
      : {};
    let sessionRepo = normalizeRepoSlug(ws.repository || "");
    if (!sessionRepo && ws.cwd) {
      sessionRepo = detectRepoSlug(ws.cwd);
    }
    if (repoFilter && (!sessionRepo || sessionRepo.toLowerCase() !== repoFilter)) {
      continue;
    }

    // Reset offset cleanly if file shrank or includeMined is requested.
    const previousTurnOffset =
      includeMined || !prev || (item.sizeBytes > 0 && item.sizeBytes < Number(prev.sizeBytes || 0))
        ? 0
        : Number(prev.turnOffset || 0);
    const previousCheckpoint = includeMined || !prev ? "" : String(prev.latestCheckpoint || "");

    const eventScan = item.hasEvents
      ? scanIncrementalEvents(item.eventsPath, previousTurnOffset)
      : { totalTurns: 0, newTurnsScanned: 0, latestTimestamp: "", highSignalTurns: [] };
    const cpScan = scanNewCheckpoints(item.dirPath, previousCheckpoint);

    const watermark = {
      sessionId: item.id,
      turnOffset: eventScan.totalTurns,
      lastTimestamp: eventScan.latestTimestamp || new Date(item.mtimeMs).toISOString(),
      mtimeMs: item.mtimeMs,
      sizeBytes: item.sizeBytes,
      latestCheckpoint: cpScan.latestCheckpoint,
      ...(sessionRepo ? { repository: sessionRepo } : {}),
    };

    if (eventScan.newTurnsScanned === 0 && cpScan.checkpoints.length === 0) {
      // Emit refresh watermark on whichever page visits this session (not earlier skipped pages).
      if (!queryFilter && matchedIndex >= safeOffset) {
        watermarks.push(watermark);
      }
      skippedUnchanged++;
      continue;
    }

    if (queryFilter) {
      const searchable = [
        sessionRepo,
        ws.branch || "",
        ws.cwd || "",
        ...cpScan.checkpoints.map((c) => `${c.file} ${c.excerpt}`),
        ...eventScan.highSignalTurns.map((t) => `${t.prompt || ""} ${t.error || ""} ${t.toolName || ""}`),
      ]
        .join(" ")
        .toLowerCase();
      if (!searchable.includes(queryFilter)) {
        continue;
      }
    }

    if (matchedIndex < safeOffset) {
      matchedIndex++;
      continue;
    }

    if (sessions.length >= safeLimit) {
      hasMore = true;
      nextDirIndex = i;
      break;
    }

    matchedIndex++;
    scannedCount++;

    watermarks.push(watermark);

    sessions.push({
      sessionId: item.id,
      repository: sessionRepo,
      branch: ws.branch || "",
      cwd: ws.cwd || "",
      totalTurns: eventScan.totalTurns,
      previousTurnOffset,
      newTurnsScanned: eventScan.newTurnsScanned,
      latestTimestamp: watermark.lastTimestamp,
      checkpoints: cpScan.checkpoints,
      highSignalTurns: eventScan.highSignalTurns,
      recommendedScope: sessionRepo ? "repository" : "user",
      watermark,
    });
  }

  const nextOffset = safeOffset + sessions.length;
  if (hasMore) {
    if (_scanPaginationCache.size >= MAX_SCAN_PAGINATION_ENTRIES) {
      _scanPaginationCache.clear();
    }
    _scanPaginationCache.set(cacheKey, {
      dirs,
      nextDirIndex,
      matchedSoFar: nextOffset,
      createdAt: now,
    });
  } else {
    _scanPaginationCache.delete(cacheKey);
  }

  return {
    ok: true,
    scannedCount,
    skippedUnchanged,
    offset: safeOffset,
    hasMore,
    nextOffset,
    sessions,
    watermarks,
    dreamingNote: DREAMING_NOTE,
  };
}

function buildExternalId(scope, repository, subject, fact) {
  const hash = crypto
    .createHash("sha256")
    .update(`${scope}|${repository.toLowerCase()}|${subject.trim().toLowerCase()}|${fact.trim().toLowerCase()}`)
    .digest("hex")
    .slice(0, 16);
  return `evo-mine-${hash}`;
}

function normalizeImportCitations(citations, scope) {
  const list = Array.isArray(citations) ? citations : citations ? [citations] : [];
  const normalized = [];
  for (const item of list) {
    if (item && typeof item === "object") {
      if (item.type === "file" && typeof item.path === "string" && item.path.trim()) {
        const lineStart = Number(item.lineStart);
        const lineEnd = Number(item.lineEnd ?? item.lineStart);
        const entry = { type: "file", path: item.path.trim() };
        if (Number.isInteger(lineStart) && lineStart > 0) entry.lineStart = lineStart;
        if (Number.isInteger(lineEnd) && lineEnd >= (entry.lineStart || 1)) entry.lineEnd = lineEnd;
        normalized.push(entry);
        continue;
      }
      if (item.type === "text" && typeof item.text === "string" && item.text.trim()) {
        normalized.push({ type: "text", text: item.text.trim() });
        continue;
      }
    }
    const str = String(item || "").trim();
    if (!str) continue;
    const fileMatch = scope === "repository" ? str.match(FILE_CITATION_RE) : null;
    if (fileMatch) {
      const start = Number.parseInt(fileMatch[2], 10);
      const end = fileMatch[3] ? Number.parseInt(fileMatch[3], 10) : start;
      normalized.push({
        type: "file",
        path: fileMatch[1],
        lineStart: start,
        lineEnd: Math.max(start, end),
      });
    } else {
      normalized.push({ type: "text", text: str });
    }
  }
  if (!normalized.length) {
    normalized.push({ type: "text", text: "Mined from local Copilot session history" });
  }
  return normalized;
}

export function validateImportCandidate(candidate) {
  const errors = [];
  if (!candidate || typeof candidate !== "object") {
    return { valid: false, errors: ["Candidate must be an object."] };
  }

  const scope = String(candidate.scope || "").trim().toLowerCase();
  if (scope !== "user" && scope !== "repository") {
    errors.push(`Invalid scope "${candidate.scope}": must be "user" or "repository".`);
  }

  const rawRepo = String(candidate.repository || "").trim();
  const repoSlug = normalizeRepoSlug(rawRepo);
  if (scope === "user" && rawRepo) {
    errors.push("Scope boundary violation: repository-specific memories cannot be imported into user scope.");
  }
  if (scope === "repository" && !repoSlug) {
    errors.push("Repository scope requires a valid owner/repo repository slug.");
  }

  const subject = String(candidate.subject || "").trim();
  const fact = String(candidate.fact || "").trim();
  const reason = String(candidate.reason || "").trim();
  if (!subject) errors.push("Candidate subject is required.");
  if (!fact) errors.push("Candidate fact is required.");
  if (!reason) errors.push("Candidate reason is required.");

  const leakCheck = fullLeakCheck({ subject, fact, reason, citations: candidate.citations || [] });
  if (leakCheck.found) {
    errors.push(
      `Candidate contains sensitive content (${leakCheck.leaks.map((l) => l.type).join(", ")}). Sanitize before importing.`
    );
  }

  return { valid: errors.length === 0, errors, leaks: leakCheck.leaks };
}

export function buildImportRecord(candidate) {
  const check = validateImportCandidate(candidate);
  if (!check.valid) {
    throw new Error(check.errors.join(" "));
  }
  const scope = candidate.scope.trim().toLowerCase();
  const host = String(candidate.host || "github.com").trim() || "github.com";
  const repoSlug = scope === "repository" ? normalizeRepoSlug(candidate.repository) : "";
  const [owner, name] = repoSlug ? repoSlug.split("/") : ["", ""];
  const subject = candidate.subject.trim();
  const fact = candidate.fact.trim();
  const reason = candidate.reason.trim();
  const externalId = String(candidate.externalId || "").trim() || buildExternalId(scope, repoSlug, subject, fact);

  return {
    type: "memory",
    version: 1,
    externalId,
    scope:
      scope === "user"
        ? { type: "user" }
        : {
            type: "repository",
            repository: { host, owner, name },
          },
    subject,
    fact,
    reason,
    citations: normalizeImportCitations(candidate.citations, scope),
  };
}

export function buildMemoriesImportJsonl(candidates = []) {
  const records = [];
  const errors = [];
  (Array.isArray(candidates) ? candidates : []).forEach((candidate, index) => {
    const check = validateImportCandidate(candidate);
    if (!check.valid) {
      errors.push({ index, errors: check.errors, leaks: check.leaks });
      return;
    }
    records.push(buildImportRecord(candidate));
  });
  const jsonl = records.map((r) => JSON.stringify(r)).join("\n") + (records.length ? "\n" : "");
  return { ok: errors.length === 0, records, jsonl, errors };
}

function parseImportCliOutput(rawOutput, submittedRecords) {
  const trimmed = String(rawOutput || "").trim();
  const submittedIds = submittedRecords.map((r) => r.externalId);
  if (!trimmed) return null;

  let parsed = null;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    const jsonMatch = trimmed.match(/(\{[\s\S]*\}|\[[\s\S]*\])\s*$/);
    if (jsonMatch) {
      try {
        parsed = JSON.parse(jsonMatch[1]);
      } catch {
        return null;
      }
    }
  }
  if (!parsed || typeof parsed !== "object") return null;

  const importedIds = [];
  const skippedIds = [];
  const failedItems = [];

  const recordsArr = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed.results)
      ? parsed.results
      : Array.isArray(parsed.records)
        ? parsed.records
        : Array.isArray(parsed.items)
          ? parsed.items
          : null;

  if (recordsArr) {
    recordsArr.forEach((entry, idx) => {
      const extId = String(entry?.externalId || entry?.external_id || submittedIds[idx] || "");
      const status = String(entry?.status || entry?.outcome || (entry?.ok === false || entry?.error ? "failed" : "imported")).toLowerCase();
      if (status === "imported" || status === "created" || status === "updated" || status === "ok" || status === "success") {
        if (extId) importedIds.push(extId);
      } else if (status === "skipped" || status === "duplicate" || status === "conflict") {
        if (extId) skippedIds.push(extId);
      } else {
        failedItems.push({
          externalId: extId,
          error: String(entry?.error || entry?.message || "Import failed for record."),
        });
      }
    });
    return { importedIds, skippedIds, failedItems, raw: parsed };
  }

  return {
    importedIds: Number(parsed.imported || 0) > 0 && !parsed.failed ? submittedIds : [],
    skippedIds: [],
    failedItems: Array.isArray(parsed.errors)
      ? parsed.errors.map((e, i) => ({
          externalId: String(e?.externalId || submittedIds[i] || ""),
          error: String(e?.message || e?.error || e),
        }))
      : [],
    raw: parsed,
  };
}

function isCliUnavailableError(message) {
  return /(?:ENOENT|not recognized|command not found|unknown command.*memories|memories.*not available|not enabled|policy)/i.test(
    String(message || "")
  );
}

export async function importMemoriesToCopilot({
  evoHome,
  copilotHome,
  candidates = [],
  dryRun = false,
  confirm = false,
  onConflict = "skip",
  allowReimport = false,
  copilotBin = "copilot",
  execRunner = runExecFile,
} = {}) {
  const resolvedEvoHome = getEvoHome(evoHome, copilotHome);
  const built = buildMemoriesImportJsonl(candidates);
  if (!built.ok) {
    return {
      ok: false,
      error: "One or more memory candidates failed validation or scope checks.",
      validationErrors: built.errors,
    };
  }
  if (!built.records.length) {
    return { ok: false, error: "No memory candidates provided." };
  }

  const state = loadMineState(resolvedEvoHome);
  const skippedAlreadyImported = [];
  const toSubmit = [];
  for (const rec of built.records) {
    if (!allowReimport && state.importedExternalIds[rec.externalId]) {
      skippedAlreadyImported.push(rec.externalId);
    } else {
      toSubmit.push(rec);
    }
  }

  if (!toSubmit.length) {
    return {
      ok: true,
      dryRun: Boolean(dryRun),
      imported: [],
      skipped: [],
      failed: [],
      skippedAlreadyImported,
      message: "All selected candidates were already imported previously.",
    };
  }

  if (!dryRun && !confirm) {
    return {
      ok: false,
      requiresConfirmation: true,
      error: "Explicit user approval (confirm: true) is required before importing into GitHub Copilot Memory.",
      records: toSubmit,
      skippedAlreadyImported,
    };
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "copilot-evo-import-"));
  const jsonlPath = path.join(tmpDir, "memories.jsonl");
  const jsonlBody = toSubmit.map((r) => JSON.stringify(r)).join("\n") + "\n";
  fs.writeFileSync(jsonlPath, jsonlBody, "utf8");

  const args = [
    "memories",
    "import",
    jsonlPath,
    "--on-conflict",
    onConflict === "overwrite" ? "overwrite" : "skip",
    "--output",
    "json",
  ];
  if (dryRun) args.push("--dry-run");

  try {
    let stdout = "";
    let execErr = null;
    try {
      stdout = await execRunner(copilotBin, args, { timeout: 60000 });
    } catch (err) {
      execErr = err;
      stdout = String(err?.stdout || err?.message || "");
    }

    const parsed = parseImportCliOutput(stdout, toSubmit);

    if (execErr && (!parsed || (parsed.importedIds.length === 0 && parsed.failedItems.length === 0))) {
      const msg = execErr.message || "copilot memories import failed.";
      return {
        ok: false,
        dryRun: Boolean(dryRun),
        unavailable: isCliUnavailableError(msg),
        error: msg,
        imported: [],
        skipped: [],
        failed: toSubmit.map((r) => ({ externalId: r.externalId, error: msg })),
        skippedAlreadyImported,
      };
    }

    const importedIds = parsed ? parsed.importedIds : toSubmit.map((r) => r.externalId);
    const skippedIds = parsed ? parsed.skippedIds : [];
    const failedItems = parsed ? parsed.failedItems : [];

    // Persist ONLY confirmed imported/conflict-skipped externalIds (never failed ones or dry runs).
    if (!dryRun && (importedIds.length > 0 || skippedIds.length > 0)) {
      const nowIso = new Date().toISOString();
      const byId = new Map(toSubmit.map((r) => [r.externalId, r]));
      for (const extId of [...importedIds, ...skippedIds]) {
        const rec = byId.get(extId);
        state.importedExternalIds[extId] = {
          importedAt: nowIso,
          scope: rec?.scope?.type || "user",
          repository: rec?.scope?.repository ? `${rec.scope.repository.owner}/${rec.scope.repository.name}` : "",
        };
      }
      saveMineState(resolvedEvoHome, state);
    }

    const partial = failedItems.length > 0 && (importedIds.length > 0 || skippedIds.length > 0);
    return {
      ok: failedItems.length === 0 && !execErr,
      dryRun: Boolean(dryRun),
      partial,
      imported: importedIds,
      skipped: skippedIds,
      failed: failedItems,
      skippedAlreadyImported,
      rawOutput: parsed?.raw ?? stdout,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
