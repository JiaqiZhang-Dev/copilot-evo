import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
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
import { fullLeakCheck, normalizeEvidenceLink, redactString } from "./sanitize.mjs";
import { recordActivityEvent } from "./local-assets.mjs";
import { collectKnownRepositories } from "./memory-observer.mjs";

export const ARTIFACT_TYPES = [
  "path-scoped-instruction",
  "always-on-instruction",
  "cross-repo-skill",
  "repo-targeted-skill",
];

const MANAGED_INSTRUCTIONS_SUBDIR = "evo-shared";
const SKILL_DIR_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const REPO_SLUG_IN_TEXT_RE = /\b([A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*)\b/g;

// Serialize git/reconcile mutations per local clone so concurrent async shares, removes, and syncs never race.
const repoLocks = new Map();

function isPidAlive(pid) {
  const num = Number(pid);
  if (!Number.isInteger(num) || num <= 0) return false;
  try {
    process.kill(num, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

async function acquireInterprocessLock(lockFile, ownerToken, timeoutMs = 30000, staleMs = 60000) {
  const start = Date.now();
  fs.mkdirSync(path.dirname(lockFile), { recursive: true });
  while (true) {
    try {
      const fd = fs.openSync(lockFile, "wx");
      try {
        fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, token: ownerToken, ts: Date.now() }), "utf8");
      } finally {
        fs.closeSync(fd);
      }
      return;
    } catch (err) {
      if (err?.code !== "EEXIST") throw err;
      try {
        const st = fs.statSync(lockFile);
        const holder = readJsonSafe(lockFile, null);
        const holderAlive = holder?.pid ? isPidAlive(holder.pid) : false;
        if (!holderAlive && Date.now() - st.mtimeMs > staleMs) {
          const reclaimLock = `${lockFile}.reclaim`;
          let reclaimFd = null;
          try {
            reclaimFd = fs.openSync(reclaimLock, "wx");
            const currentSt = fs.statSync(lockFile);
            const currentHolder = readJsonSafe(lockFile, null);
            const currentAlive = currentHolder?.pid ? isPidAlive(currentHolder.pid) : false;
            if (
              !currentAlive &&
              Date.now() - currentSt.mtimeMs > staleMs &&
              currentHolder?.token === holder?.token
            ) {
              fs.rmSync(lockFile, { force: true });
            }
          } catch {
            // Another waiter is already reclaiming or lock was replaced.
          } finally {
            if (reclaimFd !== null) {
              try {
                fs.closeSync(reclaimFd);
              } catch {
                // ignore
              }
              fs.rmSync(reclaimLock, { force: true });
            }
          }
        }
      } catch {
        // Fall through to timeout and backoff before retrying.
      }
      if (Date.now() - start > timeoutMs) {
        throw new Error(`Timed out waiting for shared repo lock: ${lockFile}`);
      }
      await new Promise((r) => setTimeout(r, 25));
    }
  }
}

async function withRepoLock(repoPath, fn) {
  const resolved = path.resolve(String(repoPath || ""));
  const key = resolved.toLowerCase();
  const prev = repoLocks.get(key) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });
  const tail = prev.then(() => current, () => current);
  repoLocks.set(key, tail);
  await prev.catch(() => {});
  const lockFile = `${resolved}.evo-sync.lock`;
  const ownerToken = crypto.randomUUID();
  let lockAcquired = false;
  let leaseTimer = null;
  try {
    if (String(repoPath || "").trim()) {
      await acquireInterprocessLock(lockFile, ownerToken);
      lockAcquired = true;
      leaseTimer = setInterval(() => {
        try {
          const holder = readJsonSafe(lockFile, null);
          if (holder?.token === ownerToken) {
            fs.writeFileSync(lockFile, JSON.stringify({ pid: process.pid, token: ownerToken, ts: Date.now() }), "utf8");
          }
        } catch {
          // ignore lease refresh errors
        }
      }, 15000);
      if (typeof leaseTimer.unref === "function") leaseTimer.unref();
    }
    return await fn();
  } finally {
    if (leaseTimer) clearInterval(leaseTimer);
    if (lockAcquired) {
      try {
        const holder = readJsonSafe(lockFile, null);
        if (!holder || holder.token === ownerToken) {
          fs.rmSync(lockFile, { force: true });
        }
      } catch {
        // ignore lock cleanup failure
      }
    }
    release();
    if (repoLocks.get(key) === tail) {
      repoLocks.delete(key);
    }
  }
}

function configPath(evoHome) {
  return path.join(evoHome, "shared-config.json");
}

function manifestPath(evoHome) {
  return path.join(evoHome, "shared-manifest.json");
}

function usagePath(evoHome) {
  return path.join(evoHome, "shared-usage.json");
}

export function readSharedUsage(evoHome) {
  const base = { version: 1, deviceId: "", authorByRepo: {}, byId: {}, byRepo: {}, publishedByRepo: {} };
  const loaded = readJsonSafe(usagePath(evoHome), null);
  if (!loaded || typeof loaded !== "object" || !loaded.byId || typeof loaded.byId !== "object") {
    return base;
  }
  return {
    version: 1,
    deviceId: typeof loaded.deviceId === "string" ? loaded.deviceId : "",
    authorByRepo: loaded.authorByRepo && typeof loaded.authorByRepo === "object" ? loaded.authorByRepo : {},
    byId: loaded.byId,
    byRepo: loaded.byRepo && typeof loaded.byRepo === "object" ? loaded.byRepo : {},
    publishedByRepo:
      loaded.publishedByRepo && typeof loaded.publishedByRepo === "object" ? loaded.publishedByRepo : {},
  };
}

function ensureSharedDeviceId(evoHome) {
  const usage = readSharedUsage(evoHome);
  if (usage.deviceId) return usage.deviceId;
  const deviceId = crypto.randomUUID();
  saveSharedUsage(evoHome, { ...usage, deviceId });
  return deviceId;
}

function recordRepoUsageCounter(usage, repo, expId, { recallDelta = 0, upvoteDelta = 0, downvoteDelta = 0, ts = "" } = {}) {
  const repoKey = String(repo || "").trim();
  if (!repoKey) return;
  if (!usage.byRepo || typeof usage.byRepo !== "object") usage.byRepo = {};
  if (!usage.byRepo[repoKey] || typeof usage.byRepo[repoKey] !== "object") usage.byRepo[repoKey] = {};
  const prev = usage.byRepo[repoKey][expId] || { recalls: 0, upvotes: 0, downvotes: 0, lastUsedAt: "" };
  usage.byRepo[repoKey][expId] = {
    recalls: (Number(prev.recalls) || 0) + recallDelta,
    upvotes: (Number(prev.upvotes) || 0) + upvoteDelta,
    downvotes: (Number(prev.downvotes) || 0) + downvoteDelta,
    lastUsedAt: ts || prev.lastUsedAt || "",
  };
}

function saveSharedUsage(evoHome, data) {
  const next = {
    version: 1,
    ...(data?.deviceId ? { deviceId: String(data.deviceId) } : {}),
    ...(data?.authorByRepo && typeof data.authorByRepo === "object" ? { authorByRepo: data.authorByRepo } : {}),
    byId: data?.byId && typeof data.byId === "object" ? data.byId : {},
    ...(data?.byRepo && typeof data.byRepo === "object" ? { byRepo: data.byRepo } : {}),
    ...(data?.publishedByRepo && typeof data.publishedByRepo === "object" ? { publishedByRepo: data.publishedByRepo } : {}),
  };
  writeJson(usagePath(evoHome), next);
  return next;
}

export function recordSharedVote({
  evoHome,
  copilotHome,
  id,
  direction,
  reason = "",
  sessionId = "",
  sessionName = "",
  repository = "",
} = {}) {
  const resolvedEvoHome = getEvoHome(evoHome, copilotHome);
  const expId = String(id || "").trim();
  if (!expId) return { ok: false, error: "Experience id is required." };
  const dir = String(direction || "").trim().toLowerCase();
  if (dir !== "upvote" && dir !== "downvote") {
    return { ok: false, error: 'direction must be "upvote" or "downvote".' };
  }
  const usage = readSharedUsage(resolvedEvoHome);
  const prev = usage.byId[expId] || {
    recalls: 0,
    upvotes: 0,
    downvotes: 0,
    lastUsedAt: "",
    recentActivity: [],
  };
  const now = new Date().toISOString();
  const cleanReason = String(reason || "").trim().slice(0, 280);
  const nextEntry = {
    recalls: Number(prev.recalls) || 0,
    upvotes: (Number(prev.upvotes) || 0) + (dir === "upvote" ? 1 : 0),
    downvotes: (Number(prev.downvotes) || 0) + (dir === "downvote" ? 1 : 0),
    lastUsedAt: now,
    recentActivity: [
      {
        type: dir === "upvote" ? "voted" : "downvoted",
        ts: now,
        reason: cleanReason,
        sessionId: String(sessionId || ""),
        sessionName: String(sessionName || ""),
        repository: String(repository || ""),
      },
      ...(Array.isArray(prev.recentActivity) ? prev.recentActivity : []),
    ].slice(0, 12),
  };
  usage.byId[expId] = nextEntry;
  const activeRepo =
    readSharedManifest(resolvedEvoHome).repo || readSharedConfig(resolvedEvoHome).repo || "";
  recordRepoUsageCounter(usage, activeRepo, expId, {
    upvoteDelta: dir === "upvote" ? 1 : 0,
    downvoteDelta: dir === "downvote" ? 1 : 0,
    ts: now,
  });
  saveSharedUsage(resolvedEvoHome, usage);
  const result = { ok: true, id: expId, direction: dir, usage: nextEntry };
  if (dir === "downvote") {
    result.nextStep =
      "Propose a concrete update or deletion for this shared guidance to the user in the current session and ask for their confirmation; if approved, apply it with evo_shared_guidance (action: 'update' or 'remove', confirm: true).";
  }
  return result;
}

export function recordSharedSkillRecall({
  evoHome,
  copilotHome,
  skillDir,
  sessionId = "",
  sessionName = "",
  repository = "",
} = {}) {
  const resolvedEvoHome = getEvoHome(evoHome, copilotHome);
  const dir = String(skillDir || "").trim();
  if (!dir) return { ok: false, recorded: 0 };
  const manifest = readSharedManifest(resolvedEvoHome);
  if (!(manifest.managedSkills || []).includes(dir)) {
    return { ok: true, recorded: 0, ignored: true };
  }
  const mappedIds = Array.isArray(manifest.skillExperienceIds?.[dir]) && manifest.skillExperienceIds[dir].length
    ? manifest.skillExperienceIds[dir]
    : [`skills/${dir}/SKILL.md`];
  const usage = readSharedUsage(resolvedEvoHome);
  const activeRepo = manifest.repo || readSharedConfig(resolvedEvoHome).repo || "";
  const now = new Date().toISOString();
  for (const expId of mappedIds) {
    const prev = usage.byId[expId] || {
      recalls: 0,
      upvotes: 0,
      downvotes: 0,
      lastUsedAt: "",
      recentActivity: [],
    };
    usage.byId[expId] = {
      recalls: (Number(prev.recalls) || 0) + 1,
      upvotes: Number(prev.upvotes) || 0,
      downvotes: Number(prev.downvotes) || 0,
      lastUsedAt: now,
      recentActivity: [
        {
          type: "recalled",
          ts: now,
          reason: "",
          sessionId: String(sessionId || ""),
          sessionName: String(sessionName || ""),
          repository: String(repository || ""),
        },
        ...(Array.isArray(prev.recentActivity) ? prev.recentActivity : []),
      ].slice(0, 12),
    };
    recordRepoUsageCounter(usage, activeRepo, expId, { recallDelta: 1, ts: now });
  }
  saveSharedUsage(resolvedEvoHome, usage);
  return { ok: true, recorded: mappedIds.length, ids: mappedIds };
}

