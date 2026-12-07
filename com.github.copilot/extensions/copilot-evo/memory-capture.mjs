import path from "node:path";
import { getEvoHome, readJsonSafe, writeJson } from "./common.mjs";
import {
  CORRECTION_CUE_RE,
  isTrivialToolFailure,
  STRATEGY_CUE_RE,
  stripRuntimePromptMetadata,
} from "./mining.mjs";

export const CAPTURE_MODES = ["passive", "balanced", "aggressive"];
export const DEFAULT_CAPTURE_MODE = "balanced";

const SUBSTANTIVE_TOOLS = new Set(["edit", "create", "apply_patch", "powershell", "bash"]);

// Static session-start guidance: injected once at session start so prompt caching stays intact.
export const SESSION_START_MEMORY_GUIDANCE = [
  "[Copilot Evo — Proactive Memory Capture]",
  "Proactively call `store_memory` whenever a reusable preference, user correction, PR review comment, missed coupled file, or non-obvious repo/tool pitfall emerges during this session—do not wait for repetition.",
  "- Use `scope: \"user\"` strictly for cross-repository preferences (style, workflow, communication).",
  "- Use `scope: \"repository\"` for repository-specific build/test commands, coupled files/checklists (e.g., lockfiles, manifests, env tags), architecture conventions, PR review nits, or debugging workarounds.",
  "- Skip one-off task details, temporary states, and secrets.",
  "- Proactively call `vote_memory` (`upvote` when a recalled memory genuinely helped or was verified, `downvote` when outdated or wrong) as soon as you apply or verify it.",
].join("\n");

export const CORRECTION_NUDGE_CONTEXT =
  "[Copilot Evo] The user may have just stated a durable preference or workflow correction. If reusable in future sessions, call `store_memory` with the appropriate scope (`user` vs `repository`) before finishing this turn.";

export const RECOVERY_NUDGE_CONTEXT =
  "[Copilot Evo] You just recovered from a tool/command failure. If the fix revealed a reusable environment, build, test, or repository pitfall, call `store_memory` (`scope: \"repository\"` or `\"user\"`) so future sessions avoid it.";

export const AGENT_STOP_REFLECTION_PROMPT =
  "[Copilot Evo — End-of-Task Memory Check] Briefly review this task specifically for: (1) PR review comments or nits that revealed a repo convention or checklist item, (2) coupled files that were forgotten on the first pass (e.g., lockfiles, manifests, env/config tags, docs), (3) gaps in existing skills/instructions, or (4) durable user preferences or tool/build pitfalls. If any reusable lesson has not been saved yet, call `store_memory` once (strictly respecting `user` vs `repository` scope). Only skip `store_memory` if truly no reusable lesson emerged, and reply with a brief 1-line confirmation.";

function captureConfigPath(evoHome) {
  return path.join(getEvoHome(evoHome), "capture-config.json");
}

export function normalizeCaptureMode(mode) {
  const m = String(mode || "").trim().toLowerCase();
  return CAPTURE_MODES.includes(m) ? m : DEFAULT_CAPTURE_MODE;
}

export function readCaptureConfig(evoHome) {
  const saved = readJsonSafe(captureConfigPath(evoHome), null);
  return {
    mode: normalizeCaptureMode(saved?.mode),
    updatedAt: typeof saved?.updatedAt === "string" ? saved.updatedAt : "",
  };
}

export function saveCaptureConfig(evoHome, { mode } = {}) {
  const normalized = normalizeCaptureMode(mode);
  const next = {
    mode: normalized,
    updatedAt: new Date().toISOString(),
  };
  writeJson(captureConfigPath(evoHome), next);
  return next;
}

