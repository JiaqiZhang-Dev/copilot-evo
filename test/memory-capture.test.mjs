import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  AGENT_STOP_REFLECTION_PROMPT,
  CORRECTION_NUDGE_CONTEXT,
  createMemoryCaptureController,
  readCaptureConfig,
  RECOVERY_NUDGE_CONTEXT,
  saveCaptureConfig,
  SESSION_START_MEMORY_GUIDANCE,
} from "../com.github.copilot/extensions/copilot-evo/memory-capture.mjs";
import { countUnminedSessions, markSessionsMined } from "../com.github.copilot/extensions/copilot-evo/mining.mjs";

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("memory capture defaults to balanced: injects session-start guidance, nudges on corrections & failure recovery with cooldown, and never blocks onAgentStop", () => {
  const root = makeTempDir("copilot-evo-capture-balanced-");
  try {
    assert.equal(readCaptureConfig(root).mode, "balanced");
    const ctrl = createMemoryCaptureController({ evoHome: root });

    // Layer 1: session start guidance
    const startRes = ctrl.onSessionStart();
    assert.equal(startRes?.additionalContext, SESSION_START_MEMORY_GUIDANCE);
    assert.match(startRes?.additionalContext || "", /vote_memory/);
    assert.match(startRes?.additionalContext || "", /PR review/i);
    assert.match(AGENT_STOP_REFLECTION_PROMPT, /PR review/i);
    assert.match(AGENT_STOP_REFLECTION_PROMPT, /coupled files/i);

    // Non-signal prompt: no nudge
    assert.equal(ctrl.onUserPromptSubmitted({ prompt: "Explain how caching works" }), undefined);

    // Layer 2a: user correction/preference triggers micro-nudge
    const corrRes = ctrl.onUserPromptSubmitted({ prompt: "以后不要在 Markdown 里手动换行" });
    assert.equal(corrRes?.additionalContext, CORRECTION_NUDGE_CONTEXT);

    // Cooldown suppresses immediate repeat nudge on next turn
    assert.equal(ctrl.onUserPromptSubmitted({ prompt: "Always prefer single quotes" }), undefined);

    // Advance turns past cooldown, then test Layer 2b failure -> recovery nudge
    ctrl.onUserPromptSubmitted({ prompt: "Run tests" });
    ctrl.onUserPromptSubmitted({ prompt: "Check output" });
    ctrl.onPostToolUseFailure({ toolName: "powershell", error: "Exit code 1: missing flag" });
    const recRes = ctrl.onPostToolUse({ toolName: "powershell" });
    assert.equal(recRes?.additionalContext, RECOVERY_NUDGE_CONTEXT);

    // Trivial edit failure should NOT arm recovery nudge
    ctrl.onPostToolUseFailure({ toolName: "edit", error: "old_str not found" });
    assert.equal(ctrl.onPostToolUse({ toolName: "edit" }), undefined);

    // Balanced mode never blocks onAgentStop
    assert.equal(ctrl.onAgentStop({ stopHookActive: false }), undefined);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("memory capture passive mode disables all hooks; aggressive mode triggers guarded onAgentStop reflection", () => {
  const root = makeTempDir("copilot-evo-capture-modes-");
  try {
    saveCaptureConfig(root, { mode: "passive" });
    const passiveCtrl = createMemoryCaptureController({ evoHome: root });
    assert.equal(passiveCtrl.onSessionStart(), undefined);
    assert.equal(passiveCtrl.onUserPromptSubmitted({ prompt: "Remember to always run pnpm build" }), undefined);
    assert.equal(passiveCtrl.onAgentStop({ stopHookActive: false }), undefined);

    // Switch live to aggressive
    saveCaptureConfig(root, { mode: "aggressive" });
    const aggCtrl = createMemoryCaptureController({ evoHome: root });
    assert.equal(aggCtrl.onSessionStart()?.additionalContext, SESSION_START_MEMORY_GUIDANCE);

    // Simulate substantive work across 3 turns without store_memory
    aggCtrl.onUserPromptSubmitted({ prompt: "Fix the build" });
    aggCtrl.onPostToolUse({ toolName: "view" });
    aggCtrl.onPostToolUse({ toolName: "edit" });
    aggCtrl.onUserPromptSubmitted({ prompt: "Update tests too" });
    aggCtrl.onPostToolUse({ toolName: "edit" });
    aggCtrl.onPostToolUse({ toolName: "powershell" });
    aggCtrl.onUserPromptSubmitted({ prompt: "Verify it passes" });

    // stopHookActive=true must NEVER block (prevents infinite loops)
    assert.equal(aggCtrl.onAgentStop({ stopHookActive: true }), undefined);

    // Substantive work with stopHookActive=false triggers one reflection turn
    const stopRes = aggCtrl.onAgentStop({ stopHookActive: false });
    assert.equal(stopRes?.decision, "block");
    assert.equal(stopRes?.reason, AGENT_STOP_REFLECTION_PROMPT);

    // Immediate second onAgentStop is suppressed by cooldown
    assert.equal(aggCtrl.onAgentStop({ stopHookActive: false }), undefined);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("countUnminedSessions counts recent sessions with new activity and drops them once marked mined", () => {
  const root = makeTempDir("copilot-evo-unmined-");
  try {
    const evoHome = path.join(root, "evo");
    const sessionStateDir = path.join(root, "session-state");
    const s1 = path.join(sessionStateDir, "sess-1");
    fs.mkdirSync(s1, { recursive: true });
    const eventsPath = path.join(s1, "events.jsonl");
    fs.writeFileSync(eventsPath, `${JSON.stringify({ type: "user.message", data: { content: "x".repeat(300) } })}\n`, "utf8");

    assert.equal(countUnminedSessions({ evoHome, sessionStateDir, days: 7 }), 1);

    const stat = fs.statSync(eventsPath);
    markSessionsMined(evoHome, [{ sessionId: "sess-1", sizeBytes: stat.size, mtimeMs: stat.mtimeMs, turnOffset: 1 }]);
    assert.equal(countUnminedSessions({ evoHome, sessionStateDir, days: 7 }), 0);

    // Appending new turns makes it unmined again
    fs.appendFileSync(eventsPath, `${JSON.stringify({ type: "user.message", data: { content: "new turn" } })}\n`, "utf8");
    assert.equal(countUnminedSessions({ evoHome, sessionStateDir, days: 7 }), 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
