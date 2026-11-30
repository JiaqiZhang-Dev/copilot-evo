import fs from "node:fs";
import path from "node:path";
import { CanvasError, createCanvas, joinSession } from "@github/copilot-sdk/extension";
import { createEvoCanvasServer } from "./canvas-server.mjs";
import { sanitizePayload } from "./sanitize.mjs";
import {
  appendEvent,
  configureSyncRepo,
  countEvents,
  detectRepoSlug,
  detectSourceLabel,
  exportBundle,
  extractPathsFromText,
  extractSignals,
  extractToolTargetKey,
  findGraduationCandidates,
  formatAssetPreview,
  getPendingScoreDeltaTotal,
  graduateAsset,
  hasCorrectionOrPitfallCue,
  hasNegativeFeedbackCue,
  hasStrategyCue,
  hashProjectId,
  importBundle,
  initStore,
  isActionToolName,
  isFollowUpEditTrajectory,
  isPrReviewCue,
  isSignalEdgeMuted,
  isTrivialToolFailure,
  loadStore,
  manageAsset,
  markSessionsMined,
  maybeAutoPull,
  mineLocalSessionHistory,
  recordAssetRecalls,
  recordSignalEdgeRecalls,
  resolveSyncRepoPath,
  selectAssets,
  setEventSessionContext,
  shouldNudgePostToolUse,
  solidifyAsset,
  stripRuntimePromptMetadata,
  syncRepoPull,
  syncRepoPush,
  syncScoreDeltasOnly,
} from "./store.mjs";

const evoHome = initStore();
const EXTENSION_VERSION = "0.18.1";
let lastWorkingDirectory = process.cwd();
let activeSession = null;