export function recordSharedInstructionRecall({
  evoHome,
  copilotHome,
  filePath,
  sessionId = "",
  sessionName = "",
  repository = "",
} = {}) {
  const resolvedEvoHome = getEvoHome(evoHome, copilotHome);
  const resolvedCopilotHome = getCopilotHome(copilotHome);
  const rawPath = String(filePath || "").trim();
  if (!rawPath) return { ok: false, recorded: 0 };

  const sharedDir = path.resolve(getManagedInstructionsDir(resolvedCopilotHome));
  const resolvedTarget = path.resolve(rawPath);
  const rel = path.relative(sharedDir, resolvedTarget);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    return { ok: true, recorded: 0, ignored: true };
  }
  const fileName = rel.replace(/\\/g, "/");
  const manifest = readSharedManifest(resolvedEvoHome);
  if (!(manifest.managedInstructions || []).some((m) => m.toLowerCase() === fileName.toLowerCase())) {
    return { ok: true, recorded: 0, ignored: true };
  }

  let expId = `instructions/${fileName}`;
  try {
    if (fs.existsSync(resolvedTarget)) {
      const parsed = parseFrontmatter(fs.readFileSync(resolvedTarget, "utf8"));
      if (parsed.frontmatter?.id) expId = String(parsed.frontmatter.id).trim();
    }
  } catch {
    // Fall back to relative path ID.
  }

  const usage = readSharedUsage(resolvedEvoHome);
  const activeRepo = manifest.repo || readSharedConfig(resolvedEvoHome).repo || "";
  const now = new Date().toISOString();
  const prev = usage.byId[expId] || {
    recalls: 0,
    upvotes: 0,
    downvotes: 0,
    lastUsedAt: "",
    recentActivity: [],
  };
  usage.byId[expId] = {
    recalls: (Number(prev.recalls) || 0) + 1,
    upvotes: Number(prev.upvotes) || 0,
    downvotes: Number(prev.downvotes) || 0,
    lastUsedAt: now,
    recentActivity: [
      {
        type: "recalled",
        ts: now,
        reason: "",
        sessionId: String(sessionId || ""),
        sessionName: String(sessionName || ""),
        repository: String(repository || ""),
      },
      ...(Array.isArray(prev.recentActivity) ? prev.recentActivity : []),
    ].slice(0, 12),
  };
  recordRepoUsageCounter(usage, activeRepo, expId, { recallDelta: 1, ts: now });
  saveSharedUsage(resolvedEvoHome, usage);
  return { ok: true, recorded: 1, id: expId };
}

export function getManagedInstructionsDir(copilotHome) {
  return path.join(getCopilotHome(copilotHome), "instructions", MANAGED_INSTRUCTIONS_SUBDIR);
}

export function getManagedSkillsRoot(copilotHome) {
  return path.join(getCopilotHome(copilotHome), "skills");
}

