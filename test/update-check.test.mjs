import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  checkForPluginUpdate,
  compareSemver,
  DEFAULT_CHANGELOG_URL,
  dismissPluginUpdate,
  getInstalledPluginVersion,
  normalizeSemver,
  readCachedUpdateState,
  sanitizeReleaseUrl,
} from "../com.github.copilot/extensions/copilot-evo/update-check.mjs";
import { createEvoCanvasServer } from "../com.github.copilot/extensions/copilot-evo/canvas-server.mjs";

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("normalizeSemver and compareSemver handle standard and v-prefixed versions", () => {
  assert.equal(normalizeSemver("v0.24.0"), "0.24.0");
  assert.equal(normalizeSemver("1.2.3-beta.1"), "1.2.3");
  assert.equal(normalizeSemver("not-a-version"), "");
  assert.equal(compareSemver("0.24.0", "0.23.0"), 1);
  assert.equal(compareSemver("v0.23.0", "0.23.0"), 0);
  assert.equal(compareSemver("0.22.9", "0.23.0"), -1);
  assert.ok(/^\d+\.\d+\.\d+$/.test(getInstalledPluginVersion()));
  assert.equal(sanitizeReleaseUrl("javascript:alert(1)"), DEFAULT_CHANGELOG_URL);
  assert.equal(sanitizeReleaseUrl("https://evil.example/release"), DEFAULT_CHANGELOG_URL);
  assert.equal(
    sanitizeReleaseUrl("https://github.com/JiaqiZhang-Dev/copilot-evo/releases/tag/v0.24.0"),
    "https://github.com/JiaqiZhang-Dev/copilot-evo/releases/tag/v0.24.0"
  );
});

