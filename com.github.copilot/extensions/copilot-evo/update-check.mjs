import path from "node:path";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { getEvoHome, readJsonSafe, writeJson } from "./common.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PLUGIN_JSON_PATH = path.resolve(__dirname, "..", "..", "..", "plugin.json");

export const UPDATE_CHECK_TTL_MS = 24 * 60 * 60 * 1000;
export const UPDATE_FAILURE_BACKOFF_MS = 30 * 60 * 1000;
export const DEFAULT_UPDATE_COMMAND = "copilot plugin update copilot-evo";
export const RELEASES_LATEST_URL = "https://api.github.com/repos/JiaqiZhang-Dev/copilot-evo/releases/latest";
export const RAW_PLUGIN_JSON_URL = "https://raw.githubusercontent.com/JiaqiZhang-Dev/copilot-evo/main/plugin.json";
export const DEFAULT_CHANGELOG_URL = "https://github.com/JiaqiZhang-Dev/copilot-evo/blob/main/CHANGELOG.md";

export function getInstalledPluginVersion(pluginJsonPath = PLUGIN_JSON_PATH) {
  const pkg = readJsonSafe(pluginJsonPath, null);
  const raw = String(pkg?.version || "").trim();
  return normalizeSemver(raw) || "0.0.0";
}

export function normalizeSemver(version) {
  const cleaned = String(version || "").trim().replace(/^v/i, "");
  const match = cleaned.match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!match) return "";
  return `${Number(match[1])}.${Number(match[2])}.${Number(match[3])}`;
}

export function compareSemver(a, b) {
  const na = normalizeSemver(a);
  const nb = normalizeSemver(b);
  if (!na && !nb) return 0;
  if (!na) return -1;
  if (!nb) return 1;
  const pa = na.split(".").map(Number);
  const pb = nb.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
  }
  return 0;
}

export function sanitizeReleaseUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || "").trim());
    if (parsed.protocol === "https:" && parsed.hostname === "github.com") {
      return parsed.href;
    }
  } catch {
    // Fall back to default changelog URL
  }
  return DEFAULT_CHANGELOG_URL;
}

function getCachePath(evoHome, copilotHome) {
  return path.join(getEvoHome(evoHome, copilotHome), "update-check.json");
}

function tryWriteCache(cachePath, data) {
  try {
    writeJson(cachePath, data);
    return true;
  } catch {
    return false;
  }
}

function buildUpdateState(cache, currentVersion) {
  const current = normalizeSemver(currentVersion) || getInstalledPluginVersion();
  const latest = normalizeSemver(cache?.latestVersion || "");
  const updateAvailable = Boolean(latest && compareSemver(latest, current) > 0);
  const dismissedVersion = normalizeSemver(cache?.dismissedVersion || "");
  const dismissed = Boolean(updateAvailable && dismissedVersion && dismissedVersion === latest);
  return {
    currentVersion: current,
    latestVersion: latest || current,
    updateAvailable,
    dismissed,
    releaseUrl: sanitizeReleaseUrl(cache?.releaseUrl),
    updateCommand: DEFAULT_UPDATE_COMMAND,
    checkedAt: String(cache?.checkedAt || ""),
  };
}

export function readCachedUpdateState({ evoHome, copilotHome, currentVersion } = {}) {
  const cache = readJsonSafe(getCachePath(evoHome, copilotHome), {});
  return buildUpdateState(cache, currentVersion);
}

export function dismissPluginUpdate({ evoHome, copilotHome, version, currentVersion } = {}) {
  const resolvedEvoHome = getEvoHome(evoHome, copilotHome);
  const cachePath = getCachePath(resolvedEvoHome);
  const existing = readJsonSafe(cachePath, {});
  const target = normalizeSemver(version) || normalizeSemver(existing?.latestVersion || "");
  if (!target) {
    return buildUpdateState(existing, currentVersion);
  }
  const updated = {
    checkedAt: String(existing?.checkedAt || ""),
    lastFailedAt: String(existing?.lastFailedAt || ""),
    latestVersion: String(existing?.latestVersion || target),
    releaseUrl: sanitizeReleaseUrl(existing?.releaseUrl),
    dismissedVersion: target,
  };
  writeJson(cachePath, updated);
  return buildUpdateState(updated, currentVersion);
}