function getActiveSessionMeta() {
  const repo = detectRepoSlug(lastWorkingDirectory);
  const project = detectSourceLabel(lastWorkingDirectory);
  if (!activeSession?.sessionId) {
    return {
      ...(repo ? { repo } : {}),
      ...(project ? { project } : {}),
    };
  }
  let sessionName = "";
  const wsPath = activeSession.workspacePath;
  if (wsPath) {
    try {
      const yamlPath = path.join(wsPath, "workspace.yaml");
      if (fs.existsSync(yamlPath)) {
        const yaml = fs.readFileSync(yamlPath, "utf8");
        const m = yaml.match(/^name:\s*(.+)$/m);
        if (m?.[1]) {
          sessionName = m[1].trim().replace(/^["']|["']$/g, "").slice(0, 48);
        }
      }
    } catch {
      // Ignore workspace.yaml read failure.
    }
  }
  return {
    sessionId: activeSession.sessionId,
    ...(sessionName ? { sessionName } : {}),
    ...(repo ? { repo } : {}),
    ...(project ? { project } : {}),
  };
}

setEventSessionContext(getActiveSessionMeta);

const canvasServer = createEvoCanvasServer({
  evoHome,
  getCurrentRepo: () => detectRepoSlug(lastWorkingDirectory),
  getWorkingDirectory: () => lastWorkingDirectory,
  getSessionInfo: getActiveSessionMeta,
  onRefineRequest: async ({ asset, feedback }) => {
    if (!activeSession) throw new Error("Active session unavailable.");
    const prompt = [
      `[copilot-evo refine request] Please update experience \`${asset.id}\` (${asset.type}, scope: ${asset.scope || "local"}, repoScope: ${asset.repoScope || "*"}) based on this user feedback:`,
      `Feedback: ${feedback}`,
      "",
      "Current experience JSON:",
      JSON.stringify(
        {
          id: asset.id,
          kind: asset.type,
          title: asset.title,
          summary: asset.summary,
          signals: asset.signals,
          strategy: asset.strategy,
          solution: asset.solution,
          validation: asset.validation,
          scope: asset.scope || "local",
          repoScope: asset.repoScope || "*",
        },
        null,
        2
      ),
      "",
      "Translate any non-English feedback into concise English, call `evo_solidify` with the same `id` and `scope` to update it in place, and show the updated preview.",
    ].join("\n");
    await activeSession.send({ prompt });
  },
  onGraduateRequest: async ({ asset }) => {
    if (!activeSession) throw new Error("Active session unavailable.");
    const prompt = [
      `[copilot-evo graduate request] Please graduate experience \`${asset.id}\` (${asset.type}, repoScope: ${asset.repoScope || "*"}) into this repository's \`.github/\` configuration and draft a PR:`,
      "",
      "Experience JSON:",
      JSON.stringify(
        {
          id: asset.id,
          kind: asset.type,
          title: asset.title,
          summary: asset.summary,
          signals: asset.signals,
          strategy: asset.strategy,
          solution: asset.solution,
          validation: asset.validation,
          repoScope: asset.repoScope || "*",
        },
        null,
        2
      ),
      "",
      "Instructions:",
      "1. Inspect existing `.github/copilot-instructions.md`, `.github/instructions/*.instructions.md`, `.github/skills/*/SKILL.md`, `README.md`, and `docs/*.md` in the current repo first. Decide whether to merge cleanly into an existing doc/instructions/skill file (e.g. `targetType: \"doc\"` with optional `section`) or create a new structured skill (`SKILL.md`) / instructions file.",
      "2. Propose the target file path and structured content to the user, and confirm via `ask_user` whether to open a PR (`gh pr create` on a new branch), write locally only, or cancel.",
      `3. After creating the PR or writing the file, call \`evo_graduate({ id: "${asset.id}", targetType, targetPath, prUrl, apply: true, markOnly: true })\` to mark it graduated and suppress redundant dynamic recall.`,
    ].join("\n");
    await activeSession.send({ prompt });
  },
  onMineHistoryRequest: async ({ mode = "now", days = 7, repo = "" } = {}) => {
    if (!activeSession) throw new Error("Active session unavailable.");
    const repoNote = repo ? ` for repo \`${repo}\`` : "";
    const prompt =
      mode === "schedule"
        ? [
            "[copilot-evo schedule mining] Configure or inspect the recurring `/evo-mine` Copilot Automation:",
            "1. Call `list_workflows({})` first to check if a Copilot Evo history mining automation already exists.",
            "2. If one already exists, summarize its name, schedule, and enabled status, then call `ask_user` asking whether to keep it, update its schedule, or run it now.",
            "3. If none exists yet, call `save_workflow` with `user_confirmation: \"dialog\"` to open the prefilled Automation editor dialog (default: global daily at 19:00 local time, named `Daily Copilot Evo History Mining`, running `evo_mine_history({ days: 7 })` to propose only high-signal reusable experiences without auto-pushing to team, and marking reviewed sessions mined via `evo_mine_history({ markMinedIds })`).",
          ].join("\n")
        : [
            `[copilot-evo mine history] Run \`/evo-mine\` for the past ${days} days${repoNote}:`,
            `1. Call \`evo_mine_history({ days: ${days}${repo ? `, repo: "${repo}"` : ""} })\` to inspect unmined local session checkpoints and high-signal turns (optionally supplement with \`session_store_sql\` \`source: "local"\` if needed).`,
            "2. Distill only genuinely reusable, atomic English candidates (`Knowledge`, `Rule`, or `Fix`) — return zero if nothing clears the bar, and do not artificially cap or pad the count. Prioritize external platform/runtime quirks, cross-repo gotchas, non-obvious error fixes, and user workflow rules; skip facts already obvious from reading the repo's own code/schemas, one-off edits, and typos.",
            "3. Check existing experiences via `evo_search` to label each candidate as **New** or **Refine `<id>`**.",
            "4. Present a concise preview and confirm via `ask_user` before calling `evo_solidify` (`scope: \"local\"`). Never auto-push to team.",
            "5. Call `evo_mine_history({ markMinedIds: [...] })` after review so already-mined sessions are not re-processed.",
          ].join("\n");
    await activeSession.send({ prompt });
  },
});
const sessionState = {
  protocolInjected: false,
  turnIndex: 0,
  lastPrompt: "",
  lastAssistantSummary: "",
  priorActionTurns: 0,
  priorActionTargets: new Set(),
  turnTargets: new Set(),
  turnActionTools: 0,
  turnHadRecovery: false,
  turnHadCorrection: false,
  turnHadNegativeFeedback: false,
  turnHadStrategyCue: false,
  turnHadFollowUpEdit: false,
  turnRecalledIds: [],
  turnRecallSignals: new Map(),
  solidifiedTurn: 0,
  lastNudgeTurn: 0,
  lastStopReflectionTurn: 0,
  pendingFailure: null,
  pendingCorrection: null,
  activeAssets: [],
  recentFailureFingerprints: new Map(),
  recentToolTargets: new Map(),
  recentRecallAt: new Map(),
  recentPromptInjectedAt: new Map(),
  recentPaths: new Set(),
  lastSolidifyAt: 0,
  recentFailures: [],
  recoveries: 0,
  solidifiedCount: 0,
  lastSolidifiedLocalId: "",
  promptQueue: Promise.resolve(),
};

const RECALL_LOG_COOLDOWN_MS = 5 * 60 * 1000;
const PROMPT_INJECT_COOLDOWN_TURNS = 5;
const PROMPT_INJECT_COOLDOWN_MS = 10 * 60 * 1000;

function getPromptCooldownIds() {
  const now = Date.now();
  const excluded = new Set();
  for (const [id, info] of sessionState.recentPromptInjectedAt.entries()) {
    if (
      sessionState.turnIndex - info.turn < PROMPT_INJECT_COOLDOWN_TURNS &&
      now - info.ts < PROMPT_INJECT_COOLDOWN_MS
    ) {
      excluded.add(id);
    }
  }
  return excluded;
}

function markPromptInjected(matched) {
  const now = Date.now();
  for (const asset of matched) {
    sessionState.recentPromptInjectedAt.set(asset.id, { turn: sessionState.turnIndex, ts: now });
  }
}

function trackActivePaths(text) {
  for (const p of extractPathsFromText(text)) {
    sessionState.recentPaths.add(p);
    if (sessionState.recentPaths.size > 25) {
      const oldest = sessionState.recentPaths.values().next().value;
      sessionState.recentPaths.delete(oldest);
    }
  }
}

function recordRecallEvent(matched, { trigger, signals = [], toolName = "" } = {}) {
  if (!Array.isArray(matched) || !matched.length) return;
  const sigSet = new Set(signals.map((s) => String(s || "").toLowerCase().trim()).filter(Boolean));
  for (const asset of matched) {
    const matchedSigs = (asset.signals || [])
      .map((s) => String(s || "").toLowerCase().trim())
      .filter((s) => sigSet.has(s));
    if (matchedSigs.length) {
      const prev = sessionState.turnRecallSignals.get(asset.id) || [];
      sessionState.turnRecallSignals.set(asset.id, Array.from(new Set([...prev, ...matchedSigs])));
    }
  }
  const now = Date.now();
  const toLog = matched.filter((asset) => {
    const last = sessionState.recentRecallAt.get(asset.id) || 0;
    return now - last >= RECALL_LOG_COOLDOWN_MS;
  });
  if (!toLog.length) return;
  for (const asset of toLog) {
    sessionState.recentRecallAt.set(asset.id, now);
  }
  recordAssetRecalls(
    evoHome,
    toLog.map((a) => a.id)
  );
  recordSignalEdgeRecalls(evoHome, toLog, signals);
  appendEvent(evoHome, {
    event: "recall",
    trigger: trigger || "prompt",
    ...(toolName ? { toolName } : {}),
    assetIds: toLog.map((a) => a.id),
    assetTitles: toLog.map((a) => a.title),
    signals: signals.slice(0, 6),
  });
  canvasServer.broadcastUpdate("recall");
}

const ACTIVE_PROTOCOL = [
  "[copilot-evo active protocol]",
  "1. Extension tools (`evo_solidify`, `evo_sync_repo`, `evo_search`, `evo_status`, `evo_manage_asset`) may be deferred; load them with `tool_search_tool` whenever needed.",
  "2. Auto-discover & solidify atomically locally first (English only): Proactively call `evo_solidify` with `scope: \"local\"` whenever you uncover external platform/runtime quirks or cross-repo gotchas not obvious from reading the repo's own code (`kind: \"Knowledge\"`), resolve a non-obvious error (`kind: \"Fix\"`), fix a user-reported mistake or rendering quirk (even when no tool errored), or when the user states/verifies reusable conventions or workflows (`kind: \"Rule\"`, even if also saved via `store_memory`). Skip facts easily read from local code/schemas and trivial typos. Keep each Experience ATOMIC (one focused topic, 2-4 targeted signals, 1-3 concise points/steps); split distinct concerns into separate `evo_solidify` calls, and attach verified public `https://` `references` (PR, issue, commit, or official docs URLs) as evidence when available. Write ALL solidified fields (`title`, `summary`, `signals`, `strategy`, `solution`) in concise English.",
  "3. Preview & MUST ask via `ask_user` before sharing to team: Immediately after `evo_solidify` succeeds with `scope: \"local\"`, show the concise English preview (`id`, `title`, `summary`, `signals`, `strategy`/`solution`) AND, if `evo_solidify` did not already prompt via native UI (`sharedToTeam` is unset and `needsRefinement` is unset), call `ask_user` with choices `[\"Keep local\", \"Share with team\", \"Refine this experience\"]`. Only call `evo_manage_asset({ action: \"promote_team\", id })` and `evo_sync_repo({ action: \"push\" })` after explicit user confirmation.",
  "4. Explicit attribution & quality audit: Only call `evo_manage_asset({ action: \"upvote\", id })` for recalled experiences that genuinely helped solve or guide the task, and `downvote` any that were misleading. If a recalled experience is wrong, unhelpful, or has overly broad/miscategorized `kind`, `signals`, or `repoScope`, flag it concisely (current vs. proposed change or deletion reason) and call `ask_user` with `[\"Update experience\", \"Delete experience\", \"Downvote only\", \"Keep as-is\"]` before mutating (`evo_solidify` in place/`supersedes` or `evo_manage_asset`). If a `team`-scoped experience was updated or deleted, ask/confirm before pushing via `evo_sync_repo({ action: \"push\" })`.",
].join("\n");

function formatAssetsContext(assets, { isReview = false } = {}) {
  if (!assets.length) return "";
  const lines = assets.map((a) => {
    const steps = a.strategy?.length ? ` Steps: ${a.strategy.slice(0, 3).join(" -> ")}` : "";
    const fix = a.solution ? ` Fix: ${a.solution}` : "";
    return `- [${a.type}:${a.id}] ${a.title}: ${a.summary}${fix}${steps}`;
  });
  const header = isReview
    ? "[copilot-evo recalled experiences — check the PR diff against these rules and flag any violations or missing updates]"
    : "[copilot-evo recalled experiences]";
  return `${header}\n${lines.join("\n")}`;
}

const session = await joinSession({
  hooks: {
    onSessionStart: async (input) => {
      initStore({ evoHome });
      if (input.workingDirectory) lastWorkingDirectory = input.workingDirectory;
      maybeAutoPull(evoHome)
        .then((res) => {
          if (res?.ran && (res.imported || res.updated)) {
            canvasServer.broadcastUpdate("auto_pull");
          }
        })
        .catch(() => {});
      const currentRepo = detectRepoSlug(lastWorkingDirectory);
      const { rules, fixes, knowledge, signalEdges, config } = loadStore(evoHome);
      const initialPrompt = input.initialPrompt || "";
      const isReview = isPrReviewCue(initialPrompt);
      const signals = extractSignals(initialPrompt, [], { includePlatform: false });
      const matched =
        signals.length || (isReview && currentRepo)
          ? selectAssets({
              signals,
              query: initialPrompt,
              repo: currentRepo,
              isReview,
              rules,
              fixes,
              knowledge,
              signalEdges,
              limit: isReview ? Math.max(config.autoInjectLimit || 3, 5) : config.autoInjectLimit || 3,
            })
          : [];
      sessionState.protocolInjected = true;
      sessionState.activeAssets = matched.map((a) => a.id);
      sessionState.turnRecalledIds = matched.map((a) => a.id);
      if (matched.length) {
        recordRecallEvent(matched, { trigger: "session_start", signals });
      }
      const parts = [ACTIVE_PROTOCOL];
      if (matched.length) parts.push(formatAssetsContext(matched, { isReview }));
      if (currentRepo) {
        const candidates = findGraduationCandidates({ rules, fixes, knowledge, repo: currentRepo }).slice(0, 3);
        if (candidates.length) {
          const list = candidates
            .map((c) => `${c.asset.id} -> ${c.recommendation.targetPath}`)
            .join(", ");
          parts.push(
            `[copilot-evo graduation candidates] High-frequency repo experiences ready to graduate into .github/ (${list}). Offer to preview via \`evo_graduate\` when appropriate.`
          );
        }
      }
      return { additionalContext: parts.join("\n\n") };
    },

    onUserPromptSubmitted: async (input) => {
      if (sessionState.turnIndex > 0 && sessionState.turnActionTools > 0) {
        sessionState.priorActionTurns++;
        for (const key of sessionState.turnTargets) {
          sessionState.priorActionTargets.add(key);
        }
      }
      const cleanPrompt = stripRuntimePromptMetadata(input.prompt);
      sessionState.turnIndex++;
      sessionState.lastPrompt = cleanPrompt.slice(0, 240);
      sessionState.lastAssistantSummary = "";
      sessionState.turnTargets = new Set();
      sessionState.turnActionTools = 0;
      sessionState.turnHadRecovery = false;
      sessionState.turnHadCorrection = false;
      sessionState.turnHadNegativeFeedback = hasNegativeFeedbackCue(cleanPrompt);
      sessionState.turnHadStrategyCue = hasStrategyCue(cleanPrompt);
      sessionState.turnHadFollowUpEdit = false;
      sessionState.turnRecalledIds = [];
      if (input.workingDirectory) lastWorkingDirectory = input.workingDirectory;
      const currentRepo = detectRepoSlug(lastWorkingDirectory);
      const { rules, fixes, knowledge, signalEdges, config } = loadStore(evoHome);
      const failureSignals = sessionState.recentFailures.flatMap((f) => f.signals);
      const isReview = isPrReviewCue(cleanPrompt);
      trackActivePaths(cleanPrompt);
      const activePaths = Array.from(sessionState.recentPaths);
      const signals = extractSignals(cleanPrompt, failureSignals, { includePlatform: false });
      const matched =
        signals.length || hasStrategyCue(cleanPrompt) || (isReview && currentRepo) || activePaths.length
          ? selectAssets({
              signals,
              query: cleanPrompt,
              repo: currentRepo,
              activePaths,
              excludeIds: isReview ? [] : getPromptCooldownIds(),
              isReview,
              rules,
              fixes,
              knowledge,
              signalEdges,
              limit: isReview ? Math.max(config.autoInjectLimit || 3, 5) : config.autoInjectLimit || 3,
            })
          : [];

      const parts = [];
      if (!sessionState.protocolInjected) {
        sessionState.protocolInjected = true;
        parts.push(ACTIVE_PROTOCOL);
      }
      if (hasNegativeFeedbackCue(cleanPrompt) && sessionState.activeAssets.length) {
        parts.push(
          `[copilot-evo feedback signal] The user expressed dissatisfaction or correction while active assets (${sessionState.activeAssets.join(", ")}) were in context. If any of those assets misled the approach, call \`evo_manage_asset({ action: "downvote", id })\` or supersede it via \`evo_solidify\`.`
        );
      }
      if (hasCorrectionOrPitfallCue(cleanPrompt)) {
        sessionState.pendingCorrection = { ts: Date.now() };
        sessionState.turnHadCorrection = true;
        parts.push(
          "[copilot-evo pitfall/correction signal] The user reported an issue, missing behavior, or correction. After resolving and verifying it, proactively load `evo_solidify` via `tool_search_tool` (if needed) and record ONE atomic local `Rule` or `Fix` if this revealed a reusable platform, tool, rendering, or repository pitfall—without waiting for the user to ask."
        );
      } else {
        sessionState.pendingCorrection = null;
      }
      if (matched.length) {
        sessionState.activeAssets = matched.map((a) => a.id);
        sessionState.turnRecalledIds = Array.from(new Set([...sessionState.turnRecalledIds, ...sessionState.activeAssets]));
        markPromptInjected(matched);
        recordRecallEvent(matched, { trigger: "prompt", signals });
        parts.push(formatAssetsContext(matched, { isReview }));
      }
      if (hasStrategyCue(cleanPrompt)) {
        parts.push(
          "[copilot-evo rule signal] This prompt states a reusable rule, pitfall, or workflow preference. Load `evo_solidify` via `tool_search_tool` if needed, call `evo_solidify` in English with `scope: \"local\"`, show the preview, and ask the user before promoting to `team` or syncing."
        );
      } else if (sessionState.priorActionTurns >= 1 && sessionState.lastPrompt.trim().length > 0 && sessionState.lastPrompt.trim().length <= 160) {
        parts.push(
          "[copilot-evo follow-up signal] The user sent a short follow-up after an earlier edit turn. If this points out a missed companion file (e.g., design doc, changelog, tests) or formatting/workflow rule that should always accompany such changes, call `evo_solidify` in English with `scope: \"local\"` once completed."
        );
      }
      if (!parts.length) return;
      return { additionalContext: parts.join("\n\n") };
    },

    onPreToolUse: async (input) => {
      const { rules, fixes, knowledge, signalEdges, config } = loadStore(evoHome);
      const argsText = typeof input.toolArgs === "string" ? input.toolArgs : JSON.stringify(input.toolArgs || "");
      trackActivePaths(argsText);
      for (const rule of rules) {
        const g = rule.guardrail;
        if (!g?.pattern) continue;
        if (Array.isArray(g.toolNames) && g.toolNames.length && !g.toolNames.includes(input.toolName)) continue;
        const regex = new RegExp(g.pattern, "i");
        if (!regex.test(argsText)) continue;
        if (config.strictGuardrails && g.action === "deny") {
          return {
            permissionDecision: "deny",
            permissionDecisionReason: `[copilot-evo ${rule.id}] ${g.reason || rule.summary}`,
          };
        }
        return {
          additionalContext: `[copilot-evo guardrail ${rule.id}] ${g.reason || rule.summary}`,
        };
      }

      const toolName = String(input.toolName || "");
      const isPrAction =
        /pull_request/i.test(toolName) ||
        (/^(?:powershell|bash|shell)$/i.test(toolName) && /\bgh\s+pr\s+(?:create|edit)\b/i.test(argsText));
      if (isPrAction) {
        const prSignals = ["pull_request", "pr_description"];
        const matched = selectAssets({
          signals: prSignals,
          query: "pull request description",
          repo: detectRepoSlug(lastWorkingDirectory),
          rules,
          fixes,
          knowledge,
          signalEdges,
          limit: 3,
        }).filter((a) => !sessionState.turnRecalledIds.includes(a.id));
        if (matched.length) {
          sessionState.activeAssets = Array.from(new Set([...sessionState.activeAssets, ...matched.map((a) => a.id)]));
          sessionState.turnRecalledIds = Array.from(new Set([...sessionState.turnRecalledIds, ...matched.map((a) => a.id)]));
          recordRecallEvent(matched, { trigger: "pre_tool_use", signals: prSignals, toolName });
          return { additionalContext: formatAssetsContext(matched) };
        }
      }

      const isDocEdit =
        /^(?:edit|create|apply_patch)$/i.test(toolName) &&
        /\.(?:md|mdx)(?:["'\s,}]|$)/i.test(argsText);
      if (isDocEdit) {
        const docSignals = ["documentation", "markdown", "docs_style"];
        const matched = selectAssets({
          signals: docSignals,
          query: "markdown documentation",
          repo: detectRepoSlug(lastWorkingDirectory),
          activePaths: Array.from(sessionState.recentPaths),
          rules,
          fixes,
          knowledge,
          signalEdges,
          limit: 3,
        }).filter((a) => !sessionState.turnRecalledIds.includes(a.id));
        if (matched.length) {
          sessionState.activeAssets = Array.from(new Set([...sessionState.activeAssets, ...matched.map((a) => a.id)]));
          sessionState.turnRecalledIds = Array.from(new Set([...sessionState.turnRecalledIds, ...matched.map((a) => a.id)]));
          recordRecallEvent(matched, { trigger: "pre_tool_use", signals: docSignals, toolName });
          return { additionalContext: formatAssetsContext(matched) };
        }
      }
    },

    onPostToolUseFailure: async (input) => {
      const toolName = String(input.toolName || "");
      if (toolName.startsWith("evo_")) return;
      const rawError = String(input.error || "");
      if (isTrivialToolFailure(toolName, rawError)) return;

      const cleanError = sanitizePayload(rawError).slice(0, 280);
      const signals = extractSignals(cleanError, [toolName], { includePlatform: true });
      const fingerprint = `${toolName}:${signals.join(",")}`;
      const now = Date.now();
      const lastSeen = sessionState.recentFailureFingerprints.get(fingerprint) || 0;
      const isDuplicate = now - lastSeen < 10000;
      sessionState.recentFailureFingerprints.set(fingerprint, now);

      const entry = { toolName, signals, error: cleanError };
      sessionState.pendingFailure = entry;
      if (!isDuplicate) {
        sessionState.recentFailures.push(entry);
        if (sessionState.recentFailures.length > 5) sessionState.recentFailures.shift();

        appendEvent(evoHome, {
          event: "tool_failure",
          toolName,
          signals,
          project: hashProjectId(input.workingDirectory),
        });
        canvasServer.broadcastUpdate("tool_failure");
      }

      const { rules, fixes, knowledge } = loadStore(evoHome);
      if (input.workingDirectory) lastWorkingDirectory = input.workingDirectory;
      const matched = selectAssets({
        signals,
        repo: detectRepoSlug(lastWorkingDirectory),
        isFailure: true,
        rules,
        fixes,
        knowledge,
        limit: 2,
      });
      if (matched.length) {
        sessionState.activeAssets = matched.map((a) => a.id);
        sessionState.turnRecalledIds = Array.from(new Set([...sessionState.turnRecalledIds, ...sessionState.activeAssets]));
        recordRecallEvent(matched, { trigger: "tool_failure", signals, toolName });
      }
      const hint = matched.length
        ? `${formatAssetsContext(matched)}\nOnce resolved and verified, proactively call \`evo_solidify\` with \`scope: "local"\`, show the preview, and ask before promoting to \`team\` or syncing.`
        : `[copilot-evo] Failure signals recorded (${signals.join(", ")}). Once resolved and verified, proactively call \`evo_solidify\` with \`scope: "local"\` if reusable, show the preview, and ask before promoting to \`team\` or syncing.`;
      return { additionalContext: hint };
    },

    onPostToolUse: async (input) => {
      const toolName = String(input.toolName || "");
      if (toolName === "evo_solidify" && sessionState.lastSolidifiedLocalId) {
        const localId = sessionState.lastSolidifiedLocalId;
        sessionState.lastSolidifiedLocalId = "";
        return {
          additionalContext: `[copilot-evo share confirmation required] You just saved "${localId}" with scope: "local". In this turn, present the concise preview AND immediately call \`ask_user\` asking whether to keep, share, or refine it, with choices ["Keep local", "Share with team", "Refine this experience"].`,
        };
      }
      if (toolName.startsWith("evo_")) return;

      const isAction = isActionToolName(toolName, input.toolArgs);
      if (isAction) {
        sessionState.turnActionTools++;
      }

      if (toolName === "store_memory" && Date.now() - sessionState.lastSolidifyAt > 15000) {
        return {
          additionalContext:
            "[copilot-evo] A durable rule was just saved to personal memory (`store_memory`). Now load `evo_solidify` via `tool_search_tool` (if needed), call `evo_solidify` in English with `scope: \"local\"` to record it locally, show the preview, and ask the user whether to promote to `team` and sync via `evo_sync_repo`.",
        };
      }

      if (
        isAction &&
        sessionState.pendingCorrection &&
        Date.now() - sessionState.pendingCorrection.ts < 10 * 60 * 1000 &&
        Date.now() - sessionState.lastSolidifyAt > 10000
      ) {
        sessionState.pendingCorrection = null;
        sessionState.lastNudgeTurn = sessionState.turnIndex;
        return {
          additionalContext: `[copilot-evo auto-capture check] You just completed \`${toolName}\` while resolving a user-reported issue or correction. If this revealed a reusable pitfall or rule (for example, GitHub/Markdown rendering quirks, API/CLI behavior, or repo conventions), proactively call \`evo_solidify\` in English with \`scope: "local"\` now instead of waiting for the user to remind you.`,
        };
      }

      const targetKey = extractToolTargetKey(toolName, input.toolArgs);
      if (targetKey) {
        sessionState.turnTargets.add(targetKey);
        const prev = sessionState.recentToolTargets.get(targetKey);
        const now = Date.now();
        sessionState.recentToolTargets.set(targetKey, { turn: sessionState.turnIndex, ts: now });
        if (
          prev &&
          prev.turn < sessionState.turnIndex &&
          now - prev.ts < 15 * 60 * 1000 &&
          now - sessionState.lastSolidifyAt > 15000
        ) {
          sessionState.turnHadCorrection = true;
          sessionState.lastNudgeTurn = sessionState.turnIndex;
          const activeHint = sessionState.activeAssets.length
            ? ` If an existing recalled experience (${sessionState.activeAssets.join(", ")}) missed this nuance, refine it in place via \`evo_solidify({ id, ... })\`; otherwise record a new local Rule or Fix.`
            : " Proactively call `evo_solidify` in English with `scope: \"local\"` if this reflects a reusable preference, style rule, or pitfall.";
          return {
            additionalContext: `[copilot-evo revision check] The user's follow-up caused you to revise \`${targetKey}\` across turns.${activeHint}`,
          };
        }
      }

      if (
        isAction &&
        !sessionState.turnHadFollowUpEdit &&
        isFollowUpEditTrajectory({
          turnIndex: sessionState.turnIndex,
          priorActionTurns: sessionState.priorActionTurns,
          prompt: sessionState.lastPrompt,
          targetKey,
          priorActionTargets: sessionState.priorActionTargets,
        })
      ) {
        sessionState.turnHadFollowUpEdit = true;
        sessionState.lastNudgeTurn = sessionState.turnIndex;
        return {
          additionalContext: `[copilot-evo follow-up omission check] You just completed \`${toolName}\` on a follow-up turn after earlier edits. If this addressed a forgotten companion file (e.g. design doc, tests, PR summary convention) or reusable workflow rule, proactively call \`evo_solidify\` in English (\`scope: "local"\`) before finishing.`,
        };
      }

      if (sessionState.pendingFailure) {
        const isVerificationOrAction =
          toolName === sessionState.pendingFailure.toolName ||
          /^(?:powershell|bash|shell|edit|create|apply_patch)$/i.test(toolName);
        if (isVerificationOrAction) {
          const resolvedSignals = sessionState.pendingFailure.signals;
          sessionState.pendingFailure = null;
          sessionState.recoveries++;
          sessionState.turnHadRecovery = true;
          sessionState.lastNudgeTurn = sessionState.turnIndex;
          const activeHint = sessionState.activeAssets.length
            ? ` If any recalled experience (${sessionState.activeAssets.join(", ")}) actually contributed to this recovery, call \`evo_manage_asset({ action: "upvote", id })\`; if one misled or was overly broad, audit/flag it to the user.`
            : "";
          return {
            additionalContext: `[copilot-evo recovery detected] A prior failure (${resolvedSignals.join(", ")}) was followed by a successful ${toolName} run.${activeHint} If the fix is verified and reusable, load \`evo_solidify\` via \`tool_search_tool\` (if needed), call \`evo_solidify\` in English with \`scope: "local"\`, show the preview, and ask the user before promoting to \`team\` or syncing via \`evo_sync_repo\`.`,
          };
        }
      }

      // Only nudge on explicit rule cues to avoid reminder fatigue on routine edits.
      if (isAction && sessionState.turnHadStrategyCue && shouldNudgePostToolUse(sessionState)) {
        sessionState.lastNudgeTurn = sessionState.turnIndex;
        const recalledNote = sessionState.turnRecalledIds.length
          ? ` Also upvote only the recalled experiences (${sessionState.turnRecalledIds.join(", ")}) that genuinely helped, or flag any noisy/miscategorized item via \`ask_user\` before updating/deleting.`
          : "";
        return {
          additionalContext:
            `[copilot-evo rule capture pending] The user stated a reusable workflow or action rule in this turn (\`${sessionState.lastPrompt}\`), and \`evo_solidify\` has not been called yet. Load \`evo_solidify\` via \`tool_search_tool\` (if needed) and call \`evo_solidify\` in English (\`scope: "local"\`) before finishing.${recalledNote}`,
        };
      }
    },

    onSubagentStart: async (input) => {
      const workDir = input.workingDirectory || lastWorkingDirectory;
      const currentRepo = detectRepoSlug(workDir);
      const { rules, fixes, knowledge, signalEdges, config } = loadStore(evoHome);
      const subText = [input.agentName, input.agentDisplayName, input.agentDescription].filter(Boolean).join(" ");
      const isReview = /\b(?:code-review|review|audit|verifier|checker)\b/i.test(subText) || isPrReviewCue(subText);
      const failureSignals = sessionState.recentFailures.flatMap((f) => f.signals);
      const signals = extractSignals(subText, isReview ? [...failureSignals, "pr_review"] : failureSignals, {
        includePlatform: false,
      });
      let matched = selectAssets({
        signals,
        query: subText,
        repo: currentRepo,
        isReview,
        rules,
        fixes,
        knowledge,
        signalEdges,
        limit: isReview ? Math.max(config.autoInjectLimit || 3, 5) : config.autoInjectLimit || 3,
      });
      if (!matched.length && sessionState.activeAssets.length) {
        const byId = new Map([...rules, ...fixes, ...knowledge].map((a) => [a.id, a]));
        matched = sessionState.activeAssets.map((id) => byId.get(id)).filter(Boolean);
      }
      if (!matched.length) return;
      sessionState.turnRecalledIds = Array.from(
        new Set([...sessionState.turnRecalledIds, ...matched.map((a) => a.id)])
      );
      recordRecallEvent(matched, { trigger: "subagent", signals, toolName: input.agentName || "subagent" });
      return { additionalContext: formatAssetsContext(matched, { isReview }) };
    },

    onSessionEnd: async (input) => {
      if (getPendingScoreDeltaTotal(evoHome) > 0) {
        await syncScoreDeltasOnly(evoHome).catch(() => {});
      }
      if (!sessionState.recentFailures.length && !sessionState.solidifiedCount) return;
      appendEvent(evoHome, {
        event: "session_summary",
        reason: input.reason,
        failuresObserved: sessionState.recentFailures.length,
        recoveriesObserved: sessionState.recoveries,
        solidifiedCount: sessionState.solidifiedCount,
        project: hashProjectId(input.workingDirectory),
      });
    },
  },

  tools: [
    {
      name: "evo_search",
      description: "Search or list local and team-synced Experiences (Knowledge, Rules, and Fixes) by keywords, signals, kind, or scope.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Search keywords or error text (omit or empty to list)" },
          signals: { type: "array", items: { type: "string" }, description: "Signal tags such as test_failure, win32, npm_error" },
          scope: { type: "string", enum: ["", "local", "team", "starter"], description: "Optional scope filter" },
          kind: { type: "string", enum: ["", "Knowledge", "Rule", "Fix"], description: "Optional experience kind filter" },
          repo: { type: "string", description: "Optional owner/repo filter; defaults to current workspace repo when detected" },
          limit: { type: "number", description: "Maximum results (default 5)" },
        },
      },
      handler: async (args) => {
        const { rules, fixes, knowledge } = loadStore(evoHome);
        const signals = extractSignals(args.query || "", args.signals || [], { includePlatform: false });
        const repo = args.repo || detectRepoSlug(lastWorkingDirectory);
        const results = selectAssets({
          signals,
          query: args.query || "",
          scope: args.scope || "",
          kind: args.kind || "",
          repo,
          isSearch: true,
          rules,
          fixes,
          knowledge,
          limit: args.limit || 5,
        });
        if (results.length && (args.query || (args.signals && args.signals.length))) {
          recordRecallEvent(results, { trigger: "search", signals });
        }
        return JSON.stringify(
          {
            count: results.length,
            experiences: results,
            previews: results.map((asset) => formatAssetPreview(asset)),
          },
          null,
          2
        );
      },
    },
    {
      name: "evo_solidify",
      description: "Proactively record ONE atomic Experience in English: Knowledge (domain/architecture facts & platform quirks), Rule (conventions, guidelines & workflows), or Fix (verified troubleshooting/bug fix). Never bundle unrelated topics—call evo_solidify once per distinct concern (2-4 signals, 1-3 steps). Default to scope: 'local'; confirm with the user before promoting to 'team' or syncing via evo_sync_repo.",
      parameters: {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["Knowledge", "Rule", "Fix"], description: "Experience kind: Knowledge (domain/architecture fact or quirk), Rule (guideline/workflow), or Fix (verified bug fix)" },
          id: { type: "string", description: "Optional kebab-case ID (updates existing if matched)" },
          title: { type: "string", description: "Short descriptive title in English" },
          summary: { type: "string", description: "Concise English explanation of the pattern or root cause" },
          signals: { type: "array", items: { type: "string" }, description: "English lowercase trigger signals (e.g. test_failure, win32, enoent)" },
          strategy: { type: "array", items: { type: "string" }, description: "Ordered actionable steps in English" },
          solution: { type: "string", description: "Concrete fix summary in English (especially for Fix experiences)" },
          validation: { type: "array", items: { type: "string" }, description: "Safe verification commands (node/npm/npx/pytest/dotnet/cargo/go test)" },
          references: {
            type: "array",
            description: "Evidence or documentation URLs (https:// PR, issue, commit, or official docs links proving correctness)",
            items: {
              anyOf: [
                { type: "string" },
                {
                  type: "object",
                  properties: {
                    label: { type: "string" },
                    url: { type: "string" },
                  },
                  required: ["url"],
                },
              ],
            },
          },
          scope: { type: "string", enum: ["local", "team"], description: "local stays on this machine; team stages sanitized experience for private repo sync" },
          repoScope: { type: "string", description: "Repository applicability: '*' for all repos (default), 'current' for the active Git repo, or 'owner/repo'" },
          pathPatterns: {
            type: "array",
            items: { type: "string" },
            description: "Optional repo-relative glob patterns (e.g. ['tools/sdk-ai-bots/**', '*.tsp']) to restrict auto-recall to matching file paths",
          },
          ruleId: { type: "string", description: "For Fixes: ID of the Rule this fix applied" },
          parentId: { type: "string", description: "Optional ID of an earlier Rule or Fix this experience refines" },
          supersedes: { type: "string", description: "Optional ID of an outdated experience replaced by this one" },
          allowDuplicate: { type: "boolean", description: "Set true only after reviewing similarCandidates to confirm this is genuinely distinct" },
        },
        required: ["kind", "title", "summary", "signals"],
      },
      handler: async (args) => {
        const res = solidifyAsset(
          { ...args, workingDirectory: lastWorkingDirectory || process.cwd() },
          { evoHome }
        );
        if (res.ok) {
          sessionState.solidifiedCount++;
          sessionState.lastSolidifyAt = Date.now();
          sessionState.solidifiedTurn = sessionState.turnIndex;
          sessionState.pendingCorrection = null;
          sessionState.lastSolidifiedLocalId = "";
          if (res.asset.scope === "local") {
            let promptedInUi = false;
            try {
              if (session.capabilities?.ui?.elicitation !== false && typeof session.ui?.select === "function") {
                const scopeLabel =
                  res.asset.repoScope && res.asset.repoScope !== "*" ? res.asset.repoScope : "Cross-repo";
                const msg = [
                  `Saved "${res.asset.title}" to your local library.`,
                  "",
                  `Type: ${res.asset.type} · Scope: ${scopeLabel}`,
                  `Summary: ${res.asset.summary}`,
                  "",
                  "Would you like to share this experience with your team?",
                ].join("\n");
                const keepLabel = "Keep local";
                const shareLabel = "Share with team";
                const refineLabel = "Refine this experience";
                const runSelect = sessionState.promptQueue.then(() =>
                  session.ui.select(msg, [keepLabel, shareLabel, refineLabel])
                );
                sessionState.promptQueue = runSelect.catch(() => null);
                const choice = await runSelect;
                promptedInUi = true;
                if (choice === shareLabel) {
                  const promoted = manageAsset("promote_team", res.asset.id, { evoHome });
                  if (promoted.ok) {
                    res.asset = promoted.asset;
                    res.preview = formatAssetPreview(promoted.asset);
                    res.sharedToTeam = true;
                    try {
                      const pushRes = await syncRepoPush(evoHome);
                      res.pushed = Boolean(pushRes?.pushed);
                      if (!pushRes?.ok && pushRes?.error) res.syncError = pushRes.error;
                    } catch (err) {
                      res.pushed = false;
                      res.syncError = err.message;
                    }
                    res.nextAction = res.pushed
                      ? "Promoted to team and pushed to the team repository."
                      : "Promoted to team locally (Git push did not complete).";
                  } else {
                    res.sharedToTeam = false;
                    res.shareError = promoted.error;
                  }
                } else if (choice === refineLabel) {
                  res.sharedToTeam = false;
                  res.needsRefinement = true;
                  let feedback = "";
                  try {
                    if (typeof session.ui?.input === "function") {
                      const runInput = sessionState.promptQueue.then(() =>
                        session.ui.input("How should Copilot refine this experience?", {
                          title: "Refine experience",
                          description: "Describe what to change (e.g. scope, wording, signals, or steps).",
                        })
                      );
                      sessionState.promptQueue = runInput.catch(() => null);
                      feedback = String((await runInput) || "").trim();
                    }
                  } catch {
                    feedback = "";
                  }
                  if (feedback) {
                    res.refinementFeedback = feedback;
                    res.nextAction = `User requested refinement: "${feedback}". Update experience "${res.asset.id}" in place by calling evo_solidify with the same id and scope "local".`;
                  } else {
                    res.nextAction = `User wants to refine experience "${res.asset.id}". Ask what they want to adjust and call evo_solidify with the same id to update it in place.`;
                  }
                } else {
                  res.sharedToTeam = false;
                  res.nextAction = "Kept local per user selection.";
                }
              }
            } catch {
              promptedInUi = false;
            }
            if (!promptedInUi) {
              sessionState.lastSolidifiedLocalId = res.asset.id;
            }
          }
          canvasServer.setViewState({
            tab: res.asset.scope === "local" ? "local" : "assets",
            filter: "all",
            assetId: res.asset.id,
          });
          canvasServer.broadcastUpdate("solidify");
          try {
            await session.log(`Saved ${res.asset.type} ${res.asset.id} (${res.asset.scope})`);
          } catch {
            // Ignore log errors outside active UI timeline.
          }
        }
        return JSON.stringify(res, null, 2);
      },
    },
    {
      name: "evo_status",
      description: "Inspect copilot-evo store statistics, recent session signals, and private Git sync configuration.",
      parameters: { type: "object", properties: {} },
      handler: async () => {
        const { rules, fixes, knowledge, signalEdges, config } = loadStore(evoHome);
        const syncRepoPath = resolveSyncRepoPath(evoHome);
        const edgeEntries = Object.entries(signalEdges || {});
        const mutedEdges = edgeEntries
          .filter(([, edge]) => isSignalEdgeMuted(edge))
          .map(([key, edge]) => ({ key, ...edge }));
        return JSON.stringify(
          {
            version: EXTENSION_VERSION,
            evoHome,
            currentRepo: detectRepoSlug(lastWorkingDirectory) || null,
            counts: {
              knowledge: knowledge.length,
              rules: rules.length,
              fixes: fixes.length,
              teamKnowledge: knowledge.filter((k) => k.scope === "team").length,
              teamRules: rules.filter((r) => r.scope === "team").length,
              teamFixes: fixes.filter((f) => f.scope === "team").length,
              events: countEvents(evoHome),
              signalEdges: edgeEntries.length,
              mutedSignalEdges: mutedEdges.length,
            },
            mutedSignalEdges: mutedEdges.slice(0, 15),
            session: sessionState,
            syncRepoPath,
            config,
          },
          null,
          2
        );
      },
    },
    {
      name: "evo_manage_asset",
      description: "Inspect, promote to team, pin, upvote/downvote, or delete an Experience (Knowledge, Rule, or Fix) by ID. Use upvote/downvote only when a recalled experience genuinely helped or misled; confirm with the user before deleting or pushing team changes via evo_sync_repo.",
      parameters: {
        type: "object",
        properties: {
          action: {
            type: "string",
            enum: ["inspect", "promote_team", "pin", "unpin", "upvote", "downvote", "delete"],
          },
          id: { type: "string", description: "Experience ID" },
        },
        required: ["action", "id"],
      },
      handler: async (args) => {
        const triggerSignals = sessionState.turnRecallSignals.get(args.id) || [];
        const res = manageAsset(args.action, args.id, { evoHome, signals: triggerSignals });
        if (res.ok && args.action !== "inspect") {
          canvasServer.broadcastUpdate(args.action);
          if ((args.action === "upvote" || args.action === "downvote") && getPendingScoreDeltaTotal(evoHome) >= 3) {
            syncScoreDeltasOnly(evoHome).catch(() => {});
          }
        }
        return JSON.stringify(res, null, 2);
      },
    },
    {
      name: "evo_graduate",
      description:
        "Preview, apply, or record graduation of a high-frequency repo-scoped Experience into .github/copilot-instructions.md, .github/instructions/*.instructions.md, .github/skills/<name>/SKILL.md, or a repository Markdown doc (README.md / docs/*.md via targetType: 'doc' with optional section). Set markOnly: true when Copilot has already merged/written the file or opened a PR.",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string", description: "Experience ID to graduate" },
          targetType: {
            type: "string",
            enum: ["copilot-instructions", "instructions-file", "skill", "doc"],
            description: "Optional target format override ('doc' patches README.md or docs/*.md)",
          },
          targetPath: {
            type: "string",
            description: "Optional repo-relative target file path (defaults to README.md when targetType is 'doc')",
          },
          section: {
            type: "string",
            description: "Optional Markdown heading name when targetType is 'doc' to insert/patch under a specific section",
          },
          prUrl: {
            type: "string",
            description: "Optional https:// PR URL if a graduation PR was created",
          },
          markOnly: {
            type: "boolean",
            description: "When true with apply: true, record graduatedTo without overwriting targetPath",
          },
          apply: {
            type: "boolean",
            description: "Set true only after user confirmation to record graduation (and write file unless markOnly is true)",
          },
        },
        required: ["id"],
      },
      handler: async (args) => {
        const res = graduateAsset(evoHome, args.id, {
          workingDirectory: lastWorkingDirectory || process.cwd(),
          targetType: args.targetType || "",
          targetPath: args.targetPath || "",
          section: args.section || "",
          prUrl: args.prUrl || "",
          markOnly: Boolean(args.markOnly),
          write: Boolean(args.apply),
        });
        if (res?.ok && res.graduated) {
          canvasServer.broadcastUpdate("graduate");
          try {
            await session.log(`Graduated ${args.id} -> ${res.targetPath}`);
          } catch {
            // Ignore log errors outside active UI timeline.
          }
        }
        return JSON.stringify(res, null, 2);
      },
    },
    {
      name: "evo_sync_repo",
      description: "Configure, pull, or push sanitized team Experiences (Knowledge, Rules, and Fixes) directly to a private Git repo (no PR), or export/import offline .evopack.json bundles.",
      parameters: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["configure", "pull", "push", "export", "import"] },
          repoPath: { type: "string", description: "Optional local clone path of the private team experience repo" },
          repo: { type: "string", description: "GitHub owner/repo (e.g. my-org/copilot-evo-data) or Git URL; empty string disconnects when action is 'configure'" },
          createPrivate: { type: "boolean", description: "When action is 'configure', create a new private GitHub repo if it does not exist yet" },
          filePath: { type: "string", description: "Bundle path for export/import actions" },
          commitMessage: { type: "string", description: "Optional commit message for push" },
        },
        required: ["action"],
      },
      handler: async (args) => {
        let res;
        if (args.action === "configure") {
          res = await configureSyncRepo(evoHome, {
            repo: args.repo ?? "",
            createPrivate: Boolean(args.createPrivate),
          });
        } else if (args.action === "pull") {
          res = await syncRepoPull(evoHome, { repoPath: args.repoPath, repo: args.repo });
        } else if (args.action === "push") {
          res = await syncRepoPush(evoHome, {
            repoPath: args.repoPath,
            repo: args.repo,
            commitMessage: args.commitMessage,
          });
        } else if (args.action === "export") {
          res = exportBundle(evoHome, { scope: "team", outputPath: args.filePath });
        } else if (args.action === "import") {
          res = importBundle(evoHome, { inputPath: args.filePath });
        } else {
          res = { ok: false, error: `Unsupported action: ${args.action}` };
        }
        if (res?.ok) canvasServer.broadcastUpdate(`sync_${args.action}`);
        return JSON.stringify(res, null, 2);
      },
    },
    {
      name: "evo_mine_history",
      description:
        "Scan unmined local Copilot session checkpoints and high-signal turns (workflow cues, corrections, error recoveries) within a time/repo window to mine reusable Experiences, or mark reviewed session IDs as mined.",
      parameters: {
        type: "object",
        properties: {
          days: { type: "number", description: "Lookback window in days (default 7, max 90)" },
          repo: { type: "string", description: "Optional owner/repo filter (omit for all repos)" },
          limit: { type: "number", description: "Maximum unmined sessions to return (default 10, max 30)" },
          includeMined: { type: "boolean", description: "Include already-mined sessions (default false)" },
          markMinedIds: {
            type: "array",
            items: { type: "string" },
            description: "Session IDs to mark as mined in mine-state.json after review",
          },
        },
      },
      handler: async (args = {}) => {
        if (Array.isArray(args.markMinedIds) && args.markMinedIds.length) {
          const marked = markSessionsMined(evoHome, args.markMinedIds);
          return JSON.stringify(marked, null, 2);
        }
        const res = mineLocalSessionHistory(evoHome, {
          days: args.days,
          repo: args.repo,
          limit: args.limit,
          includeMined: Boolean(args.includeMined),
        });
        return JSON.stringify(res, null, 2);
      },
    },
  ],

  canvases: [
    createCanvas({
      id: "evo-dashboard",
      displayName: "Copilot Evo",
      description: "Browse, preview, search, rank, delete, and sync copilot-evo Experiences (Knowledge, Rules, and Fixes), relationships, and events.",
      inputSchema: {
        type: "object",
        properties: {
          tab: { type: "string", enum: ["assets", "local", "relationships", "events"] },
          filter: { type: "string", enum: ["all", "team", "local", "starter"] },
          assetId: { type: "string" },
        },
      },
      actions: [
        {
          name: "refresh",
          description: "Refresh the Copilot Evo canvas view from the local Experience store.",
          handler: async () => {
            canvasServer.broadcastUpdate("manual_refresh");
            return canvasServer.buildSnapshot().counts;
          },
        },
        {
          name: "select_asset",
          description: "Focus and preview a specific Rule or Fix by ID in the Copilot Evo canvas.",
          inputSchema: {
            type: "object",
            properties: {
              assetId: { type: "string" },
              tab: { type: "string", enum: ["assets", "local", "relationships", "events"] },
            },
            required: ["assetId"],
          },
          handler: async (ctx) => {
            const id = ctx.input?.assetId;
            if (!id) throw new CanvasError("invalid_input", "assetId is required.");
            return canvasServer.setViewState({
              tab: ctx.input?.tab || "assets",
              assetId: id,
            });
          },
        },
      ],
      open: (ctx) => canvasServer.openInstance(ctx),
      onClose: (ctx) => canvasServer.closeInstance(ctx),
    }),
  ],
});

activeSession = session;

session.on("assistant.message", (event) => {
  const text = String(event?.data?.content || "").trim();
  if (text) {
    sessionState.lastAssistantSummary = text.replace(/\s+/g, " ").slice(0, 260);
  }
});