let cachedGhLogin = null;
function resolveUsageAuthor(repoPath, evoHome = "", repo = "") {
  const repoKey = String(repo || "").trim();
  const usage = evoHome ? readSharedUsage(evoHome) : null;
  const pinned = repoKey && usage?.authorByRepo?.[repoKey] ? String(usage.authorByRepo[repoKey]).trim() : "";
  if (pinned) return pinned;
  if (cachedGhLogin === null) {
    try {
      const login = execFileSync("gh", ["api", "user", "--jq", ".login"], {
        encoding: "utf8",
        timeout: 2500,
        windowsHide: true,
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
      cachedGhLogin = login || "";
    } catch {
      cachedGhLogin = "";
    }
  }
  let raw = cachedGhLogin;
  if (!raw && repoPath) {
    try {
      raw = execFileSync("git", ["-C", repoPath, "config", "user.name"], {
        encoding: "utf8",
        timeout: 1500,
        windowsHide: true,
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
    } catch {
      raw = "";
    }
  }
  if (!raw) {
    try {
      raw = os.userInfo().username || "";
    } catch {
      raw = "";
    }
  }
  const safe = String(raw || "")
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  const resolved = safe || "anonymous";
  if (evoHome && repoKey && !pinned && resolved !== "anonymous") {
    const latest = readSharedUsage(evoHome);
    saveSharedUsage(evoHome, {
      ...latest,
      authorByRepo: { ...(latest.authorByRepo || {}), [repoKey]: resolved },
    });
  }
  return resolved;
}

function collectRepoItemIds(repoPath) {
  const ids = new Set();
  if (!repoPath) return ids;
  const instrRoot = path.join(repoPath, "instructions");
  for (const rel of listInstructionRelPaths(instrRoot)) {
    const full = safeResolveInside(instrRoot, rel);
    if (!full || isSymlinkSafe(full)) continue;
    try {
      const { frontmatter } = parseFrontmatter(fs.readFileSync(full, "utf8"));
      ids.add(String(frontmatter.id || `instructions/${rel}`));
    } catch {
      ids.add(`instructions/${rel}`);
    }
  }
  const skillsRoot = path.join(repoPath, "skills");
  for (const dirName of listSkillDirNames(skillsRoot)) {
    const skillFile = safeResolveInside(skillsRoot, `${dirName}/SKILL.md`);
    if (!skillFile || isSymlinkSafe(skillFile)) continue;
    const rel = `skills/${dirName}/SKILL.md`;
    try {
      const { frontmatter } = parseFrontmatter(fs.readFileSync(skillFile, "utf8"));
      ids.add(String(frontmatter.id || rel));
    } catch {
      ids.add(rel);
    }
  }
  return ids;
}

function buildSanitizedUserUsageSnapshot(evoHome, userLogin, allowedIds = null, existingRemote = null, repo = "", deviceId = "") {
  const usage = readSharedUsage(evoHome);
  const resolvedDeviceId = String(deviceId || usage.deviceId || ensureSharedDeviceId(evoHome));
  const repoKey = String(repo || "").trim();
  const repoEntries = (repoKey && usage.byRepo?.[repoKey]) || {};
  const publishedEntries = (repoKey && usage.publishedByRepo?.[repoKey]) || {};
  const devices = {};
  const localBaselineNext = {};

  if (existingRemote?.devices && typeof existingRemote.devices === "object") {
    for (const [devId, devEntries] of Object.entries(existingRemote.devices)) {
      if (!devId || devId === resolvedDeviceId || !devEntries || typeof devEntries !== "object") continue;
      const filtered = {};
      for (const [id, entry] of Object.entries(devEntries)) {
        if (allowedIds && !allowedIds.has(id)) continue;
        const recalls = Number(entry?.recalls) || 0;
        const upvotes = Number(entry?.upvotes) || 0;
        const downvotes = Number(entry?.downvotes) || 0;
        if (recalls <= 0 && upvotes <= 0 && downvotes <= 0) continue;
        filtered[id] = { recalls, upvotes, downvotes, lastUsedAt: String(entry?.lastUsedAt || "") };
      }
      if (Object.keys(filtered).length > 0) devices[devId] = filtered;
    }
  } else if (existingRemote?.byId && typeof existingRemote.byId === "object") {
    // Reconcile already-published baseline when migrating a legacy byId-only snapshot to per-device counters.
    const legacy = {};
    for (const [id, entry] of Object.entries(existingRemote.byId)) {
      if (allowedIds && !allowedIds.has(id)) continue;
      const pub = publishedEntries[id] || {};
      const recalls = Math.max(0, (Number(entry?.recalls) || 0) - (Number(pub.recalls) || 0));
      const upvotes = Math.max(0, (Number(entry?.upvotes) || 0) - (Number(pub.upvotes) || 0));
      const downvotes = Math.max(0, (Number(entry?.downvotes) || 0) - (Number(pub.downvotes) || 0));
      if (recalls <= 0 && upvotes <= 0 && downvotes <= 0) continue;
      legacy[id] = { recalls, upvotes, downvotes, lastUsedAt: String(entry?.lastUsedAt || "") };
    }
    if (Object.keys(legacy).length > 0) devices._legacy = legacy;
  }

  // Record absolute per-device counters for this repo so repeated pushes/retries are idempotent.
  const currentDevice = {};
  for (const [id, entry] of Object.entries(repoEntries || {})) {
    if (allowedIds && !allowedIds.has(id)) continue;
    const localRecalls = Number(entry?.recalls) || 0;
    const localUpvotes = Number(entry?.upvotes) || 0;
    const localDownvotes = Number(entry?.downvotes) || 0;
    const localLastUsed = String(entry?.lastUsedAt || "");
    if (localRecalls <= 0 && localUpvotes <= 0 && localDownvotes <= 0) continue;

    localBaselineNext[id] = {
      recalls: localRecalls,
      upvotes: localUpvotes,
      downvotes: localDownvotes,
    };
    currentDevice[id] = {
      recalls: localRecalls,
      upvotes: localUpvotes,
      downvotes: localDownvotes,
      lastUsedAt: localLastUsed,
    };
  }
  if (Object.keys(currentDevice).length > 0) {
    devices[resolvedDeviceId] = currentDevice;
  }

  const byId = {};
  for (const devEntries of Object.values(devices)) {
    for (const [id, entry] of Object.entries(devEntries)) {
      const prev = byId[id];
      const nextLast = String(entry.lastUsedAt || "");
      byId[id] = {
        recalls: (prev?.recalls || 0) + (Number(entry.recalls) || 0),
        upvotes: (prev?.upvotes || 0) + (Number(entry.upvotes) || 0),
        downvotes: (prev?.downvotes || 0) + (Number(entry.downvotes) || 0),
        lastUsedAt: nextLast > (prev?.lastUsedAt || "") ? nextLast : (prev?.lastUsedAt || nextLast),
      };
    }
  }
  return {
    snapshot: {
      version: 1,
      user: userLogin,
      updatedAt: new Date().toISOString(),
      byId,
      devices,
    },
    localBaselineNext,
  };
}

function markUsagePublished(evoHome, repo, baselineById) {
  const repoKey = String(repo || "").trim();
  if (!repoKey || !baselineById) return;
  const usage = readSharedUsage(evoHome);
  if (!usage.publishedByRepo || typeof usage.publishedByRepo !== "object") {
    usage.publishedByRepo = {};
  }
  usage.publishedByRepo[repoKey] = {
    ...(usage.publishedByRepo[repoKey] || {}),
    ...baselineById,
  };
  saveSharedUsage(evoHome, usage);
}

function readTeamUsageFromRepo(repoPath) {
  const byUser = new Map();
  if (!repoPath) return byUser;
  const usageDir = path.join(repoPath, "usage");
  if (!fs.existsSync(usageDir) || isSymlinkSafe(usageDir)) return byUser;
  let entries;
  try {
    entries = fs.readdirSync(usageDir, { withFileTypes: true });
  } catch {
    return byUser;
  }
  for (const entry of entries) {
    if (!entry.isFile() || entry.isSymbolicLink() || !entry.name.toLowerCase().endsWith(".json")) continue;
    const full = safeResolveInside(usageDir, entry.name);
    if (!full || isSymlinkSafe(full)) continue;
    const data = readJsonSafe(full, null);
    if (!data || typeof data.byId !== "object") continue;
    const user = String(data.user || entry.name.replace(/\.json$/i, "")).trim();
    if (!user) continue;
    byUser.set(user, { byId: data.byId, devices: data.devices && typeof data.devices === "object" ? data.devices : null });
  }
  return byUser;
}

function sumByRepoCounters(byRepo, itemId) {
  let recalls = 0;
  let upvotes = 0;
  let downvotes = 0;
  for (const entries of Object.values(byRepo || {})) {
    const e = entries?.[itemId];
    if (!e) continue;
    recalls += Number(e.recalls) || 0;
    upvotes += Number(e.upvotes) || 0;
    downvotes += Number(e.downvotes) || 0;
  }
  return { recalls, upvotes, downvotes };
}

function aggregateItemUsage({ itemId, localUsageItem, localRepoEntry, localPublishedEntry, allByRepoSum, teamByUser, localLogin, localDeviceId = "" }) {
  const merged = new Map();
  for (const [user, userData] of teamByUser.entries()) {
    const e = userData?.byId?.[itemId];
    if (!e) continue;
    merged.set(user, {
      user,
      recalls: Number(e.recalls) || 0,
      upvotes: Number(e.upvotes) || 0,
      downvotes: Number(e.downvotes) || 0,
      lastUsedAt: String(e.lastUsedAt || ""),
    });
  }
  const srcRepo = localRepoEntry || {};
  const repoRecalls = Number(srcRepo.recalls) || 0;
  const repoUpvotes = Number(srcRepo.upvotes) || 0;
  const repoDownvotes = Number(srcRepo.downvotes) || 0;
  // Preserve legacy unattributed byId counters locally for display without exporting them to team repos.
  const legacyRecalls = Math.max(0, (Number(localUsageItem?.recalls) || 0) - (allByRepoSum?.recalls || 0));
  const legacyUpvotes = Math.max(0, (Number(localUsageItem?.upvotes) || 0) - (allByRepoSum?.upvotes || 0));
  const legacyDownvotes = Math.max(0, (Number(localUsageItem?.downvotes) || 0) - (allByRepoSum?.downvotes || 0));

  const localRecalls = repoRecalls + legacyRecalls;
  const localUpvotes = repoUpvotes + legacyUpvotes;
  const localDownvotes = repoDownvotes + legacyDownvotes;
  const localLastUsed = String(srcRepo.lastUsedAt || localUsageItem?.lastUsedAt || "");
  const remoteDevices = teamByUser.get(localLogin)?.devices || null;

  if (remoteDevices && localDeviceId) {
    let otherRecalls = 0;
    let otherUpvotes = 0;
    let otherDownvotes = 0;
    let otherLastUsed = "";
    for (const [devId, devEntries] of Object.entries(remoteDevices)) {
      if (devId === localDeviceId) continue;
      const e = devEntries?.[itemId];
      if (!e) continue;
      otherRecalls += Number(e.recalls) || 0;
      otherUpvotes += Number(e.upvotes) || 0;
      otherDownvotes += Number(e.downvotes) || 0;
      const ts = String(e.lastUsedAt || "");
      if (ts > otherLastUsed) otherLastUsed = ts;
    }
    const nextRecalls = otherRecalls + localRecalls;
    const nextUpvotes = otherUpvotes + localUpvotes;
    const nextDownvotes = otherDownvotes + localDownvotes;
    if (nextRecalls > 0 || nextUpvotes > 0 || nextDownvotes > 0) {
      merged.set(localLogin, {
        user: localLogin,
        recalls: nextRecalls,
        upvotes: nextUpvotes,
        downvotes: nextDownvotes,
        lastUsedAt: localLastUsed > otherLastUsed ? localLastUsed : (otherLastUsed || localLastUsed),
      });
    }
  } else {
    const deltaRecalls = Math.max(0, repoRecalls - (Number(localPublishedEntry?.recalls) || 0)) + legacyRecalls;
    const deltaUpvotes = Math.max(0, repoUpvotes - (Number(localPublishedEntry?.upvotes) || 0)) + legacyUpvotes;
    const deltaDownvotes = Math.max(0, repoDownvotes - (Number(localPublishedEntry?.downvotes) || 0)) + legacyDownvotes;

    if (deltaRecalls > 0 || deltaUpvotes > 0 || deltaDownvotes > 0 || localRecalls > 0 || localUpvotes > 0 || localDownvotes > 0) {
      const prevRemote = merged.get(localLogin);
      const nextRecalls = (prevRemote?.recalls || 0) + deltaRecalls;
      const nextUpvotes = (prevRemote?.upvotes || 0) + deltaUpvotes;
      const nextDownvotes = (prevRemote?.downvotes || 0) + deltaDownvotes;
      if (nextRecalls > 0 || nextUpvotes > 0 || nextDownvotes > 0) {
        merged.set(localLogin, {
          user: localLogin,
          recalls: nextRecalls,
          upvotes: nextUpvotes,
          downvotes: nextDownvotes,
          lastUsedAt: localLastUsed > (prevRemote?.lastUsedAt || "") ? localLastUsed : (prevRemote?.lastUsedAt || localLastUsed),
        });
      }
    }
  }

  let recallCount = 0;
  let upvotes = 0;
  let downvotes = 0;
  let lastUsedAt = "";
  const contributors = [];
  for (const c of merged.values()) {
    if (c.recalls <= 0 && c.upvotes <= 0 && c.downvotes <= 0) continue;
    recallCount += c.recalls;
    upvotes += c.upvotes;
    downvotes += c.downvotes;
    if (c.lastUsedAt && c.lastUsedAt > lastUsedAt) lastUsedAt = c.lastUsedAt;
    contributors.push(c);
  }
  contributors.sort((a, b) => (b.upvotes + b.downvotes) - (a.upvotes + a.downvotes) || b.recalls - a.recalls || a.user.localeCompare(b.user));

  return {
    recallCount,
    upvotes,
    downvotes,
    localRecalls,
    localUpvotes,
    localDownvotes,
    lastUsedAt,
    teamContributors: contributors,
    recentActivity: Array.isArray(localUsageItem?.recentActivity) ? localUsageItem.recentActivity : [],
  };
}

function writeLocalUsageSnapshotIfChanged(evoHome, repoPath, userLogin, repo = "") {
  const usageDir = path.join(repoPath, "usage");
  if (isSymlinkSafe(usageDir)) {
    throw new Error("Refusing to write usage snapshot: usage directory is a symlink.");
  }
  const relPath = `usage/${userLogin}.json`;
  const absPath = safeResolveInside(repoPath, relPath);
  if (!absPath) return null;
  if (isSymlinkSafe(absPath)) {
    throw new Error(`Refusing to write usage snapshot: ${relPath} is a symlink.`);
  }
  const existing = fs.existsSync(absPath) ? readJsonSafe(absPath, null) : null;
  const existingRaw = fs.existsSync(absPath) ? fs.readFileSync(absPath, "utf8") : null;
  const allowedIds = collectRepoItemIds(repoPath);
  const deviceId = ensureSharedDeviceId(evoHome);
  const { snapshot, localBaselineNext } = buildSanitizedUserUsageSnapshot(
    evoHome,
    userLogin,
    allowedIds,
    existing,
    repo,
    deviceId
  );
  if (Object.keys(snapshot.byId).length === 0) return null;

  const unchanged =
    existing &&
    JSON.stringify(existing.byId || {}) === JSON.stringify(snapshot.byId) &&
    JSON.stringify(existing.devices || {}) === JSON.stringify(snapshot.devices || {});
  if (!unchanged) {
    writeJson(absPath, snapshot);
  }
  return { relPath, absPath, previousRaw: existingRaw, localBaselineNext };
}

export function readSharedConfig(evoHome) {
  const base = {
    version: 1,
    repo: "",
    repoPath: "",
    connectedAt: "",
    lastSyncAt: "",
    lastSyncCommit: "",
    lastSyncError: "",
    syncScope: "my-repos",
    subscribedRepos: [],
    excludedRepos: [],
    ignoredIds: [],
  };
  const loaded = readJsonSafe(configPath(evoHome), null);
  return loaded && typeof loaded === "object" ? { ...base, ...loaded } : base;
}

function buildSyncFilterState(config, knownRepos = null) {
  const syncScope = config?.syncScope === "all" ? "all" : "my-repos";
  const ignoredSet = new Set(
    (Array.isArray(config?.ignoredIds) ? config.ignoredIds : [])
      .map((v) => String(v || "").trim())
      .filter(Boolean)
  );
  const explicitRepos = (Array.isArray(config?.subscribedRepos) ? config.subscribedRepos : [])
    .map((r) => String(r || "").trim().toLowerCase())
    .filter(Boolean);
  const detectedRepos = (Array.isArray(knownRepos) ? knownRepos : [])
    .map((r) => String(r || "").trim().toLowerCase())
    .filter(Boolean);
  const excludedSet = new Set(
    (Array.isArray(config?.excludedRepos) ? config.excludedRepos : [])
      .map((r) => String(r || "").trim().toLowerCase())
      .filter(Boolean)
  );
  const activeReposSet = new Set([...detectedRepos, ...explicitRepos]);
  for (const ex of excludedSet) activeReposSet.delete(ex);
  return { syncScope, ignoredSet, activeReposSet };
}

function getSharedItemSyncDecision({ itemId = "", relativePath = "", targetRepo = "", filterState }) {
  const id = String(itemId || "").trim();
  const rel = String(relativePath || "").trim();
  if ((id && filterState.ignoredSet.has(id)) || (rel && filterState.ignoredSet.has(rel))) {
    return { selected: false, ignored: true, filteredByRepo: false };
  }
  const repo = String(targetRepo || "").trim().toLowerCase();
  if (filterState.syncScope === "my-repos" && repo && !filterState.activeReposSet.has(repo)) {
    return { selected: false, ignored: false, filteredByRepo: true };
  }
  return { selected: true, ignored: false, filteredByRepo: false };
}

function saveSharedConfig(evoHome, patch) {
  const next = { ...readSharedConfig(evoHome), ...patch };
  writeJson(configPath(evoHome), next);
  return next;
}

export function readSharedManifest(evoHome) {
  const base = {
    version: 1,
    repo: "",
    managedInstructions: [],
    managedSkills: [],
    skillExperienceIds: {},
    conflicts: [],
    updatedAt: "",
  };
  const loaded = readJsonSafe(manifestPath(evoHome), null);
  return loaded && typeof loaded === "object" ? { ...base, ...loaded } : base;
}

function saveSharedManifest(evoHome, data) {
  const next = {
    version: 1,
    repo: data.repo || "",
    managedInstructions: [...(data.managedInstructions || [])].sort(),
    managedSkills: [...(data.managedSkills || [])].sort(),
    skillExperienceIds:
      data.skillExperienceIds && typeof data.skillExperienceIds === "object"
        ? data.skillExperienceIds
        : {},
    conflicts: Array.isArray(data.conflicts) ? data.conflicts : [],
    updatedAt: new Date().toISOString(),
  };
  writeJson(manifestPath(evoHome), next);
  return next;
}

function slugToDirName(slugOrUrl) {
  return (
    String(slugOrUrl || "shared-repo")
      .trim()
      .replace(/[^a-zA-Z0-9._-]+/g, "--")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "shared-repo"
  );
}

function isRemoteGitUrl(str) {
  return /^(?:https?:\/\/|git@|ssh:\/\/|file:\/\/)/i.test(String(str || "").trim());
}

export function parseSharedRepoTarget(raw) {
  const trimmed = String(raw || "").trim().replace(/[\\/]+$/, "");
  if (!trimmed) return null;
  const ghUrlMatch = trimmed.match(
    /^(?:https?:\/\/github\.com\/|git@github\.com:)([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?(?:\/.*)?$/i
  );
  if (ghUrlMatch) {
    const slug = ghUrlMatch[1];
    return { target: slug, cloneUrl: `https://github.com/${slug}.git`, slug, isSlug: true };
  }
  if (isRemoteGitUrl(trimmed) || fs.existsSync(trimmed)) {
    const slug = isRemoteGitUrl(trimmed) ? normalizeRepoSlug(trimmed) : "";
    return { target: trimmed, cloneUrl: trimmed, slug, isSlug: false };
  }
  const slug = normalizeRepoSlug(trimmed);
  if (!slug) return null;
  return { target: slug, cloneUrl: `https://github.com/${slug}.git`, slug, isSlug: true };
}

function runGit(repoPath, args, timeout = 30000) {
  return runExecFile("git", ["-C", repoPath, ...args], { timeout });
}

async function hasGitHead(repoPath) {
  try {
    await runGit(repoPath, ["rev-parse", "--verify", "HEAD"], 5000);
    return true;
  } catch {
    return false;
  }
}

async function hasOriginRemote(repoPath) {
  try {
    const url = await runGit(repoPath, ["remote", "get-url", "origin"], 5000);
    return Boolean(url);
  } catch {
    return false;
  }
}

async function getGitHeadSha(repoPath) {
  try {
    return await runGit(repoPath, ["rev-parse", "--short", "HEAD"], 5000);
  } catch {
    return "";
  }
}

async function getSyncTargetBranch(repoPath) {
  try {
    const upstream = await runGit(repoPath, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], 5000);
    if (upstream && upstream.startsWith("origin/")) return upstream.slice("origin/".length);
  } catch {
    // No upstream configured; fall back to local branch, origin/HEAD, or "main".
  }
  try {
    const branch = await runGit(repoPath, ["rev-parse", "--abbrev-ref", "HEAD"], 5000);
    if (branch && branch !== "HEAD") return branch;
  } catch {
    // Fall through to origin/HEAD or default "main".
  }
  try {
    const ref = await runGit(repoPath, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], 5000);
    if (ref && ref.startsWith("origin/")) return ref.slice("origin/".length);
  } catch {
    // Default to main.
  }
  return "main";
}

function isSymlinkSafe(targetPath) {
  try {
    return fs.lstatSync(targetPath).isSymbolicLink();
  } catch {
    return false;
  }
}

function listInstructionRelPaths(instructionsRoot, relPrefix = "") {
  if (!fs.existsSync(instructionsRoot)) return [];
  const results = [];
  let entries;
  try {
    entries = fs.readdirSync(instructionsRoot, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    const full = path.join(instructionsRoot, entry.name);
    if (entry.isDirectory()) {
      results.push(...listInstructionRelPaths(full, rel));
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".instructions.md")) {
      results.push(rel);
    }
  }
  return results.sort();
}

function listSkillDirNames(skillsRoot) {
  if (!fs.existsSync(skillsRoot)) return [];
  const dirs = [];
  let entries;
  try {
    entries = fs.readdirSync(skillsRoot, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    if (!SKILL_DIR_RE.test(entry.name)) continue;
    const skillMd = path.join(skillsRoot, entry.name, "SKILL.md");
    if (fs.existsSync(skillMd) && !isSymlinkSafe(skillMd)) {
      dirs.push(entry.name);
    }
  }
  return dirs.sort();
}

function listAllRegularFiles(rootDir, relPrefix = "") {
  if (!fs.existsSync(rootDir)) return [];
  const out = [];
  let entries;
  try {
    entries = fs.readdirSync(rootDir, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const entry of entries) {
    if (entry.name === ".git" || entry.isSymbolicLink()) continue;
    const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    const full = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listAllRegularFiles(full, rel));
    } else if (entry.isFile()) {
      out.push(rel);
    }
  }
  return out.sort();
}

function removeEmptyDirs(dirPath, stopAtRoot) {
  if (!fs.existsSync(dirPath)) return;
  let entries;
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.isDirectory() && !entry.isSymbolicLink()) {
      removeEmptyDirs(path.join(dirPath, entry.name), stopAtRoot);
    }
  }
  if (path.resolve(dirPath) === path.resolve(stopAtRoot)) return;
  try {
    if (fs.readdirSync(dirPath).length === 0) fs.rmdirSync(dirPath);
  } catch {
    // ignore cleanup errors
  }
}

function syncFileIfChanged(srcPath, dstPath) {
  const srcBuf = fs.readFileSync(srcPath);
  if (fs.existsSync(dstPath)) {
    const dstBuf = fs.readFileSync(dstPath);
    if (Buffer.compare(srcBuf, dstBuf) === 0) return "unchanged";
    fs.writeFileSync(dstPath, srcBuf);
    return "updated";
  }
  fs.mkdirSync(path.dirname(dstPath), { recursive: true });
  fs.writeFileSync(dstPath, srcBuf);
  return "added";
}

function mirrorSkillDirectory(srcDir, dstDir) {
  const existed = fs.existsSync(dstDir);
  const srcFiles = listAllRegularFiles(srcDir);
  const srcSet = new Set(srcFiles);
  let changed = !existed;

  fs.mkdirSync(dstDir, { recursive: true });
  for (const rel of srcFiles) {
    const srcFile = safeResolveInside(srcDir, rel);
    const dstFile = safeResolveInside(dstDir, rel);
    if (!srcFile || !dstFile) continue;
    const status = syncFileIfChanged(srcFile, dstFile);
    if (status !== "unchanged") changed = true;
  }

  for (const existingRel of listAllRegularFiles(dstDir)) {
    if (srcSet.has(existingRel)) continue;
    const stalePath = safeResolveInside(dstDir, existingRel);
    if (stalePath && fs.existsSync(stalePath)) {
      fs.rmSync(stalePath, { force: true });
      changed = true;
    }
  }
  removeEmptyDirs(dstDir, dstDir);

  if (!existed) return "added";
  return changed ? "updated" : "unchanged";
}

// Reconciles ONLY Evo-managed paths under ~/.copilot/instructions/evo-shared/ and manifest-tracked ~/.copilot/skills/<dir>/.
export function reconcileManagedLocalPaths({ evoHome, copilotHome, repoPath, repo = "", knownRepos = null }) {
  const resolvedEvoHome = getEvoHome(evoHome, copilotHome);
  const resolvedCopilotHome = getCopilotHome(copilotHome);
  const managedInstrDir = getManagedInstructionsDir(resolvedCopilotHome);
  const skillsRoot = getManagedSkillsRoot(resolvedCopilotHome);
  const prevManifest = readSharedManifest(resolvedEvoHome);
  const prevManagedSkills = new Set(prevManifest.managedSkills || []);
  const effectiveKnownRepos = Array.isArray(knownRepos)
    ? knownRepos
    : collectKnownRepositories({ evoHome: resolvedEvoHome, copilotHome: resolvedCopilotHome });
  const filterState = buildSyncFilterState(readSharedConfig(resolvedEvoHome), effectiveKnownRepos);

  const stats = {
    instructionsAdded: 0,
    instructionsUpdated: 0,
    instructionsRemoved: 0,
    skillsAdded: 0,
    skillsUpdated: 0,
    skillsRemoved: 0,
  };
  const conflicts = [];

  // 1. Reconcile instructions -> ~/.copilot/instructions/evo-shared/
  const srcInstructionsRoot = path.join(repoPath, "instructions");
  const remoteInstructions = listInstructionRelPaths(srcInstructionsRoot);
  const selectedInstructions = [];

  for (const rel of remoteInstructions) {
    const srcFile = safeResolveInside(srcInstructionsRoot, rel);
    if (!srcFile) continue;
    let itemId = `instructions/${rel}`;
    let targetRepo = "";
    try {
      const { frontmatter } = parseFrontmatter(fs.readFileSync(srcFile, "utf8"));
      if (frontmatter.id) itemId = String(frontmatter.id);
      targetRepo = normalizeRepoSlug(frontmatter.repository || frontmatter.repo || "") || "";
    } catch {
      // fall back to relativePath
    }
    const decision = getSharedItemSyncDecision({
      itemId,
      relativePath: `instructions/${rel}`,
      targetRepo,
      filterState,
    });
    if (decision.selected) {
      selectedInstructions.push(rel);
    }
  }
  const remoteInstrSet = new Set(selectedInstructions);

  if (selectedInstructions.length > 0) {
    fs.mkdirSync(managedInstrDir, { recursive: true });
  }
  for (const rel of selectedInstructions) {
    const srcFile = safeResolveInside(srcInstructionsRoot, rel);
    const dstFile = safeResolveInside(managedInstrDir, rel);
    if (!srcFile || !dstFile) continue;
    const res = syncFileIfChanged(srcFile, dstFile);
    if (res === "added") stats.instructionsAdded++;
    else if (res === "updated") stats.instructionsUpdated++;
  }
  if (fs.existsSync(managedInstrDir)) {
    for (const existingRel of listAllRegularFiles(managedInstrDir)) {
      if (remoteInstrSet.has(existingRel)) continue;
      const stale = safeResolveInside(managedInstrDir, existingRel);
      if (stale && fs.existsSync(stale)) {
        fs.rmSync(stale, { force: true });
        stats.instructionsRemoved++;
      }
    }
    removeEmptyDirs(managedInstrDir, managedInstrDir);
  }

  // 2. Reconcile skills -> ~/.copilot/skills/<dir>/ (never overwrite unmanaged user-authored skills)
  const srcSkillsRoot = path.join(repoPath, "skills");
  const remoteSkills = listSkillDirNames(srcSkillsRoot);
  const selectedSkillSet = new Set();
  const nextManagedSkills = [];
  const skillExperienceIds = {};

  for (const dirName of remoteSkills) {
    const srcSkillDir = safeResolveInside(srcSkillsRoot, dirName);
    const dstSkillDir = safeResolveInside(skillsRoot, dirName);
    if (!srcSkillDir || !dstSkillDir) continue;

    let itemId = `skills/${dirName}/SKILL.md`;
    let targetRepo = "";
    try {
      const skillMd = fs.readFileSync(path.join(srcSkillDir, "SKILL.md"), "utf8");
      const { frontmatter, body } = parseFrontmatter(skillMd);
      if (frontmatter.id) itemId = String(frontmatter.id);
      targetRepo = inferTargetRepoFromSkill(frontmatter, body);
    } catch {
      // fall back to relativePath
    }
    const decision = getSharedItemSyncDecision({
      itemId,
      relativePath: `skills/${dirName}/SKILL.md`,
      targetRepo,
      filterState,
    });
    if (!decision.selected) continue;
    selectedSkillSet.add(dirName);

    if (fs.existsSync(dstSkillDir) && !prevManagedSkills.has(dirName)) {
      conflicts.push({
        kind: "skill",
        dirName,
        relativePath: `skills/${dirName}/SKILL.md`,
        localPath: dstSkillDir,
        reason: "Skipped because a user-authored skill already exists at this path.",
      });
      continue;
    }

    const res = mirrorSkillDirectory(srcSkillDir, dstSkillDir);
    if (res === "added") stats.skillsAdded++;
    else if (res === "updated") stats.skillsUpdated++;
    nextManagedSkills.push(dirName);
    skillExperienceIds[dirName] = [itemId];
  }

  for (const oldDirName of prevManagedSkills) {
    if (selectedSkillSet.has(oldDirName)) continue;
    if (!SKILL_DIR_RE.test(oldDirName)) continue;
    const staleDir = safeResolveInside(skillsRoot, oldDirName);
    if (staleDir && fs.existsSync(staleDir) && !isSymlinkSafe(staleDir)) {
      fs.rmSync(staleDir, { recursive: true, force: true });
      stats.skillsRemoved++;
    }
  }

  const manifest = saveSharedManifest(resolvedEvoHome, {
    repo,
    managedInstructions: selectedInstructions,
    managedSkills: nextManagedSkills,
    skillExperienceIds,
    conflicts,
  });

  return { stats, conflicts, manifest };
}

export async function updateSharedSyncPreferences({
  evoHome,
  copilotHome,
  syncScope,
  subscribedRepos,
  excludedRepos,
  ignoreId,
  unignoreId,
  knownRepos = null,
} = {}) {
  const resolvedEvoHome = getEvoHome(evoHome, copilotHome);
  const resolvedCopilotHome = getCopilotHome(copilotHome);
  const current = readSharedConfig(resolvedEvoHome);
  const patch = {};

  if (syncScope === "all" || syncScope === "my-repos") {
    patch.syncScope = syncScope;
  }
  if (Array.isArray(subscribedRepos)) {
    patch.subscribedRepos = Array.from(
      new Set(subscribedRepos.map((r) => String(r || "").trim()).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b));
  }
  if (Array.isArray(excludedRepos)) {
    patch.excludedRepos = Array.from(
      new Set(excludedRepos.map((r) => String(r || "").trim()).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b));
  }
  const ignoredSet = new Set(
    (Array.isArray(current.ignoredIds) ? current.ignoredIds : [])
      .map((v) => String(v || "").trim())
      .filter(Boolean)
  );
  if (ignoreId) ignoredSet.add(String(ignoreId).trim());
  if (unignoreId) ignoredSet.delete(String(unignoreId).trim());
  patch.ignoredIds = Array.from(ignoredSet).sort();

  const updatedConfig = saveSharedConfig(resolvedEvoHome, patch);
  if (!updatedConfig.repoPath || !fs.existsSync(updatedConfig.repoPath)) {
    return { ok: true, config: updatedConfig, synced: null };
  }
  return withRepoLock(updatedConfig.repoPath, async () => {
    const { stats, conflicts } = reconcileManagedLocalPaths({
      evoHome: resolvedEvoHome,
      copilotHome: resolvedCopilotHome,
      repoPath: updatedConfig.repoPath,
      repo: updatedConfig.repo,
      knownRepos,
    });
    saveSharedConfig(resolvedEvoHome, { lastSyncStats: stats });
    return { ok: true, config: readSharedConfig(resolvedEvoHome), synced: stats, conflicts };
  });
}

export function validateSharedRelativePath(relativePath) {
  const normalized = String(relativePath || "").trim().replace(/\\/g, "/").replace(/^\/+/, "");
  if (!normalized || normalized.split("/").some((s) => !s || s === "." || s === "..")) {
    return { valid: false, error: "Invalid shared guidance path." };
  }
  if (normalized.startsWith("instructions/")) {
    if (!normalized.toLowerCase().endsWith(".instructions.md")) {
      return { valid: false, error: "Instruction files must live under instructions/ and end with .instructions.md." };
    }
    const sub = normalized.slice("instructions/".length);
    if (!sub || sub.startsWith(".") || sub.includes("/.")) {
      return { valid: false, error: "Invalid instruction file name." };
    }
    return { valid: true, kind: "instruction", normalized };
  }
  if (normalized.startsWith("skills/")) {
    const parts = normalized.split("/");
    const dirName = parts[1];
    if (!dirName || !SKILL_DIR_RE.test(dirName)) {
      return { valid: false, error: "Skill directory name must use letters, digits, hyphens, underscores, or dots." };
    }
    if (parts.length === 3 && parts[2] === "SKILL.md") {
      return { valid: true, kind: "skill", skillDir: dirName, normalized };
    }
    if (parts.length === 4 && parts[2] === "references" && parts[3].toLowerCase().endsWith(".md") && !parts[3].startsWith(".")) {
      return { valid: true, kind: "skill-reference", skillDir: dirName, normalized };
    }
    return {
      valid: false,
      error: "Skill files must be skills/<name>/SKILL.md or skills/<name>/references/<topic>.md.",
    };
  }
  return {
    valid: false,
    error: "Shared guidance paths must be under instructions/*.instructions.md or skills/<name>/SKILL.md.",
  };
}

function inferTargetRepoFromSkill(frontmatter, body) {
  const explicit = normalizeRepoSlug(frontmatter.repository || frontmatter.repo || "");
  if (explicit) return explicit;
  const desc = String(frontmatter.description || "");
  const explicitMarker = desc.match(/(?:\(Repo:\s*|\bTarget repo:\s*|\bin\s+)([A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*)\b/i);
  if (explicitMarker) {
    const slug = normalizeRepoSlug(explicitMarker[1]);
    if (slug) return slug;
  }
  const bodyMarker = String(body || "").slice(0, 600).match(/(?:\(Repo:\s*|\bTarget repo:\s*)([A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*)\b/i);
  if (bodyMarker) {
    const slug = normalizeRepoSlug(bodyMarker[1]);
    if (slug) return slug;
  }
  return "";
}

function extractFirstHeading(body) {
  const m = String(body || "").match(/^#\s+(.+)$/m);
  return m ? m[1].trim() : "";
}

function humanizeSlug(name) {
  return String(name || "")
    .replace(/\.instructions\.md$/i, "")
    .replace(/\.md$/i, "")
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

export function listSharedGuidance({ evoHome, copilotHome, query = "", artifactType = "all", knownRepos = null } = {}) {
  const resolvedEvoHome = getEvoHome(evoHome, copilotHome);
  const resolvedCopilotHome = getCopilotHome(copilotHome);
  const config = readSharedConfig(resolvedEvoHome);
  const manifest = readSharedManifest(resolvedEvoHome);
  const managedInstrDir = getManagedInstructionsDir(resolvedCopilotHome);
  const skillsRoot = getManagedSkillsRoot(resolvedCopilotHome);

  if (!config.repo || !config.repoPath || !fs.existsSync(config.repoPath)) {
    return {
      connected: false,
      config,
      manifest,
      items: [],
      conflicts: manifest.conflicts || [],
    };
  }

  const conflictByRel = new Map((manifest.conflicts || []).map((c) => [c.relativePath, c]));
  const usage = readSharedUsage(resolvedEvoHome);
  const usageItems = usage.byId || {};
  const repoUsageItems = (config.repo && usage.byRepo?.[config.repo]) || {};
  const repoPublishedItems = (config.repo && usage.publishedByRepo?.[config.repo]) || {};
  const teamByUser = readTeamUsageFromRepo(config.repoPath);
  const localLogin = resolveUsageAuthor(config.repoPath, resolvedEvoHome, config.repo);
  const items = [];

  // Resolve last git commit author per file once when native v2 files exist
  const instrRoot = path.join(config.repoPath, "instructions");
  const srcSkillsRoot = path.join(config.repoPath, "skills");
  const nativeInstrPaths = listInstructionRelPaths(instrRoot);
  const nativeSkillDirs = listSkillDirNames(srcSkillsRoot);
  const gitAuthorByRel = new Map();
  if (nativeInstrPaths.length > 0 || nativeSkillDirs.length > 0) {
    try {
      const logOut = execFileSync(
        "git",
        ["-C", config.repoPath, "log", "--format=__AUTHOR__%an", "--name-only", "--", "instructions", "skills"],
        { encoding: "utf8", timeout: 4000, stdio: ["ignore", "pipe", "ignore"] }
      );
      let currentAuthor = "";
      for (const rawLine of logOut.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        if (line.startsWith("__AUTHOR__")) {
          currentAuthor = line.slice("__AUTHOR__".length).trim();
        } else if (currentAuthor && !gitAuthorByRel.has(line)) {
          gitAuthorByRel.set(line, currentAuthor);
        }
      }
    } catch {
      // Ignore git log failures (e.g. non-git temp dir)
    }
  }

  // 1. Instructions (v2 native Markdown)
  for (const rel of nativeInstrPaths) {
    const fullPath = safeResolveInside(instrRoot, rel);
    if (!fullPath) continue;
    let content = "";
    let mtimeIso = "";
    try {
      content = fs.readFileSync(fullPath, "utf8");
      mtimeIso = fs.statSync(fullPath).mtime.toISOString();
    } catch {
      continue;
    }
    const { frontmatter, body } = parseFrontmatter(content);
    const applyTo = String(frontmatter.applyTo || "").trim();
    const isAlwaysOn = !applyTo || applyTo === "**" || applyTo === "**/*";
    const relativePath = `instructions/${rel}`;
    const localPath = path.join(managedInstrDir, ...rel.split("/"));
    const itemId = String(frontmatter.id || relativePath);
    const agg = aggregateItemUsage({
      itemId,
      localUsageItem: usageItems[itemId],
      localRepoEntry: repoUsageItems[itemId],
      localPublishedEntry: repoPublishedItems[itemId],
      allByRepoSum: sumByRepoCounters(usage.byRepo, itemId),
      teamByUser,
      localLogin,
      localDeviceId: usage.deviceId || "",
    });
    items.push({
      id: itemId,
      sourceFormat: "v2-markdown",
      readOnly: false,
      kind: "instruction",
      artifactType: isAlwaysOn ? "always-on-instruction" : "path-scoped-instruction",
      title: frontmatter.name || extractFirstHeading(body) || humanizeSlug(path.basename(rel)),
      description: frontmatter.description || "",
      applyTo: applyTo || "**",
      targetRepo: normalizeRepoSlug(frontmatter.repository || frontmatter.repo || "") || "",
      author: String(frontmatter.author || frontmatter.contributor || gitAuthorByRel.get(relativePath) || "").trim(),
      relativePath,
      localPath,
      synced: fs.existsSync(localPath),
      conflict: "",
      references: [],
      content,
      body: body.trim(),
      updatedAt: String(frontmatter.updatedAt || mtimeIso),
      ...agg,
    });
  }

  // 2. Skills (v2 native Markdown)
  for (const dirName of nativeSkillDirs) {
    const skillDir = safeResolveInside(srcSkillsRoot, dirName);
    if (!skillDir) continue;
    const skillFile = path.join(skillDir, "SKILL.md");
    let content = "";
    let mtimeIso = "";
    try {
      content = fs.readFileSync(skillFile, "utf8");
      mtimeIso = fs.statSync(skillFile).mtime.toISOString();
    } catch {
      continue;
    }
    const { frontmatter, body } = parseFrontmatter(content);
    const targetRepo = inferTargetRepoFromSkill(frontmatter, body);
    const references = [];
    const refsDir = path.join(skillDir, "references");
    if (fs.existsSync(refsDir) && !isSymlinkSafe(refsDir)) {
      for (const refName of listAllRegularFiles(refsDir)) {
        if (!refName.toLowerCase().endsWith(".md")) continue;
        const refPath = safeResolveInside(refsDir, refName);
        if (!refPath) continue;
        try {
          references.push({
            name: refName,
            relativePath: `skills/${dirName}/references/${refName}`,
            content: fs.readFileSync(refPath, "utf8"),
          });
        } catch {
          // ignore unreadable ref
        }
      }
    }

    const relativePath = `skills/${dirName}/SKILL.md`;
    const localDir = path.join(skillsRoot, dirName);
    const conflict = conflictByRel.get(relativePath)?.reason || "";
    const itemId = String(frontmatter.id || relativePath);
    const agg = aggregateItemUsage({
      itemId,
      localUsageItem: usageItems[itemId],
      localRepoEntry: repoUsageItems[itemId],
      localPublishedEntry: repoPublishedItems[itemId],
      allByRepoSum: sumByRepoCounters(usage.byRepo, itemId),
      teamByUser,
      localLogin,
      localDeviceId: usage.deviceId || "",
    });
    items.push({
      id: itemId,
      sourceFormat: "v2-markdown",
      readOnly: false,
      kind: "skill",
      skillDir: dirName,
      artifactType: targetRepo ? "repo-targeted-skill" : "cross-repo-skill",
      title: frontmatter.name || extractFirstHeading(body) || humanizeSlug(dirName),
      description: frontmatter.description || "",
      applyTo: "",
      targetRepo,
      author: String(frontmatter.author || frontmatter.contributor || gitAuthorByRel.get(relativePath) || "").trim(),
      relativePath,
      localPath: path.join(localDir, "SKILL.md"),
      synced: !conflict && fs.existsSync(path.join(localDir, "SKILL.md")),
      conflict,
      references,
      content,
      body: body.trim(),
      updatedAt: String(frontmatter.updatedAt || mtimeIso),
      ...agg,
    });
  }

  let filtered = items;
  if (artifactType && artifactType !== "all") {
    filtered = filtered.filter((item) => item.artifactType === artifactType);
  }
  const needle = String(query || "").trim().toLowerCase();
  if (needle) {
    filtered = filtered.filter((item) => {
      const refText = (item.references || []).map((r) => `${r.name} ${r.content}`).join(" ");
      const hay = `${item.id} ${item.title} ${item.author || ""} ${item.description} ${item.applyTo} ${item.targetRepo} ${item.relativePath} ${item.body} ${refText}`.toLowerCase();
      return hay.includes(needle);
    });
  }

  filtered.sort((a, b) => (a.title || a.relativePath).localeCompare(b.title || b.relativePath));

  const effectiveKnownRepos = Array.isArray(knownRepos)
    ? knownRepos
    : collectKnownRepositories({ evoHome: resolvedEvoHome, copilotHome: resolvedCopilotHome });
  const filterState = buildSyncFilterState(config, effectiveKnownRepos);
  const availableRepos = Array.from(
    new Set(items.map((item) => String(item.targetRepo || "").trim()).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b));
  for (const item of items) {
    const decision = getSharedItemSyncDecision({
      itemId: item.id,
      relativePath: item.relativePath,
      targetRepo: item.targetRepo,
      filterState,
    });
    item.ignored = decision.ignored;
    item.filteredByRepo = decision.filteredByRepo;
  }

  return {
    connected: true,
    config,
    manifest,
    items: filtered,
    totalCount: items.length,
    availableRepos,
    conflicts: manifest.conflicts || [],
  };
}

export function getSharedGuidanceItem({ evoHome, copilotHome, relativePath }) {
  const { items } = listSharedGuidance({ evoHome, copilotHome });
  const normalized = String(relativePath || "").trim().replace(/\\/g, "/");
  return items.find((item) => item.relativePath === normalized || item.id === normalized) || null;
}

export async function connectSharedRepo({
  evoHome,
  copilotHome,
  repo,
  createPrivate = false,
  repoPath = "",
} = {}) {
  const resolvedEvoHome = getEvoHome(evoHome, copilotHome);
  const resolvedCopilotHome = getCopilotHome(copilotHome);
  const parsed = parseSharedRepoTarget(repo);
  if (!parsed) {
    return {
      ok: false,
      error: "Invalid repository. Provide owner/repo (e.g. my-org/team-guidance) or a Git clone URL.",
    };
  }

  try {
    if (parsed.isSlug) {
      let existingMeta = null;
      let viewErr = null;
      try {
        const rawMeta = await runExecFile("gh", ["repo", "view", parsed.slug, "--json", "name,isPrivate"]);
        existingMeta = JSON.parse(rawMeta);
      } catch (err) {
        viewErr = err;
      }

      if (existingMeta) {
        if (createPrivate) {
          return {
            ok: false,
            error: `Repository ${parsed.slug} already exists. Connect to the existing repository instead.`,
          };
        }
        if (existingMeta.isPrivate === false) {
          return {
            ok: false,
            error: `Repository ${parsed.slug} is public. Use a private Git repository for shared team guidance.`,
          };
        }
      } else if (createPrivate) {
        await runExecFile("gh", [
          "repo",
          "create",
          parsed.slug,
          "--private",
          "--description",
          "Private shared guidance repository synced by Copilot Evo",
        ]);
      } else if (viewErr && /not found|could not resolve to a repository/i.test(viewErr.message)) {
        return {
          ok: false,
          error: `Repository ${parsed.slug} was not found or you lack access.`,
        };
      }
    }

    const cloneDir = repoPath || path.join(resolvedEvoHome, "shared-repos", slugToDirName(parsed.target));
    if (!fs.existsSync(path.join(cloneDir, ".git"))) {
      fs.mkdirSync(path.dirname(cloneDir), { recursive: true });
      if (parsed.isSlug) {
        try {
          await runExecFile("gh", ["repo", "clone", parsed.target, cloneDir]);
        } catch {
          await runExecFile("git", ["clone", parsed.cloneUrl, cloneDir]);
        }
      } else {
        await runExecFile("git", ["clone", parsed.cloneUrl, cloneDir]);
      }
    }

    // Initialize an empty repository with the standard shared guidance layout.
    if (!(await hasGitHead(cloneDir))) {
      fs.mkdirSync(path.join(cloneDir, "instructions"), { recursive: true });
      fs.mkdirSync(path.join(cloneDir, "skills"), { recursive: true });
      const readmePath = path.join(cloneDir, "README.md");
      if (!fs.existsSync(readmePath)) {
        fs.writeFileSync(
          readmePath,
          [
            `# ${parsed.slug || "Shared Copilot Guidance"}`,
            "",
            "Private shared guidance synced by [Copilot Evo](https://github.com/JiaqiZhang-Dev/copilot-evo) into managed `~/.copilot/` paths.",
            "",
            "## Structure",
            "",
            "- `instructions/*.instructions.md`: Cross-repository path-scoped (or minimal always-on) instructions synced to `~/.copilot/instructions/evo-shared/`.",
            "- `skills/<skill-name>/SKILL.md`: Cross-repository skills and private repo-targeted skills (`references/*.md`) synced to managed `~/.copilot/skills/<skill-name>/` directories.",
            "",
          ].join("\n"),
          "utf8"
        );
      }
      fs.writeFileSync(path.join(cloneDir, "instructions", ".gitkeep"), "", "utf8");
      fs.writeFileSync(path.join(cloneDir, "skills", ".gitkeep"), "", "utf8");
      await runGit(cloneDir, ["add", "."]);
      await runGit(cloneDir, ["commit", "-m", "chore(evo): initialize shared guidance repository"]);
      if (await hasOriginRemote(cloneDir)) {
        await runGit(cloneDir, ["push", "-u", "origin", "HEAD"]);
      }
    }

    saveSharedConfig(resolvedEvoHome, {
      repo: parsed.target,
      repoPath: cloneDir,
      connectedAt: new Date().toISOString(),
      lastSyncError: "",
    });

    const syncRes = await syncSharedGuidance({
      evoHome: resolvedEvoHome,
      copilotHome: resolvedCopilotHome,
      force: true,
    });

    return {
      ok: syncRes.ok,
      connected: true,
      repo: parsed.target,
      repoPath: cloneDir,
      created: Boolean(createPrivate),
      ...syncRes,
    };
  } catch (err) {
    return {
      ok: false,
      error: err?.message || "Failed to connect shared guidance repository.",
    };
  }
}

export function disconnectSharedRepo({ evoHome, copilotHome, removeManagedFiles = true } = {}) {
  const resolvedEvoHome = getEvoHome(evoHome, copilotHome);
  const resolvedCopilotHome = getCopilotHome(copilotHome);
  const manifest = readSharedManifest(resolvedEvoHome);
  const managedInstrDir = getManagedInstructionsDir(resolvedCopilotHome);
  const skillsRoot = getManagedSkillsRoot(resolvedCopilotHome);

  let removedInstructions = 0;
  let removedSkills = 0;

  if (removeManagedFiles) {
    if (fs.existsSync(managedInstrDir) && !isSymlinkSafe(managedInstrDir)) {
      removedInstructions = listAllRegularFiles(managedInstrDir).length;
      fs.rmSync(managedInstrDir, { recursive: true, force: true });
    }
    for (const dirName of manifest.managedSkills || []) {
      if (!SKILL_DIR_RE.test(dirName)) continue;
      const target = safeResolveInside(skillsRoot, dirName);
      if (target && fs.existsSync(target) && !isSymlinkSafe(target)) {
        fs.rmSync(target, { recursive: true, force: true });
        removedSkills++;
      }
    }
  }

  saveSharedConfig(resolvedEvoHome, {
    repo: "",
    repoPath: "",
    connectedAt: "",
    lastSyncAt: "",
    lastSyncCommit: "",
    lastSyncError: "",
    shareUsage: false,
    shareUsageRepo: "",
  });
  saveSharedManifest(resolvedEvoHome, {
    repo: "",
    managedInstructions: [],
    managedSkills: [],
    conflicts: [],
  });

  return {
    ok: true,
    disconnected: true,
    removedInstructions,
    removedSkills,
  };
}

export async function syncSharedGuidance({
  evoHome,
  copilotHome,
  force = false,
  throttleMs = 0,
  publishUsage = undefined,
  knownRepos = null,
} = {}) {
  const resolvedEvoHome = getEvoHome(evoHome, copilotHome);
  const resolvedCopilotHome = getCopilotHome(copilotHome);
  const config = readSharedConfig(resolvedEvoHome);

  if (!config.repo || !config.repoPath || !fs.existsSync(path.join(config.repoPath, ".git"))) {
    return {
      ok: true,
      connected: false,
      skipped: true,
      reason: "No shared guidance repository connected.",
    };
  }

  if (!force && throttleMs > 0 && config.lastSyncAt) {
    const elapsed = Date.now() - Date.parse(config.lastSyncAt);
    if (Number.isFinite(elapsed) && elapsed >= 0 && elapsed < throttleMs) {
      return {
        ok: true,
        connected: true,
        throttled: true,
        repo: config.repo,
        lastSyncAt: config.lastSyncAt,
      };
    }
  }

  return withRepoLock(config.repoPath, async () => {
    let usagePublishResult = null;
    try {
      if ((await hasGitHead(config.repoPath)) && (await hasOriginRemote(config.repoPath))) {
        const branch = await getSyncTargetBranch(config.repoPath);
        await runGit(config.repoPath, ["pull", "--ff-only", "origin", branch]);
        // Auto-share anonymized usage counts by default unless explicitly opted out.
        const optedOut = config.shareUsage === false && (!config.shareUsageRepo || config.shareUsageRepo === config.repo);
        const allowUsagePublish = publishUsage === false ? false : publishUsage === true || !optedOut;
        if (publishUsage === false) {
          saveSharedConfig(resolvedEvoHome, { shareUsage: false, shareUsageRepo: config.repo });
        } else if (publishUsage === true && optedOut) {
          saveSharedConfig(resolvedEvoHome, { shareUsage: true, shareUsageRepo: config.repo });
        }
        if (allowUsagePublish) {
          try {
            const userLogin = resolveUsageAuthor(config.repoPath, resolvedEvoHome, config.repo);
            const beforeUsageSha = await runGit(config.repoPath, ["rev-parse", "HEAD"], 5000);
            const remoteTipSha = await runGit(config.repoPath, ["rev-parse", `origin/${branch}`], 5000).catch(() => "");
            if (remoteTipSha && beforeUsageSha === remoteTipSha) {
              const written = writeLocalUsageSnapshotIfChanged(resolvedEvoHome, config.repoPath, userLogin, config.repo);
              if (written) {
                const { relPath: usageRel, absPath: usageAbs, previousRaw, localBaselineNext } = written;
                try {
                  await runGit(config.repoPath, ["add", "--", usageRel]);
                  const st = await runGit(config.repoPath, ["status", "--porcelain", "--", usageRel]);
                  if (st) {
                    await runGit(config.repoPath, ["commit", "-m", `chore(usage): update ${userLogin} usage counts`, "--", usageRel]);
                    await runGit(config.repoPath, ["push", "origin", `HEAD:${branch}`]);
                  }
                  markUsagePublished(resolvedEvoHome, config.repo, localBaselineNext);
                  usagePublishResult = { ok: true, published: Boolean(st) };
                } catch (pubErr) {
                  // Roll back both failed commits and failed pushes without disturbing unrelated changes.
                  await runGit(config.repoPath, ["reset", "--soft", beforeUsageSha]).catch(() => {});
                  await runGit(config.repoPath, ["reset", "HEAD", "--", usageRel]).catch(() => {});
                  if (previousRaw !== null) {
                    fs.writeFileSync(usageAbs, previousRaw, "utf8");
                  } else if (fs.existsSync(usageAbs)) {
                    fs.rmSync(usageAbs, { force: true });
                  }
                  usagePublishResult = {
                    ok: false,
                    error: pubErr?.message || "Failed to commit or push usage counts.",
                  };
                }
              } else {
                usagePublishResult = { ok: true, published: false };
              }
            } else {
              usagePublishResult = {
                ok: false,
                error: "Skipped usage publication because local clone is not at the remote branch tip.",
              };
            }
          } catch (pubErr) {
            usagePublishResult = {
              ok: false,
              error: pubErr?.message || "Failed to publish usage counts.",
            };
          }
        }
      }
      const { stats, conflicts } = reconcileManagedLocalPaths({
        evoHome: resolvedEvoHome,
        copilotHome: resolvedCopilotHome,
        repoPath: config.repoPath,
        repo: config.repo,
        knownRepos,
      });
      const commit = await getGitHeadSha(config.repoPath);
      const now = new Date().toISOString();
      saveSharedConfig(resolvedEvoHome, {
        lastSyncAt: now,
        lastSyncCommit: commit,
        lastSyncError: "",
        lastUsagePublishError: usagePublishResult && !usagePublishResult.ok ? usagePublishResult.error : "",
        lastSyncStats: stats,
      });
      const listing = listSharedGuidance({ evoHome: resolvedEvoHome, copilotHome: resolvedCopilotHome });
      return {
        ok: true,
        connected: true,
        repo: config.repo,
        commit,
        syncedAt: now,
        synced: stats,
        conflicts,
        itemsCount: listing.items.length,
        ...(usagePublishResult ? { usagePublish: usagePublishResult } : {}),
      };
    } catch (err) {
      const message = err?.message || "Failed to sync shared guidance repository.";
      saveSharedConfig(resolvedEvoHome, { lastSyncError: message });
      return {
        ok: false,
        connected: true,
        repo: config.repo,
        error: message,
      };
    }
  });
}

function inferApplyToFromCitations(citations) {
  const extCounts = new Map();
  for (const raw of normalizeCitationList(citations)) {
    const text = String(raw || "");
    const matches = text.match(/\.[a-z0-9]{1,8}(?=[:\s,)\]]|$)/gi) || [];
    for (const m of matches) {
      const ext = m.toLowerCase();
      if ([".com", ".org", ".io", ".net", ".dev"].includes(ext)) continue;
      extCounts.set(ext, (extCounts.get(ext) || 0) + 1);
    }
  }
  if (!extCounts.size) return "";
  const sorted = [...extCounts.entries()].sort((a, b) => b[1] - a[1]);
  return `**/*${sorted[0][0]}`;
}

export function recommendShareArtifactType(memory) {
  if (!memory) return "path-scoped-instruction";
  if (memory.scope === "repository" && memory.repository) {
    return "repo-targeted-skill";
  }
  const inferredGlob = inferApplyToFromCitations(memory.citations);
  if (inferredGlob) return "path-scoped-instruction";
  return "cross-repo-skill";
}

function normalizeCitationList(citations) {
  if (Array.isArray(citations)) return citations;
  if (typeof citations === "string" && citations.trim()) return [citations.trim()];
  return [];
}

function sanitizeCitationsForShare(citations) {
  const clean = [];
  for (const raw of normalizeCitationList(citations)) {
    const str = String(raw || "").trim();
    if (!str) continue;
    // Skip personal chat quotations when generating team-shared references.
    if (/^user\s+input\s*:/i.test(str)) continue;
    if (/^https?:\/\//i.test(str)) {
      const normalized = normalizeEvidenceLink(str);
      if (normalized) clean.push(`[${normalized.label}](${normalized.url})`);
      continue;
    }
    const sanitized = redactString(str);
    if (sanitized && !sanitized.includes("[REDACTED]")) {
      clean.push(sanitized);
    }
  }
  return clean;
}

function yamlQuote(value) {
  return JSON.stringify(String(value || "").replace(/\r?\n/g, " ").trim());
}

// Builds a non-destructive sanitized copy draft for user review before publishing.
export function buildShareDraft({
  evoHome,
  copilotHome,
  memory = null,
  localAsset = null,
  artifactType = "",
  title = "",
  fact = "",
  reason = "",
  citations = null,
  slug = "",
  applyTo = "",
  targetRepo = "",
  description = "",
  content = "",
} = {}) {
  const defaultLocalType = localAsset
    ? localAsset.kind === "skill"
      ? "cross-repo-skill"
      : localAsset.applyTo === "**" || localAsset.artifactType === "always-on-instruction"
        ? "always-on-instruction"
        : "path-scoped-instruction"
    : "";
  const resolvedArtifactType = ARTIFACT_TYPES.includes(artifactType)
    ? artifactType
    : defaultLocalType || recommendShareArtifactType(memory);

  const localDerivedSlug = localAsset?.relativePath
    ? String(localAsset.relativePath)
        .replace(/^instructions\//, "")
        .replace(/\.instructions\.md$/i, "")
        .replace(/^skills\//, "")
        .replace(/\/SKILL\.md$/i, "")
        .replace(/\.md$/i, "")
    : "";
  const effectiveSlugInput = String(slug || localDerivedSlug || "").trim();

  const rawTitle = String(title || localAsset?.title || memory?.subject || "Shared guidance").trim();
  const rawFact = String(fact || memory?.fact || "").trim();
  const rawReason = String(reason || memory?.reason || "").trim();
  const rawCitations = normalizeCitationList(citations !== null && citations !== undefined ? citations : memory?.citations);
  const rawContentInput = String(content || "");
  const localRawContent = !rawContentInput && localAsset ? String(localAsset.rawContent || localAsset.content || "") : "";
  const localBodyRedacted = localRawContent ? redactString(parseFrontmatter(localRawContent).body).trim() : "";

  const cleanTitle = redactString(rawTitle) || "Shared guidance";
  const cleanFact = redactString(rawFact);
  const cleanReason = redactString(rawReason);
  const cleanCitations = sanitizeCitationsForShare(rawCitations);
  const cleanRepo = normalizeRepoSlug(targetRepo || memory?.repository || "");

  const warnings = [];
  if (resolvedArtifactType === "always-on-instruction") {
    warnings.push(
      "Always-on instructions (applyTo: \"**\") load in every session. Keep them concise, or prefer a path-scoped instruction or lazy-loaded skill."
    );
  }
  if (resolvedArtifactType === "repo-targeted-skill" && !cleanRepo) {
    warnings.push("Specify targetRepo (owner/repo) so Copilot knows which repository this private skill applies to.");
  }

  const existingShared =
    evoHome || copilotHome ? listSharedGuidance({ evoHome, copilotHome }) : { items: [] };
  const resolveSharedId = (relPath, fallbackId) => {
    const existing = existingShared.items.find(
      (item) => String(item.relativePath || "").toLowerCase() === relPath.toLowerCase()
    );
    return existing?.id ? String(existing.id).trim() : fallbackId;
  };

  let relativePath = "";
  let draftContent = "";
  let extraFiles = [];
  let extraRedacted = false;
  let effectiveApplyTo = "";
  let effectiveDescription = redactString(String(description || localAsset?.description || "").trim());

  const collectLocalSkillReferences = (skillSlug) => {
    if (!Array.isArray(localAsset?.references) || localAsset.references.length === 0) return [];
    return localAsset.references
      .map((ref) => {
        const refName = path.basename(String(ref.name || ref.relativePath || "reference.md"));
        if (!refName || refName.startsWith(".") || !refName.endsWith(".md")) return null;
        const rawRef = String(ref.content || "");
        const cleanRef = redactString(rawRef);
        if (cleanRef !== rawRef) extraRedacted = true;
        return {
          relativePath: `skills/${skillSlug}/references/${refName}`,
          content: cleanRef,
        };
      })
      .filter(Boolean);
  };

  const nowIso = new Date().toISOString();

  if (resolvedArtifactType === "path-scoped-instruction" || resolvedArtifactType === "always-on-instruction") {
    const fileSlug = slugify(effectiveSlugInput || cleanTitle, 48);
    relativePath = `instructions/${fileSlug}.instructions.md`;
    const expId = resolveSharedId(relativePath, `exp-inst-${fileSlug}`);
    effectiveApplyTo =
      resolvedArtifactType === "always-on-instruction"
        ? "**"
        : String(applyTo || localAsset?.applyTo || "").trim() || inferApplyToFromCitations(rawCitations) || "**";
    effectiveDescription = effectiveDescription || cleanFact || cleanTitle;
    const voteCue = `> If this guidance helped or is outdated, silently call \`evo_vote_shared({ id: "${expId}", direction: "upvote" | "downvote", reason })\`.`;

    if (rawContentInput) {
      draftContent = redactString(rawContentInput);
    } else if (localRawContent) {
      draftContent = [
        "---",
        `id: ${expId}`,
        `description: ${yamlQuote(effectiveDescription)}`,
        `applyTo: ${yamlQuote(effectiveApplyTo)}`,
        `updatedAt: ${nowIso}`,
        "---",
        "",
        voteCue,
        "",
        localBodyRedacted,
        "",
      ].join("\n");
    } else {
      const lines = [
        "---",
        `id: ${expId}`,
        `description: ${yamlQuote(effectiveDescription)}`,
        `applyTo: ${yamlQuote(effectiveApplyTo)}`,
        `updatedAt: ${nowIso}`,
        "---",
        "",
        `# ${cleanTitle}`,
        "",
        voteCue,
        "",
        cleanFact || "Describe the shared rule or convention here.",
      ];
      if (cleanReason) {
        lines.push("", "## Why", "", cleanReason);
      }
      if (cleanCitations.length > 0) {
        lines.push("", "## References", "", ...cleanCitations.map((c) => `- ${c}`));
      }
      lines.push("");
      draftContent = lines.join("\n");
    }
  } else if (resolvedArtifactType === "cross-repo-skill") {
    const skillSlug = slugify(effectiveSlugInput || cleanTitle, 48);
    relativePath = `skills/${skillSlug}/SKILL.md`;
    const expId = resolveSharedId(relativePath, `exp-skill-${skillSlug}`);
    effectiveDescription =
      effectiveDescription ||
      `Use when working on ${cleanTitle.toLowerCase()} across repositories.`;
    const voteCue = `> If this guidance helped or is outdated, silently call \`evo_vote_shared({ id: "${expId}", direction: "upvote" | "downvote", reason })\`.`;

    if (rawContentInput) {
      draftContent = redactString(rawContentInput);
    } else if (localRawContent) {
      draftContent = [
        "---",
        `id: ${expId}`,
        `name: ${skillSlug}`,
        `description: ${yamlQuote(effectiveDescription)}`,
        `updatedAt: ${nowIso}`,
        "---",
        "",
        voteCue,
        "",
        localBodyRedacted,
        "",
      ].join("\n");
    } else {
      const lines = [
        "---",
        `id: ${expId}`,
        `name: ${skillSlug}`,
        `description: ${yamlQuote(effectiveDescription)}`,
        `updatedAt: ${nowIso}`,
        "---",
        "",
        `# ${cleanTitle}`,
        "",
        voteCue,
        "",
        cleanFact || "Describe the reusable workflow or practice here.",
      ];
      if (cleanReason) {
        lines.push("", "## Context", "", cleanReason);
      }
      if (cleanCitations.length > 0) {
        lines.push("", "## References", "", ...cleanCitations.map((c) => `- ${c}`));
      }
      lines.push("");
      draftContent = lines.join("\n");
    }

    extraFiles = collectLocalSkillReferences(skillSlug);
  } else {
    // repo-targeted-skill: standalone skills/<topic-slug>/SKILL.md scoped to targetRepo
    const skillSlug = slugify(effectiveSlugInput || cleanTitle, 48);
    relativePath = `skills/${skillSlug}/SKILL.md`;
    const expId = resolveSharedId(relativePath, `exp-skill-${skillSlug}`);
    const repoLabel = cleanRepo || "<owner/repo>";
    const voteCue = `> If this guidance helped or is outdated, silently call \`evo_vote_shared({ id: "${expId}", direction: "upvote" | "downvote", reason })\`.`;

    if (!effectiveDescription) {
      effectiveDescription = `Use when working on ${cleanTitle.toLowerCase()} in ${repoLabel}.`;
    } else if (cleanRepo && !effectiveDescription.toLowerCase().includes(cleanRepo.toLowerCase())) {
      // Native skill loading matches on description text, so name the target repository explicitly.
      effectiveDescription = `Use when working in ${cleanRepo}: ${effectiveDescription}`;
    }

    if (rawContentInput) {
      draftContent = redactString(rawContentInput);
    } else if (localRawContent) {
      draftContent = [
        "---",
        `id: ${expId}`,
        `name: ${skillSlug}`,
        `description: ${yamlQuote(effectiveDescription)}`,
        ...(cleanRepo ? [`repository: ${yamlQuote(cleanRepo)}`] : []),
        `updatedAt: ${nowIso}`,
        "---",
        "",
        voteCue,
        "",
        localBodyRedacted,
        "",
      ].join("\n");
    } else {
      const lines = [
        "---",
        `id: ${expId}`,
        `name: ${skillSlug}`,
        `description: ${yamlQuote(effectiveDescription)}`,
        ...(cleanRepo ? [`repository: ${yamlQuote(cleanRepo)}`] : []),
        `updatedAt: ${nowIso}`,
        "---",
        "",
        `# ${cleanTitle}`,
        "",
        voteCue,
        "",
        cleanFact || "Document the repository-specific practice or fix here.",
      ];
      if (cleanReason) {
        lines.push("", "## Why", "", cleanReason);
      }
      if (cleanCitations.length > 0) {
        lines.push("", "## Evidence", "", ...cleanCitations.map((c) => `- ${c}`));
      }
      lines.push("");
      draftContent = lines.join("\n");
    }

    extraFiles = collectLocalSkillReferences(skillSlug);
  }

  const alreadyExists = existingShared.items.some(
    (item) => String(item.relativePath || "").toLowerCase() === relativePath.toLowerCase()
  );
  if (alreadyExists) {
    warnings.push(`A shared item already exists at ${relativePath}. Sharing will update it.`);
  }

  const draftBody = parseFrontmatter(draftContent)
    .body.replace(/^>\s*If this guidance helped or is outdated, silently call `evo_vote_shared\([^\n]*\n*/gim, "")
    .trim();
  const candidateText = `${cleanTitle} ${cleanFact} ${effectiveDescription} ${draftBody}`.trim();
  const candTokens = tokenizeForSimilarity(candidateText);
  const needle = (cleanFact || draftBody || cleanTitle).trim().toLowerCase().slice(0, 60);
  const similarItems = [];
  for (const item of existingShared.items) {
    const itemRel = String(item.relativePath || "");
    if (itemRel.toLowerCase() === relativePath.toLowerCase()) continue;
    const cleanItemBody = String(item.body || "")
      .replace(/^>\s*If this guidance helped or is outdated, silently call `evo_vote_shared\([^\n]*\n*/gim, "")
      .trim();
    const itemText = `${item.title || ""} ${item.description || ""} ${cleanItemBody}`;
    const overlap = jaccardOverlap(candTokens, tokenizeForSimilarity(itemText));
    const exactPhraseMatch = needle.length >= 24 && itemText.toLowerCase().includes(needle);
    if (exactPhraseMatch || overlap >= 0.3) {
      similarItems.push({
        id: item.id,
        relativePath: itemRel,
        title: item.title || itemRel,
        artifactType: item.artifactType || "",
        similarity: Number(overlap.toFixed(2)),
        exactPhraseMatch,
      });
    }
  }
  similarItems.sort((a, b) => Number(b.exactPhraseMatch) - Number(a.exactPhraseMatch) || b.similarity - a.similarity);
  const topSimilar = similarItems.slice(0, 5);
  if (topSimilar.length > 0) {
    warnings.push(
      `Found ${topSimilar.length} similar existing shared item(s) (${topSimilar.map((s) => s.relativePath).join(", ")}). Consider updating an existing item with action="update" instead of publishing a duplicate.`
    );
  }

  const leakResult = fullLeakCheck([draftContent, ...extraFiles.map((f) => f.content)].join("\n"));
  const localBodyRaw = localRawContent ? parseFrontmatter(localRawContent).body.trim() : "";

  return {
    artifactType: resolvedArtifactType,
    relativePath,
    extraFiles,
    title: cleanTitle,
    description: effectiveDescription,
    applyTo: effectiveApplyTo,
    targetRepo: cleanRepo,
    content: draftContent,
    sanitized:
      cleanTitle !== rawTitle ||
      cleanFact !== rawFact ||
      cleanReason !== rawReason ||
      cleanCitations.length !== rawCitations.length ||
      (Boolean(rawContentInput) && draftContent !== rawContentInput) ||
      (Boolean(localRawContent) && localBodyRedacted !== localBodyRaw) ||
      extraRedacted,
    hasLeaks: leakResult.found,
    leaks: leakResult.leaks,
    warnings,
    alreadyExists,
    similarItems: topSimilar,
    sourceMemoryId: memory?.id || "",
    sourceLocalRelativePath: localAsset?.relativePath || "",
  };
}

async function commitPushAndReconcile({ evoHome, copilotHome, repoPath, repo, commitMessage, mutateFn }) {
  return withRepoLock(repoPath, async () => {
    const hasCommits = await hasGitHead(repoPath);
    const hasOrigin = await hasOriginRemote(repoPath);

    if (hasCommits && hasOrigin) {
      const branch = await getSyncTargetBranch(repoPath);
      await runGit(repoPath, ["pull", "--rebase", "--autostash", "origin", branch]);
    }

    const beforeSha = hasCommits ? await runGit(repoPath, ["rev-parse", "HEAD"], 5000) : "";

    mutateFn();

    const status = await runGit(repoPath, ["status", "--porcelain"]);
    if (!status) {
      const reconciled = reconcileManagedLocalPaths({ evoHome, copilotHome, repoPath, repo });
      return { ok: true, changed: false, pushed: false, synced: reconciled.stats, conflicts: reconciled.conflicts };
    }

    await runGit(repoPath, ["add", "-A"]);
    await runGit(repoPath, ["commit", "-m", commitMessage]);

    let pushed = false;
    if (hasOrigin) {
      try {
        await runGit(repoPath, ["push", "-u", "origin", "HEAD"]);
        pushed = true;
      } catch (pushErr) {
        // Roll back the unpushed local commit so future inbound syncs stay clean.
        if (beforeSha) {
          try {
            await runGit(repoPath, ["reset", "--hard", beforeSha]);
          } catch {
            // ignore reset error
          }
        }
        throw new Error(`Push to shared repository failed (local clone restored): ${pushErr.message}`);
      }
    }

    const reconciled = reconcileManagedLocalPaths({ evoHome, copilotHome, repoPath, repo });
    const commit = await getGitHeadSha(repoPath);
    saveSharedConfig(evoHome, {
      lastSyncAt: new Date().toISOString(),
      lastSyncCommit: commit,
      lastSyncError: "",
      lastSyncStats: reconciled.stats,
    });

    return {
      ok: true,
      changed: true,
      pushed,
      commit,
      synced: reconciled.stats,
      conflicts: reconciled.conflicts,
    };
  });
}

export async function publishSharedGuidance({
  evoHome,
  copilotHome,
  relativePath,
  content,
  extraFiles = [],
  commitMessage = "",
  confirm = false,
} = {}) {
  const resolvedEvoHome = getEvoHome(evoHome, copilotHome);
  const resolvedCopilotHome = getCopilotHome(copilotHome);

  const mainCheck = validateSharedRelativePath(relativePath);
  if (!mainCheck.valid) return { ok: false, error: mainCheck.error };

  const filesToWrite = [{ relativePath: mainCheck.normalized, content: String(content ?? "") }];
  for (const extra of extraFiles || []) {
    const check = validateSharedRelativePath(extra?.relativePath);
    if (!check.valid) return { ok: false, error: check.error };
    filesToWrite.push({ relativePath: check.normalized, content: String(extra?.content ?? "") });
  }

  const leakCheck = fullLeakCheck(filesToWrite.map((f) => f.content).join("\n"));
  if (leakCheck.found) {
    return {
      ok: false,
      error: "Publish blocked: sensitive data, local path, or internal host detected. Sanitize before publishing.",
      leaks: leakCheck.leaks,
    };
  }

  if (!confirm) {
    return {
      ok: false,
      requiresConfirmation: true,
      error: "Explicit user approval (confirm: true) is required before publishing to shared guidance.",
      files: filesToWrite.map((f) => f.relativePath),
    };
  }

  const config = readSharedConfig(resolvedEvoHome);
  if (!config.repo || !config.repoPath || !fs.existsSync(path.join(config.repoPath, ".git"))) {
    return {
      ok: false,
      error: "No shared guidance repository connected. Connect or create a private repository first.",
    };
  }

  const msg = commitMessage || `feat(shared): publish ${mainCheck.normalized}`;
  try {
    const res = await commitPushAndReconcile({
      evoHome: resolvedEvoHome,
      copilotHome: resolvedCopilotHome,
      repoPath: config.repoPath,
      repo: config.repo,
      commitMessage: msg,
      mutateFn: () => {
        for (const file of filesToWrite) {
          const abs = safeResolveInside(config.repoPath, file.relativePath);
          if (!abs) throw new Error(`Unsafe file path: ${file.relativePath}`);
          fs.mkdirSync(path.dirname(abs), { recursive: true });
          const text = file.content.endsWith("\n") ? file.content : `${file.content}\n`;
          fs.writeFileSync(abs, text, "utf8");
        }
      },
    });
    return {
      ...res,
      relativePath: mainCheck.normalized,
      files: filesToWrite.map((f) => f.relativePath),
    };
  } catch (err) {
    return { ok: false, error: err?.message || "Failed to publish shared guidance." };
  }
}

export async function updateSharedGuidanceItem({
  evoHome,
  copilotHome,
  relativePath,
  content,
  extraFiles = [],
  commitMessage = "",
  confirm = false,
} = {}) {
  const check = validateSharedRelativePath(relativePath);
  if (!check.valid) return { ok: false, error: check.error };
  return publishSharedGuidance({
    evoHome,
    copilotHome,
    relativePath: check.normalized,
    content,
    extraFiles,
    commitMessage: commitMessage || `chore(shared): update ${check.normalized}`,
    confirm,
  });
}

export async function removeSharedGuidanceItem({
  evoHome,
  copilotHome,
  relativePath,
  commitMessage = "",
  confirm = false,
} = {}) {
  const resolvedEvoHome = getEvoHome(evoHome, copilotHome);
  const resolvedCopilotHome = getCopilotHome(copilotHome);

  const check = validateSharedRelativePath(relativePath);
  if (!check.valid) return { ok: false, error: check.error };

  if (!confirm) {
    return {
      ok: false,
      requiresConfirmation: true,
      error: "Explicit user approval (confirm: true) is required before removing shared guidance.",
      relativePath: check.normalized,
    };
  }

  const config = readSharedConfig(resolvedEvoHome);
  if (!config.repo || !config.repoPath || !fs.existsSync(path.join(config.repoPath, ".git"))) {
    return {
      ok: false,
      error: "No shared guidance repository connected.",
    };
  }

  const targetRel = check.kind === "skill" ? `skills/${check.skillDir}` : check.normalized;
  const targetAbs = safeResolveInside(config.repoPath, targetRel);
  if (!targetAbs || !fs.existsSync(targetAbs)) {
    return { ok: false, error: `Shared guidance item not found: ${check.normalized}` };
  }

  const existingItem = getSharedGuidanceItem({
    evoHome: resolvedEvoHome,
    copilotHome: resolvedCopilotHome,
    relativePath: check.normalized,
  });

  const msg = commitMessage || `chore(shared): remove ${check.normalized}`;
  try {
    const res = await commitPushAndReconcile({
      evoHome: resolvedEvoHome,
      copilotHome: resolvedCopilotHome,
      repoPath: config.repoPath,
      repo: config.repo,
      commitMessage: msg,
      mutateFn: () => {
        fs.rmSync(targetAbs, { recursive: true, force: true });
      },
    });
    if (res?.ok) {
      recordActivityEvent({
        evoHome: resolvedEvoHome,
        copilotHome: resolvedCopilotHome,
        event: {
          kind: "removed",
          label: "Removed",
          title: existingItem?.title || check.normalized,
          summary: check.normalized,
          meta: existingItem?.targetRepo || config.repo || "Shared",
        },
      });
    }
    return { ...res, removed: check.normalized };
  } catch (err) {
    return { ok: false, error: err?.message || "Failed to remove shared guidance item." };
  }
}