test("checkForPluginUpdate caches for 24h, falls back to raw plugin.json, and survives offline errors", async () => {
  const root = makeTempDir("copilot-evo-update-");
  try {
    const evoHome = path.join(root, "evo");
    let calls = 0;

    // 1. Primary GitHub release check
    const releaseFetch = async (url) => {
      calls++;
      assert.ok(url.includes("releases/latest"));
      return {
        ok: true,
        status: 200,
        json: async () => ({
          tag_name: "v0.24.0",
          html_url: "https://github.com/JiaqiZhang-Dev/copilot-evo/releases/tag/v0.24.0",
        }),
      };
    };

    const t0 = Date.parse("2026-12-08T10:00:00Z");
    const first = await checkForPluginUpdate({
      evoHome,
      currentVersion: "0.23.0",
      fetchImpl: releaseFetch,
      nowMs: t0,
    });
    assert.equal(first.updateAvailable, true);
    assert.equal(first.latestVersion, "0.24.0");
    assert.equal(first.fromCache, false);
    assert.equal(calls, 1);

    // 2. Within 24h TTL uses cache without fetching again
    const second = await checkForPluginUpdate({
      evoHome,
      currentVersion: "0.23.0",
      fetchImpl: releaseFetch,
      nowMs: t0 + 60 * 60 * 1000,
    });
    assert.equal(second.fromCache, true);
    assert.equal(second.updateAvailable, true);
    assert.equal(calls, 1);

    // 3. Dismissing hides v0.24.0 (and invalid version does not clear dismissal), while v0.25.0 re-shows it
    const dismissed = dismissPluginUpdate({ evoHome, version: "0.24.0", currentVersion: "0.23.0" });
    assert.equal(dismissed.dismissed, true);
    assert.equal(dismissPluginUpdate({ evoHome, version: "not-a-semver", currentVersion: "0.23.0" }).dismissed, true);
    assert.equal(readCachedUpdateState({ evoHome, currentVersion: "0.23.0" }).dismissed, true);

    // 4. After TTL expires and releases/latest returns 404, fall back to raw plugin.json
    const fallbackFetch = async (url) => {
      if (url.includes("releases/latest")) {
        return { ok: false, status: 404, json: async () => ({}) };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ version: "0.25.0" }),
      };
    };
    const third = await checkForPluginUpdate({
      evoHome,
      currentVersion: "0.23.0",
      fetchImpl: fallbackFetch,
      nowMs: t0 + 25 * 60 * 60 * 1000,
    });
    assert.equal(third.latestVersion, "0.25.0");
    assert.equal(third.updateAvailable, true);
    assert.equal(third.dismissed, false);

    // 5. Transient 503/rate-limit error does NOT fall back to main plugin.json and backs off retries
    let transientCalls = 0;
    let manifestFallbackCalled = false;
    const tFail = t0 + 50 * 60 * 60 * 1000;
    const transientFetch = async (url) => {
      transientCalls++;
      if (url.includes("plugin.json")) {
        manifestFallbackCalled = true;
        return { ok: true, status: 200, json: async () => ({ version: "9.9.9" }) };
      }
      return { ok: false, status: 503, json: async () => ({}) };
    };
    const transientRes = await checkForPluginUpdate({
      evoHome,
      currentVersion: "0.23.0",
      fetchImpl: transientFetch,
      nowMs: tFail,
    });
    assert.equal(transientRes.fromCache, true);
    assert.equal(transientRes.latestVersion, "0.25.0");
    assert.equal(manifestFallbackCalled, false);
    assert.equal(transientCalls, 1);

    // Subsequent call within backoff window skips network retries
    const backedOff = await checkForPluginUpdate({
      evoHome,
      currentVersion: "0.23.0",
      fetchImpl: transientFetch,
      nowMs: tFail + 5 * 60 * 1000,
    });
    assert.equal(backedOff.fromCache, true);
    assert.equal(transientCalls, 1);

    // 6. Offline error degrades silently without throwing
    const offline = await checkForPluginUpdate({
      evoHome,
      currentVersion: "0.23.0",
      force: true,
      fetchImpl: async () => {
        throw new Error("ECONNREFUSED");
      },
      nowMs: tFail + 60 * 60 * 1000,
    });
    assert.equal(offline.fromCache, true);
    assert.equal(offline.latestVersion, "0.25.0");

    // 7. Unwritable cache path degrades gracefully without throwing
    const blockingFile = path.join(root, "not-a-dir");
    fs.writeFileSync(blockingFile, "x", "utf8");
    const unwritable = await checkForPluginUpdate({
      evoHome: blockingFile,
      currentVersion: "0.23.0",
      fetchImpl: releaseFetch,
      nowMs: tFail + 2 * 60 * 60 * 1000,
    });
    assert.equal(unwritable.updateAvailable, true);
    assert.equal(unwritable.latestVersion, "0.24.0");
    assert.equal(unwritable.updatedCache, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("canvas server exposes pluginUpdate in /api/state and persists dismissal via /api/update/dismiss", async () => {
  const root = makeTempDir("copilot-evo-canvas-update-");
  const evoHome = path.join(root, "evo");
  const copilotHome = path.join(root, "copilot");
  const sessionStateDir = path.join(root, "sessions");
  fs.mkdirSync(evoHome, { recursive: true });
  fs.mkdirSync(copilotHome, { recursive: true });
  fs.mkdirSync(sessionStateDir, { recursive: true });

  const server = createEvoCanvasServer({
    evoHome,
    copilotHome,
    sessionStateDir,
    currentVersion: "0.23.0",
    enableUpdateCheck: true,
    updateCheckFetch: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        tag_name: "v0.24.0",
        html_url: "https://github.com/JiaqiZhang-Dev/copilot-evo/releases/tag/v0.24.0",
      }),
    }),
  });

  try {
    const { url } = await server.openInstance({ instanceId: "test-update" });
    const baseUrl = new URL(url).origin + "/";
    // Wait briefly for the background check to write cache
    await new Promise((r) => setTimeout(r, 80));

    const cfgRes = await fetch(`${baseUrl}api/config`);
    const { canvasToken } = await cfgRes.json();

    const stateRes = await fetch(`${baseUrl}api/state`);
    const state = await stateRes.json();
    assert.equal(state.pluginUpdate.updateAvailable, true);
    assert.equal(state.pluginUpdate.latestVersion, "0.24.0");
    assert.equal(state.pluginUpdate.dismissed, false);

    const dismissRes = await fetch(`${baseUrl}api/update/dismiss`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Evo-Token": canvasToken,
      },
      body: JSON.stringify({ version: "0.24.0" }),
    });
    const dismissed = await dismissRes.json();
    assert.equal(dismissed.ok, true);
    assert.equal(dismissed.pluginUpdate.dismissed, true);

    const stateAfter = await (await fetch(`${baseUrl}api/state`)).json();
    assert.equal(stateAfter.pluginUpdate.dismissed, true);
  } finally {
    await server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