async function fetchJsonWithTimeout(url, fetchImpl, timeoutMs, externalSignal) {
  if (externalSignal?.aborted) {
    return { ok: false, status: 0, data: null };
  }
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener("abort", onExternalAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();
  try {
    const res = await fetchImpl(url, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "copilot-evo-update-check",
      },
      signal: controller.signal,
    });
    if (!res || !res.ok) {
      return { ok: false, status: res?.status || 0, data: null };
    }
    const data = await res.json();
    return { ok: true, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener("abort", onExternalAbort);
  }
}

export async function checkForPluginUpdate({
  evoHome,
  copilotHome,
  currentVersion,
  force = false,
  ttlMs = UPDATE_CHECK_TTL_MS,
  failureBackoffMs = UPDATE_FAILURE_BACKOFF_MS,
  timeoutMs = 3000,
  signal = undefined,
  fetchImpl = globalThis.fetch,
  releasesUrl = RELEASES_LATEST_URL,
  rawPluginJsonUrl = RAW_PLUGIN_JSON_URL,
  nowMs = Date.now(),
} = {}) {
  const resolvedEvoHome = getEvoHome(evoHome, copilotHome);
  const cachePath = getCachePath(resolvedEvoHome);
  const existing = readJsonSafe(cachePath, {});
  const lastCheckedMs = existing?.checkedAt ? Date.parse(existing.checkedAt) : 0;
  const lastFailedMs = existing?.lastFailedAt ? Date.parse(existing.lastFailedAt) : 0;

  if (
    !force &&
    ((Number.isFinite(lastCheckedMs) && lastCheckedMs > 0 && nowMs - lastCheckedMs < ttlMs) ||
      (Number.isFinite(lastFailedMs) && lastFailedMs > 0 && nowMs - lastFailedMs < failureBackoffMs))
  ) {
    return { ...buildUpdateState(existing, currentVersion), fromCache: true, updatedCache: false };
  }

  if (typeof fetchImpl !== "function" || signal?.aborted) {
    return { ...buildUpdateState(existing, currentVersion), fromCache: true, updatedCache: false };
  }

  let latestVersion = "";
  let releaseUrl = DEFAULT_CHANGELOG_URL;

  const rel = await fetchJsonWithTimeout(releasesUrl, fetchImpl, timeoutMs, signal);
  if (rel.ok && rel.data) {
    latestVersion = normalizeSemver(rel.data.tag_name || rel.data.name || "");
    if (rel.data.html_url) {
      releaseUrl = sanitizeReleaseUrl(rel.data.html_url);
    }
  }

  // Only fall back to main branch plugin.json when releases/latest confirms 404 (no release exists).
  if (!latestVersion && rel.status === 404 && !signal?.aborted) {
    const raw = await fetchJsonWithTimeout(rawPluginJsonUrl, fetchImpl, timeoutMs, signal);
    if (raw.ok && raw.data) {
      latestVersion = normalizeSemver(raw.data.version || "");
      releaseUrl = DEFAULT_CHANGELOG_URL;
    }
  }

  if (signal?.aborted) {
    return { ...buildUpdateState(existing, currentVersion), fromCache: true, updatedCache: false };
  }

  // Re-read cache immediately before writing so concurrent dismissals are preserved.
  const latestOnDisk = readJsonSafe(cachePath, existing);
  if (!latestVersion) {
    const failedCache = {
      checkedAt: String(latestOnDisk?.checkedAt || ""),
      lastFailedAt: new Date(nowMs).toISOString(),
      latestVersion: String(latestOnDisk?.latestVersion || ""),
      releaseUrl: sanitizeReleaseUrl(latestOnDisk?.releaseUrl),
      dismissedVersion: String(latestOnDisk?.dismissedVersion || ""),
    };
    tryWriteCache(cachePath, failedCache);
    return { ...buildUpdateState(failedCache, currentVersion), fromCache: true, updatedCache: false };
  }

  const nextCache = {
    checkedAt: new Date(nowMs).toISOString(),
    lastFailedAt: "",
    latestVersion,
    releaseUrl: sanitizeReleaseUrl(releaseUrl),
    dismissedVersion: String(latestOnDisk?.dismissedVersion || ""),
  };
  const persisted = tryWriteCache(cachePath, nextCache);
  return { ...buildUpdateState(nextCache, currentVersion), fromCache: false, updatedCache: persisted };
}