export function createMemoryCaptureController({
  evoHome,
  nudgeCooldownTurns = 3,
  saveSuppressionTurns = 2,
  reflectCooldownTurns = 6,
  reflectMinTurnsSinceSave = 3,
} = {}) {
  const state = {
    turnCount: 0,
    toolCallCount: 0,
    substantiveEditCount: 0,
    pendingFailure: null,
    lastSaveTurn: -Infinity,
    lastNudgeTurn: -Infinity,
    lastReflectTurn: -Infinity,
    hasCorrectionSinceLastSave: false,
    hasRecoverySinceLastSave: false,
  };

  function getMode() {
    return readCaptureConfig(evoHome).mode;
  }

  function canNudge() {
    return (
      state.turnCount - state.lastNudgeTurn >= nudgeCooldownTurns &&
      state.turnCount - state.lastSaveTurn >= saveSuppressionTurns
    );
  }

  function onSessionStart() {
    const mode = getMode();
    if (mode === "passive") return undefined;
    return { additionalContext: SESSION_START_MEMORY_GUIDANCE };
  }

  function onUserPromptSubmitted(input) {
    const cleaned = stripRuntimePromptMetadata(input?.prompt || "");
    if (!cleaned || cleaned.startsWith("[copilot-evo")) return undefined;

    state.turnCount++;
    const hasSignal = CORRECTION_CUE_RE.test(cleaned) || STRATEGY_CUE_RE.test(cleaned);
    if (!hasSignal) return undefined;

    state.hasCorrectionSinceLastSave = true;
    const mode = getMode();
    if (mode === "passive" || !canNudge()) return undefined;

    state.lastNudgeTurn = state.turnCount;
    return { additionalContext: CORRECTION_NUDGE_CONTEXT };
  }

  function onPostToolUseFailure(input) {
    const toolName = String(input?.toolName || "").trim();
    const errorText = String(input?.error || "");
    if (!toolName || isTrivialToolFailure(toolName, errorText)) return undefined;
    state.pendingFailure = {
      toolName,
      error: errorText.slice(0, 200),
      turnCount: state.turnCount,
    };
    return undefined;
  }

  function onPostToolUse(input) {
    const toolName = String(input?.toolName || "").trim();
    if (!toolName) return undefined;

    state.toolCallCount++;
    if (SUBSTANTIVE_TOOLS.has(toolName.toLowerCase())) {
      state.substantiveEditCount++;
    }

    if (toolName === "store_memory") {
      state.lastSaveTurn = state.turnCount;
      state.hasCorrectionSinceLastSave = false;
      state.hasRecoverySinceLastSave = false;
      state.pendingFailure = null;
      return undefined;
    }

    if (state.pendingFailure && state.pendingFailure.toolName === toolName) {
      state.pendingFailure = null;
      state.hasRecoverySinceLastSave = true;
      const mode = getMode();
      if (mode !== "passive" && canNudge()) {
        state.lastNudgeTurn = state.turnCount;
        return { additionalContext: RECOVERY_NUDGE_CONTEXT };
      }
    }
    return undefined;
  }

  function onAgentStop(input) {
    if (input?.stopHookActive) return undefined;
    const mode = getMode();
    if (mode !== "aggressive") return undefined;

    if (state.turnCount - state.lastSaveTurn < reflectMinTurnsSinceSave) return undefined;
    if (state.turnCount - state.lastReflectTurn < reflectCooldownTurns) return undefined;

    const substantive =
      state.hasCorrectionSinceLastSave ||
      state.hasRecoverySinceLastSave ||
      (state.substantiveEditCount >= 2 && state.toolCallCount >= 4);
    if (!substantive) return undefined;

    state.lastReflectTurn = state.turnCount;
    state.hasCorrectionSinceLastSave = false;
    state.hasRecoverySinceLastSave = false;
    return {
      decision: "block",
      reason: AGENT_STOP_REFLECTION_PROMPT,
    };
  }

  return {
    onSessionStart,
    onUserPromptSubmitted,
    onPostToolUseFailure,
    onPostToolUse,
    onAgentStop,
    getState: () => ({ ...state, mode: getMode() }),
  };
}
