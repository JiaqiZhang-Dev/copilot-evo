import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createEvoCanvasServer } from "../com.github.copilot/extensions/copilot-evo/canvas-server.mjs";
import { initStore, solidifyAsset } from "../com.github.copilot/extensions/copilot-evo/store.mjs";

test("evo canvas server serves UI, state snapshot, and enforces token on mutations", async () => {
  const evoHome = fs.mkdtempSync(path.join(os.tmpdir(), "copilot-evo-canvas-"));
  const sessionStateDir = fs.mkdtempSync(path.join(os.tmpdir(), "copilot-evo-canvas-sessions-"));
  const refineCalls = [];
  const graduateCalls = [];
  const mineCalls = [];
  const server = createEvoCanvasServer({
    evoHome,
    sessionStateDir,
    idleCloseDelayMs: 0,
    onRefineRequest: async (payload) => {
      refineCalls.push(payload);
    },
    onGraduateRequest: async (payload) => {
      graduateCalls.push(payload);
    },
    onMineHistoryRequest: async (payload) => {
      mineCalls.push(payload);
    },
  });

  try {
    initStore({ evoHome });
    solidifyAsset(
      {
        kind: "Rule",
        id: "exp-canvas-preview",
        title: "Previewable rule",
        summary: "Verify canvas snapshot exposes stored rules.",
        signals: ["preview"],
        scope: "team",
      },
      { evoHome }
    );

    const openResult = await server.openInstance({
      instanceId: "test-panel-1",
      input: { tab: "assets", filter: "team" },
    });
    assert.ok(openResult.url.startsWith("http://127.0.0.1:"));

    const baseUrl = new URL(openResult.url).origin;
    const htmlRes = await fetch(`${baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.match(html, /Copilot Evo/);
    assert.match(html, /data-tab="contributors" hidden/);
    assert.match(html, /btn-team-repo/);
    assert.match(html, /repo-modal/);
    assert.match(html, /repo-modal-link/);
    assert.match(html, /data-kind="Knowledge"/);
    assert.match(html, /chip-repo-only/);
    assert.match(html, /sort-select/);
    assert.match(html, /loading-overlay/);
    assert.doesNotMatch(html, /data-tab="arena"/);
    assert.doesNotMatch(html, /id="rel-toolbar"/);

    const stateRes = await fetch(`${baseUrl}/api/state`);
    assert.equal(stateRes.status, 200);
    const state = await stateRes.json();
    assert.ok(state.rules.some((r) => r.id === "exp-canvas-preview"));
    assert.ok(Array.isArray(state.knowledge));
    assert.ok(state.observedMemories && Array.isArray(state.observedMemories.memories));
    assert.equal(state.viewState.filter, "team");

    const unauthDelete = await fetch(`${baseUrl}/api/assets/delete`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: "exp-canvas-preview" }),
    });
    assert.equal(unauthDelete.status, 403);

    const cfgRes = await fetch(`${baseUrl}/api/config`);
    const { canvasToken } = await cfgRes.json();

    const authDelete = await fetch(`${baseUrl}/api/assets/delete`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Evo-Token": canvasToken,
      },
      body: JSON.stringify({ id: "exp-canvas-preview" }),
    });
    assert.equal(authDelete.status, 200);
    const delBody = await authDelete.json();
    assert.equal(delBody.ok, true);

    solidifyAsset(
      {
        kind: "Fix",
        id: "exp-local-promote",
        title: "Local fix to promote",
        summary: "Verify promote-team upgrades clean local experiences.",
        signals: ["test_failure"],
        scope: "local",
      },
      { evoHome }
    );
    const promoteTeam = await fetch(`${baseUrl}/api/assets/promote-team`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Evo-Token": canvasToken,
      },
      body: JSON.stringify({ id: "exp-local-promote", push: false }),
    });
    assert.equal(promoteTeam.status, 200);
    const promoteBody = await promoteTeam.json();
    assert.equal(promoteBody.asset.scope, "team");

    const feedbackRes = await fetch(`${baseUrl}/api/assets/feedback`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Evo-Token": canvasToken,
      },
      body: JSON.stringify({ id: "exp-local-promote", action: "pin" }),
    });
    assert.equal(feedbackRes.status, 200);
    const feedbackBody = await feedbackRes.json();
    assert.equal(feedbackBody.asset.pinned, true);
    assert.ok(feedbackBody.gdiScore > 0);

    const refineRes = await fetch(`${baseUrl}/api/assets/refine`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Evo-Token": canvasToken,
      },
      body: JSON.stringify({ id: "exp-local-promote", feedback: "Keep scope strict" }),
    });
    assert.equal(refineRes.status, 200);
    assert.equal(refineCalls.length, 1);
    assert.equal(refineCalls[0].feedback, "Keep scope strict");

    const invalidCfgRes = await fetch(`${baseUrl}/api/sync/configure`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Evo-Token": canvasToken,
      },
      body: JSON.stringify({ repo: "not a valid repo!!!" }),
    });
    assert.equal(invalidCfgRes.status, 400);
    const invalidCfgBody = await invalidCfgRes.json();
    assert.equal(invalidCfgBody.ok, false);

    const gradPreviewRes = await fetch(`${baseUrl}/api/assets/graduate-preview`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Evo-Token": canvasToken,
      },
      body: JSON.stringify({ id: "exp-local-promote", targetType: "copilot-instructions" }),
    });
    assert.equal(gradPreviewRes.status, 200);
    const gradPreviewBody = await gradPreviewRes.json();
    assert.equal(gradPreviewBody.ok, true);
    assert.equal(gradPreviewBody.preview, true);
    assert.equal(gradPreviewBody.targetPath, ".github/copilot-instructions.md");

    const docPreviewRes = await fetch(`${baseUrl}/api/assets/graduate-preview`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Evo-Token": canvasToken,
      },
      body: JSON.stringify({
        id: "exp-local-promote",
        targetType: "doc",
        targetPath: "README.md",
        section: "Notes",
      }),
    });
    assert.equal(docPreviewRes.status, 200);
    const docPreviewBody = await docPreviewRes.json();
    assert.equal(docPreviewBody.ok, true);
    assert.equal(docPreviewBody.targetType, "doc");
    assert.equal(docPreviewBody.targetPath, "README.md");
    assert.equal(docPreviewBody.section, "Notes");

    const gradReqRes = await fetch(`${baseUrl}/api/assets/graduate-request`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Evo-Token": canvasToken,
      },
      body: JSON.stringify({ id: "exp-local-promote" }),
    });
    assert.equal(gradReqRes.status, 200);
    assert.equal(graduateCalls.length, 1);
    assert.equal(graduateCalls[0].asset.id, "exp-local-promote");

    const mineReqRes = await fetch(`${baseUrl}/api/mine/request`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Evo-Token": canvasToken,
      },
      body: JSON.stringify({ days: 14, repo: "JiaqiZhang-Dev/copilot-evo" }),
    });
    assert.equal(mineReqRes.status, 200);
    assert.equal(mineCalls.length, 1);
    assert.equal(mineCalls[0].mode, "now");
    assert.equal(mineCalls[0].days, 14);
    assert.equal(mineCalls[0].repo, "JiaqiZhang-Dev/copilot-evo");

    const mineScheduleRes = await fetch(`${baseUrl}/api/mine/request`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Evo-Token": canvasToken,
      },
      body: JSON.stringify({ mode: "schedule", days: 7 }),
    });
    assert.equal(mineScheduleRes.status, 200);
    assert.equal(mineCalls.length, 2);
    assert.equal(mineCalls[1].mode, "schedule");

    const disconnectCfgRes = await fetch(`${baseUrl}/api/sync/configure`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Evo-Token": canvasToken,
      },
      body: JSON.stringify({ repo: "" }),
    });
    assert.equal(disconnectCfgRes.status, 200);
    const disconnectCfgBody = await disconnectCfgRes.json();
    assert.equal(disconnectCfgBody.ok, true);
    assert.equal(disconnectCfgBody.disconnected, true);
  } finally {
    await server.closeInstance({ instanceId: "test-panel-1" });
    fs.rmSync(evoHome, { recursive: true, force: true });
    fs.rmSync(sessionStateDir, { recursive: true, force: true });
  }
});

test("evo canvas server allows cross-site GET assets, blocks cross-site POST, and reuses port across rapid reopen", async () => {
  const evoHome = fs.mkdtempSync(path.join(os.tmpdir(), "copilot-evo-canvas-resilience-"));
  const sessionStateDir = fs.mkdtempSync(path.join(os.tmpdir(), "copilot-evo-canvas-resilience-sessions-"));
  const server = createEvoCanvasServer({
    evoHome,
    sessionStateDir,
    idleCloseDelayMs: 500,
  });

  try {
    initStore({ evoHome });
    const first = await server.openInstance({ instanceId: "panel-a" });
    const baseUrl = new URL(first.url).origin;

    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.deepEqual(await healthRes.json(), { ok: true });

    // Embedded WebViews may send Sec-Fetch-Site: cross-site for GET assets/state.
    const jsRes = await fetch(`${baseUrl}/app.js`, {
      headers: { "Sec-Fetch-Site": "cross-site" },
    });
    assert.equal(jsRes.status, 200);

    const stateRes = await fetch(`${baseUrl}/api/state`, {
      headers: { "Sec-Fetch-Site": "cross-site" },
    });
    assert.equal(stateRes.status, 200);

    // Mutating POST requests must still reject cross-site callers even with a valid token.
    const { canvasToken } = await (await fetch(`${baseUrl}/api/config`)).json();
    const crossPost = await fetch(`${baseUrl}/api/assets/delete`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Evo-Token": canvasToken,
        "Sec-Fetch-Site": "cross-site",
      },
      body: JSON.stringify({ id: "missing" }),
    });
    assert.equal(crossPost.status, 403);

    // Closing and immediately reopening reuses the same HTTP server port.
    await server.closeInstance({ instanceId: "panel-a" });
    const second = await server.openInstance({ instanceId: "panel-b" });
    assert.equal(new URL(second.url).origin, baseUrl);
  } finally {
    await server.close();
    fs.rmSync(evoHome, { recursive: true, force: true });
    fs.rmSync(sessionStateDir, { recursive: true, force: true });
  }
});
