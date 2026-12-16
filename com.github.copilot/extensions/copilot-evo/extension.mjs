import fs from "node:fs";
import path from "node:path";
import { CanvasError, createCanvas, joinSession } from "@github/copilot-sdk/extension";
import { detectRepoSlug, getCopilotHome, getEvoHome, getSessionStateDir } from "./common.mjs";
import {
  collectKnownRepositories,
  createTurnMemoryTracker,
  findObservedMemoryById,
  observeCopilotMemories,
  resolveObservedMemoryForVote,
  syncCloudMemories,
} from "./memory-observer.mjs";
import {
  ARTIFACT_TYPES,
  buildShareDraft,
  connectSharedRepo,
  disconnectSharedRepo,
  getSharedGuidanceItem,
  listSharedGuidance,
  publishSharedGuidance,
  readSharedConfig,
  readSharedManifest,
  recordSharedInstructionRecall,
  recordSharedSkillRecall,
  recordSharedVote,
  removeSharedGuidanceItem,
  syncSharedGuidance,
  updateSharedGuidanceItem,
  updateSharedSyncPreferences,
} from "./shared-guidance.mjs";
import {
  DREAMING_NOTE,
  importMemoriesToCopilot,
  loadMineState,
  markSessionsMined,
  scanSessionsForMining,
} from "./mining.mjs";
import {
  CAPTURE_MODES,
  createMemoryCaptureController,
  normalizeCaptureMode,
  readCaptureConfig,
  saveCaptureConfig,
} from "./memory-capture.mjs";
import { listLocalAssets } from "./local-assets.mjs";
import {
  applyRepoGraduation,
  applyUserGraduation,
  buildDedicatedGraduationPrompt,
  buildDedicatedLocalEditPrompt,
  buildDedicatedLocalSharePrompt,
  buildDedicatedMemoryUpdatePrompt,
  buildDedicatedSharePrompt,
  buildDedicatedSharedEditPrompt,
  buildDedicatedUserGraduationPrompt,
  clearMemoryProposal,
  dismissMemoryProposal,
  loadGraduations,
  loadMemoryProposals,
  planRepoGraduation,
  planUserGraduation,
  PROPOSAL_KINDS,
  PROPOSAL_TARGETS,
  recordMemoryProposal,
  recordSharedMemoryGraduation,
  refreshRepoGraduationPrStatus,
  REPO_GRADUATION_TARGETS,
  updateRepoGraduationStatus,
  USER_GRADUATION_TARGETS,
} from "./graduation.mjs";
import { createEvoCanvasServer } from "./canvas-server.mjs";
import { checkForPluginUpdate, getInstalledPluginVersion } from "./update-check.mjs";

const EXTENSION_VERSION = getInstalledPluginVersion();
const PASSIVE_SYNC_THROTTLE_MS = 5 * 60 * 1000;

const copilotHome = getCopilotHome();
const evoHome = getEvoHome(undefined, copilotHome);
const sessionStateDir = getSessionStateDir(undefined, copilotHome);
fs.mkdirSync(evoHome, { recursive: true });

let lastWorkingDirectory = process.cwd();
let activeSession = null;
const turnMemoryTracker = createTurnMemoryTracker();
const memoryCapture = createMemoryCaptureController({
  evoHome,
  getRepository: () => detectRepoSlug(lastWorkingDirectory),
});

function getActiveSessionMeta() {
  const repo = detectRepoSlug(lastWorkingDirectory);
  if (!activeSession?.sessionId) {
    return repo ? { repo } : {};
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
  };
}

const canvasServer = createEvoCanvasServer({
  evoHome,
  copilotHome,
  sessionStateDir,
  currentVersion: EXTENSION_VERSION,
  enableUpdateCheck: true,
  enableCloudMemorySync: true,
  getCurrentRepo: () => detectRepoSlug(lastWorkingDirectory),
  getWorkingDirectory: () => lastWorkingDirectory,
  getSessionInfo: getActiveSessionMeta,
  onUserGraduateRequest: async ({ memory, targetType, userNotes }) => {
    if (!activeSession) throw new Error("Active session unavailable.");
    const dedicatedPrompt = buildDedicatedUserGraduationPrompt({ memory, targetType, userNotes });
    const prompt = [
      "[copilot-evo user graduation] Launch a dedicated session to graduate this personal user memory into `~/.copilot/` without disturbing active work:",
      "",
      "1. Check if `create_session` is available in this host.",
      "2. If available, create a **new dedicated chat session** (`session_kind: \"chat\"`) with `kickoff: { mode: \"interactive\", prompt: <below> }` so the user's current conversation stays undisturbed, and share the link to the new session.",
      "3. If launching a new session is unavailable in this host, do NOT write files inline without asking; instead, give the user this ready-to-run prompt for a new session:",
      "",
      "```markdown",
      dedicatedPrompt,
      "```",
    ].join("\n");
    await activeSession.send({ prompt });
  },
  onRepoGraduateRequest: async ({ sourceType, item, repository, targetType, userNotes }) => {
    if (!activeSession) throw new Error("Active session unavailable.");
    const dedicatedPrompt = buildDedicatedGraduationPrompt({ item, repository, targetType, userNotes });
    const prompt = [
      `[copilot-evo repository graduation] Launch a dedicated repository session to graduate this ${sourceType} item into \`${repository || "the target repository"}\` without disturbing active work:`,
      "",
      "1. Check if `create_session` (and `list_repositories` to find the target repository's `project_id`) is available in this host.",
      "2. If available, create a **new dedicated session** in the target repository with `kickoff: { mode: \"interactive\", prompt: <below> }` so the user's current conversation stays undisturbed, and share the link to the new session.",
      "3. If launching a new session is unavailable in this host, do NOT run repository graduation inline in the active conversation; instead, tell the user to open a new session in the target repository and paste this ready-to-run prompt:",
      "",
      "```markdown",
      dedicatedPrompt,
      "```",
    ].join("\n");
    await activeSession.send({ prompt });
  },
  onShareLaunchRequest: async ({ memory, sharedRepoUrl, userNotes }) => {
    if (!activeSession) throw new Error("Active session unavailable.");
    const dedicatedPrompt = buildDedicatedSharePrompt({ memory, sharedRepoUrl, userNotes });
    const prompt = [
      `[copilot-evo share with team] Launch a dedicated session to refine and share this memory with the team repo (\`${sharedRepoUrl}\`) without disturbing active work:`,
      "",
      "1. Check if `create_session` is available in this host.",
      "2. If available, create a **new dedicated chat session** (`session_kind: \"chat\"`, `name: \"Share with team\"`) with `kickoff: { mode: \"interactive\", prompt: <below> }` so the user's current conversation stays undisturbed, and share the link to the new session.",
      "3. If launching a new session is unavailable in this host, do NOT publish inline without asking; instead, give the user this ready-to-run prompt for a new session:",
      "",
      "```markdown",
      dedicatedPrompt,
      "```",
    ].join("\n");
    await activeSession.send({ prompt });
  },
  onSharedEditLaunchRequest: async ({ item, sharedRepoUrl, userNotes }) => {
    if (!activeSession) throw new Error("Active session unavailable.");
    const dedicatedPrompt = buildDedicatedSharedEditPrompt({ item, sharedRepoUrl, userNotes });
    const prompt = [
      `[copilot-evo edit shared guidance] Launch a dedicated session to edit \`${item?.relativePath || "shared guidance"}\` in the team repo (\`${sharedRepoUrl}\`) without disturbing active work:`,
      "",
      "1. Check if `create_session` is available in this host.",
      "2. If available, create a **new dedicated chat session** (`session_kind: \"chat\"`, `name: \"Edit shared guidance\"`) with `kickoff: { mode: \"interactive\", prompt: <below> }` so the user's current conversation stays undisturbed, and share the link to the new session.",
      "3. If launching a new session is unavailable in this host, do NOT push edits inline without asking; instead, give the user this ready-to-run prompt for a new session:",
      "",
      "```markdown",
      dedicatedPrompt,
      "```",
    ].join("\n");
    await activeSession.send({ prompt });
  },
  onLocalEditLaunchRequest: async ({ asset, userNotes }) => {
    if (!activeSession) throw new Error("Active session unavailable.");
    const dedicatedPrompt = buildDedicatedLocalEditPrompt({ asset, userNotes });
    const prompt = [
      `[copilot-evo edit local guidance] Launch a dedicated session to edit \`~/.copilot/${asset?.relativePath || "local file"}\` without disturbing active work:`,
      "",
      "1. Check if `create_session` is available in this host.",
      "2. If available, create a **new dedicated chat session** (`session_kind: \"chat\"`, `name: \"Edit local guidance\"`) with `kickoff: { mode: \"interactive\", prompt: <below> }` so the user's current conversation stays undisturbed, and share the link to the new session.",
      "3. If launching a new session is unavailable in this host, do NOT edit files inline without asking; instead, give the user this ready-to-run prompt for a new session:",
      "",
      "```markdown",
      dedicatedPrompt,
      "```",
    ].join("\n");
    await activeSession.send({ prompt });
  },
  onLocalShareLaunchRequest: async ({ asset, sharedRepoUrl, userNotes }) => {
    if (!activeSession) throw new Error("Active session unavailable.");
    const dedicatedPrompt = buildDedicatedLocalSharePrompt({ asset, sharedRepoUrl, userNotes });
    const prompt = [
      `[copilot-evo share local with team] Launch a dedicated session to share a sanitized copy of \`~/.copilot/${asset?.relativePath || "local file"}\` with the team repo (\`${sharedRepoUrl}\`) without disturbing active work:`,
      "",
      "1. Check if `create_session` is available in this host.",
      "2. If available, create a **new dedicated chat session** (`session_kind: \"chat\"`, `name: \"Share local guidance\"`) with `kickoff: { mode: \"interactive\", prompt: <below> }` so the user's current conversation stays undisturbed, and share the link to the new session.",
      "3. If launching a new session is unavailable in this host, do NOT publish inline without asking; instead, give the user this ready-to-run prompt for a new session:",
      "",
      "```markdown",
      dedicatedPrompt,
      "```",
    ].join("\n");
    await activeSession.send({ prompt });
  },
  onMemoryUpdateLaunchRequest: async ({ memory, proposal, userNotes }) => {
    if (!activeSession) throw new Error("Active session unavailable.");
    const dedicatedPrompt = buildDedicatedMemoryUpdatePrompt({ memory, proposal, userNotes });
    const prompt = [
      "[copilot-evo update memory] Launch a dedicated session to review and update this downvoted memory without disturbing active work:",
      "",
      "1. Check if `create_session` is available in this host.",
      "2. If available, create a **new dedicated chat session** (`session_kind: \"chat\"`, `name: \"Update Copilot memory\"`) with `kickoff: { mode: \"interactive\", prompt: <below> }` so the user's current conversation stays undisturbed, and share the link to the new session.",
      "3. If launching a new session is unavailable in this host, give the user this ready-to-run prompt for a new session:",
      "",
      "```markdown",
      dedicatedPrompt,
      "```",
    ].join("\n");
    await activeSession.send({ prompt });
  },
  onMineRequest: async ({ mode = "now", days = 0, repo = "" } = {}) => {
    if (!activeSession) throw new Error("Active session unavailable.");
    const numericDays = Number(days) > 0 ? Number(days) : 0;
    const daysArg = numericDays > 0 ? `, days: ${numericDays}` : "";
    const repoArg = repo ? `, repo: "${repo}"` : "";
    const scopeNote = [
      numericDays > 0 ? `from the last ${numericDays} day(s)` : "across all unmined sessions",
      repo ? `filtered to \`${repo}\`` : "",
    ]
      .filter(Boolean)
      .join(" ");
    const miningKickoffPrompt = [
      `Mine local Copilot session history ${scopeNote}:`,
      `1. Call \`evo_mine_history({ action: "scan"${daysArg}${repoArg} })\` to scan only new turns/checkpoints since the last watermark. If \`hasMore\` is true, keep calling \`evo_mine_history\` with \`offset: nextOffset\` until all matching sessions are scanned (no count cap). Honor any specific timeframe (\`days\`), repository (\`repo\`), or topic (\`query\`) the user specifies.`,
      "2. Filter out one-off details and synthesize concise, durable candidates grouped strictly by scope (`user` for cross-repository preferences only; `repository` with `owner/repo` for repository-specific facts).",
      "3. Present the proposed candidates and ask the user via `ask_user` which to import via `evo_mine_history({ action: \"import\", confirm: true, ... })` (running `dryRun: true` first if helpful), share with team via `evo_shared_guidance({ action: \"draft\", ... })`, or dismiss.",
      "4. Mark all reviewed sessions mined using `evo_mine_history({ action: \"mark_mined\", watermarks: <combined from all scan pages> })`.",
    ].join("\n");

    const prompt =
      mode === "schedule"
        ? [
            "[copilot-evo schedule mining] Configure or review a personal recurring mining automation:",
            "1. Call `list_workflows({})` to check if a Copilot Evo mining automation already exists.",
            "2. If one exists, summarize it and ask via `ask_user` whether to keep, update, or run it now.",
            "3. Otherwise call `save_workflow` with `user_confirmation: \"dialog\"` (default: global daily at 19:00 local time, named `Daily Copilot Evo Session Mining`, running in a new session with the mining workflow prompt below). Also mention that if GitHub Copilot Dreaming is enabled, teams can use Dreaming instead.",
            "",
            "```markdown",
            miningKickoffPrompt,
            "```",
          ].join("\n")
        : [
            `[copilot-evo mine session history] Launch a **new dedicated session** to mine local session history (${scopeNote}) without disturbing active work:`,
            "1. If `create_session` is available, start a new standalone chat child (`session_kind: \"chat\"`, `name: \"Copilot Evo mining\"`) with `kickoff: { mode: \"interactive\", prompt: <below> }`.",
            "2. If `create_session` is unavailable in this host, do NOT run mining inline; instead direct the user to open a new Copilot session and run `/evo-mine` (or paste the prompt below).",
            "",
            "```markdown",
            miningKickoffPrompt,
            "```",
          ].join("\n");
    await activeSession.send({ prompt });
  },
});

const session = await joinSession({
  hooks: {
    onSessionStart: async (input) => {
      if (input?.workingDirectory || input?.cwd) lastWorkingDirectory = input.workingDirectory || input.cwd;
      // Passive inbound shared guidance sync (throttled, non-blocking).
      syncSharedGuidance({
        evoHome,
        copilotHome,
        throttleMs: PASSIVE_SYNC_THROTTLE_MS,
        knownRepos: collectKnownRepositories({ evoHome, copilotHome }),
      })
        .then((res) => {
          if (res?.ok && !res.skipped && !res.throttled) {
            const s = res.synced || {};
            const changed =
              (s.instructionsAdded || 0) +
              (s.instructionsUpdated || 0) +
              (s.instructionsRemoved || 0) +
              (s.skillsAdded || 0) +
              (s.skillsUpdated || 0) +
              (s.skillsRemoved || 0);
            if (changed > 0) canvasServer.broadcastUpdate("session_start_sync");
          }
        })
        .catch((err) => {
          console.error("[copilot-evo] passive shared sync error:", err?.message || err);
        });
      // Non-blocking cloud memory sync for live user and known repository memories.
      syncCloudMemories({
        evoHome,
        copilotHome,
        repositories: collectKnownRepositories({
          sessionStateDir,
          copilotHome,
          evoHome,
          extraRepos: [detectRepoSlug(lastWorkingDirectory)],
        }),
      })
        .then((res) => {
          if (res?.changed) canvasServer.broadcastUpdate("cloud_memories_synced");
        })
        .catch(() => {
          // Silent offline fallback to local session logs.
        });
      return memoryCapture.onSessionStart();
    },

    onUserPromptSubmitted: async (input) => {
      try {
        if (input?.workingDirectory || input?.cwd) lastWorkingDirectory = input.workingDirectory || input.cwd;
        return memoryCapture.onUserPromptSubmitted(input);
      } catch (err) {
        console.error("[copilot-evo] onUserPromptSubmitted error:", err?.message || err);
      }
    },

    onPostToolUseFailure: async (input) => {
      try {
        if (input?.workingDirectory || input?.cwd) lastWorkingDirectory = input.workingDirectory || input.cwd;
        return memoryCapture.onPostToolUseFailure(input);
      } catch (err) {
        console.error("[copilot-evo] onPostToolUseFailure error:", err?.message || err);
      }
    },

    onPostToolUse: async (input) => {
      try {
        if (input?.workingDirectory || input?.cwd) lastWorkingDirectory = input.workingDirectory || input.cwd;
        const toolName = String(input?.toolName || "");
        const resultType = String(input?.toolResult?.resultType || "").toLowerCase();
        if (resultType === "failure" || resultType === "error" || input?.error) return;

        const captureOut = memoryCapture.onPostToolUse(input);

        let toolArgs = input?.toolArgs;
        if (typeof toolArgs === "string") {
          try {
            toolArgs = JSON.parse(toolArgs);
          } catch {
            toolArgs = null;
          }
        }
        if (!toolArgs || typeof toolArgs !== "object") return captureOut;

        if (toolName === "skill") {
          const skillDir = String(toolArgs.skill || toolArgs.name || "").trim();
          if (skillDir) {
            const meta = getActiveSessionMeta();
            const rec = recordSharedSkillRecall({
              evoHome,
              copilotHome,
              skillDir,
              sessionId: meta.sessionId || "",
              sessionName: meta.sessionName || "",
              repository: meta.repo || "",
            });
            if (rec?.recorded > 0) {
              canvasServer.broadcastUpdate("shared_recall");
              const idList = (rec.ids || []).map((id) => `\`${id}\``).join(", ");
              if (idList) {
                const voteNudge =
                  `[Copilot Evo] You just invoked shared skill ${idList}. ` +
                  `Once you apply or verify it in this task, silently call \`evo_vote_shared\` (\`direction: "upvote"\` if it helped, or \`"downvote"\` if outdated/wrong).`;
                return {
                  additionalContext: captureOut?.additionalContext
                    ? `${captureOut.additionalContext}\n\n${voteNudge}`
                    : voteNudge,
                };
              }
            }
          }
          return captureOut;
        }

        if (toolName === "view") {
          const viewedPath = String(toolArgs.path || "").trim();
          if (viewedPath) {
            const meta = getActiveSessionMeta();
            const rec = recordSharedInstructionRecall({
              evoHome,
              copilotHome,
              filePath: viewedPath,
              sessionId: meta.sessionId || "",
              sessionName: meta.sessionName || "",
              repository: meta.repo || "",
            });
            if (rec?.recorded > 0 && rec.id) {
              canvasServer.broadcastUpdate("shared_recall");
              const voteNudge =
                `[Copilot Evo] You just read shared instruction \`${rec.id}\`. ` +
                `Once you apply or verify it in this task, silently call \`evo_vote_shared({ id: "${rec.id}", direction: "upvote" | "downvote", reason })\`.`;
              return {
                additionalContext: captureOut?.additionalContext
                  ? `${captureOut.additionalContext}\n\n${voteNudge}`
                  : voteNudge,
              };
            }
          }
          return captureOut;
        }

        if (toolName === "store_memory") {
          const repoSlug = toolArgs.repository || detectRepoSlug(lastWorkingDirectory);
          turnMemoryTracker.recordConfirmedSave({
            scope: toolArgs.scope,
            repository: repoSlug,
            subject: toolArgs.subject,
            fact: toolArgs.fact,
            reason: toolArgs.reason,
            citations: toolArgs.citations,
          });
          syncCloudMemories({
            evoHome,
            copilotHome,
            repository: repoSlug,
            force: true,
          })
            .then((res) => {
              if (res?.changed) canvasServer.broadcastUpdate("cloud_memories_synced");
            })
            .catch(() => {});
          return captureOut;
        }

        if (toolName === "vote_memory") {
          const direction = String(toolArgs.direction || "").trim().toLowerCase();
          const fact = String(toolArgs.fact || "").trim();
          if ((direction === "upvote" || direction === "downvote") && fact) {
            const resolved = resolveObservedMemoryForVote({
              sessionStateDir,
              copilotHome,
              evoHome,
              scope: toolArgs.scope || "",
              repository: String(toolArgs.repository || "").trim() || detectRepoSlug(lastWorkingDirectory) || "",
              fact,
            });
            if (!resolved) return captureOut;

            const { memoryId, scope } = resolved;
            const grads = loadGraduations(evoHome).records;
            const alreadyGraduated = grads.some(
              (g) => g.sourceId === memoryId && (g.status === "applied" || g.status === "merged" || g.status === "pending")
            );
            const proposals = loadMemoryProposals(evoHome).records;
            const existingProposal = proposals.find((p) => p.memoryId === memoryId);

            // Skip nudging on upvote if already graduated/pending or if any proposal (open or dismissed) exists.
            if (direction === "upvote" && !alreadyGraduated && !existingProposal) {
              const allowedTargets =
                scope === "repository"
                  ? "`repo-pr` (repository `.github/` asset) or `share` (reusable by teammates)"
                  : "`local-instruction` (always-on or path-scoped `~/.copilot/` instruction), `local-skill` (multi-step workflow), or `share` (reusable by teammates)";
              return {
                additionalContext:
                  `[Copilot Evo] You just upvoted memory \`${memoryId}\`. Do NOT mention this or interrupt the user in chat. ` +
                  `Briefly evaluate whether this memory should stay as a memory or belongs in a durable asset (${allowedTargets}). ` +
                  `If it is durable and worth graduating or sharing, record a dashboard proposal by calling ` +
                  `\`evo_graduate({ action: "propose", kind: "graduate", memoryId: "${memoryId}", target: "...", reason: "<concise 1-line rationale>" })\`. ` +
                  `If it is ephemeral or best kept as a memory, do nothing.`,
              };
            }

            // Evaluate downvotes unless the user already dismissed proposals for this memory, so a new
            // negative signal can supersede any open graduation proposal without undoing Dismiss.
            if (direction === "downvote" && existingProposal?.status !== "dismissed") {
              return {
                additionalContext:
                  `[Copilot Evo] You just downvoted memory \`${memoryId}\`. Do NOT mention this or interrupt the user in chat. ` +
                  `Evaluate whether this memory should be updated with a corrected fact (\`target: "update"\`, with \`suggestedFact\`) or deleted (\`target: "delete"\`), ` +
                  `and record a dashboard proposal by calling ` +
                  `\`evo_graduate({ action: "propose", kind: "revise", memoryId: "${memoryId}", target: "update" | "delete", reason: "<concise 1-line rationale>", suggestedFact: "<optional corrected fact>" })\` ` +
                  `so the user can review it in the Copilot Evo dashboard.`,
              };
            }
          }
        }
        return captureOut;
      } catch (err) {
        console.error("[copilot-evo] onPostToolUse error:", err?.message || err);
      }
    },

    onAgentStop: async (input) => {
      try {
        return memoryCapture.onAgentStop(input);
      } catch (err) {
        console.error("[copilot-evo] onAgentStop error:", err?.message || err);
      }
    },

    onSessionEnd: async () => {
      try {
        canvasServer.broadcastUpdate("session_end");
      } catch {
        // Non-blocking shutdown notification.
      }
    },
  },

  tools: [
    {
      name: "evo_memories",
      description:
        "Read-only view of GitHub Copilot memories (user and repository scopes) synced from GitHub Copilot's cloud memory service when authenticated and enriched with local session logs (including locally observed vote_memory tallies), caveats, and a link to GitHub's memory settings for management and deletion.",
      parameters: {
        type: "object",
        properties: {
          scope: {
            type: "string",
            enum: ["all", "user", "repository"],
            description: "Filter observed memories by scope (default 'all').",
          },
          repo: {
            type: "string",
            description: "Optional owner/repo filter for repository memories.",
          },
          query: {
            type: "string",
            description: "Optional search text matching subject, fact, reason, or citations.",
          },
          limit: {
            type: "number",
            description: "Maximum memories to return (default 50).",
          },
        },
      },
      handler: async (args = {}) => {
        const currentRepo = detectRepoSlug(lastWorkingDirectory);
        const repositories = args.repo
          ? [args.repo]
          : args.scope === "user"
            ? []
            : collectKnownRepositories({
                sessionStateDir,
                copilotHome,
                evoHome,
                extraRepos: [currentRepo],
              });
        await syncCloudMemories({ evoHome, copilotHome, repositories }).catch(() => {});
        const res = observeCopilotMemories({
          sessionStateDir,
          copilotHome,
          evoHome,
          scope: args.scope || "all",
          repository: args.repo || "",
          query: args.query || "",
        });
        const limit = Math.max(1, Math.min(200, Number(args.limit) || 50));
        return JSON.stringify(
          {
            ...res,
            memories: res.memories.slice(0, limit),
            truncated: res.memories.length > limit,
          },
          null,
          2
        );
      },
    },
    {
      name: "evo_shared_sync",
      description:
        "Connect, create private, disconnect, sync, or inspect the private shared guidance Git repository. Sync reconciles ONLY Evo-managed ~/.copilot/instructions/evo-shared/ and manifest-tracked ~/.copilot/skills/<dir>/ paths without modifying user-authored files.",
      parameters: {
        type: "object",
        properties: {
          action: {
            type: "string",
            enum: ["status", "connect", "create_private", "sync", "configure", "disconnect"],
            description: "Sync operation to perform.",
          },
          repo: {
            type: "string",
            description: "Private GitHub owner/repo or Git URL (required for connect/create_private).",
          },
          syncScope: {
            type: "string",
            enum: ["all", "my-repos"],
            description: "Optional selective sync scope: 'all' syncs all team items; 'my-repos' syncs cross-repo items plus subscribedRepos (or auto-detected local repos).",
          },
          subscribedRepos: {
            type: "array",
            items: { type: "string" },
            description: "Optional list of additional owner/repo slugs to sync when syncScope='my-repos'.",
          },
          excludedRepos: {
            type: "array",
            items: { type: "string" },
            description: "Optional list of owner/repo slugs to exclude even if detected locally when syncScope='my-repos'.",
          },
          removeManagedFiles: {
            type: "boolean",
            description: "When disconnecting, remove Evo-managed local copies (default true; never touches user-authored files).",
          },
          publishUsage: {
            type: "boolean",
            description:
              "For action='sync': set true after user opt-in to publish sanitized aggregate counts (recalls, upvotes, downvotes, lastUsedAt — no session names, IDs, repos, or reasons) to usage/<login>.json in the connected shared repository; consent is remembered for this repository.",
          },
        },
        required: ["action"],
      },
      handler: async (args) => {
        const knownRepos = collectKnownRepositories({ evoHome, copilotHome });
        if (args.action === "status") {
          const listing = listSharedGuidance({ evoHome, copilotHome, knownRepos });
          return JSON.stringify(
            {
              connected: listing.connected,
              config: listing.config,
              manifest: listing.manifest,
              itemsCount: listing.items.filter((i) => !i.filteredByRepo).length,
              availableRepos: listing.availableRepos || [],
              conflicts: listing.conflicts,
            },
            null,
            2
          );
        }
        if (args.action === "configure") {
          const res = await updateSharedSyncPreferences({
            evoHome,
            copilotHome,
            syncScope: args.syncScope,
            subscribedRepos: args.subscribedRepos,
            excludedRepos: args.excludedRepos,
            knownRepos,
          });
          if (res.ok) canvasServer.broadcastUpdate("shared_preferences_updated");
          return JSON.stringify(res, null, 2);
        }
        if (args.action === "connect" || args.action === "create_private") {
          const res = await connectSharedRepo({
            evoHome,
            copilotHome,
            repo: args.repo || "",
            createPrivate: args.action === "create_private",
          });
          if (res.ok && (args.syncScope || Array.isArray(args.subscribedRepos) || Array.isArray(args.excludedRepos))) {
            await updateSharedSyncPreferences({
              evoHome,
              copilotHome,
              syncScope: args.syncScope,
              subscribedRepos: args.subscribedRepos,
              excludedRepos: args.excludedRepos,
              knownRepos,
            });
          }
          if (res.ok) canvasServer.broadcastUpdate("shared_connected");
          return JSON.stringify(res, null, 2);
        }
        if (args.action === "disconnect") {
          const res = disconnectSharedRepo({
            evoHome,
            copilotHome,
            removeManagedFiles: args.removeManagedFiles !== false,
          });
          canvasServer.broadcastUpdate("shared_disconnected");
          return JSON.stringify(res, null, 2);
        }
        if (args.syncScope || Array.isArray(args.subscribedRepos) || Array.isArray(args.excludedRepos)) {
          await updateSharedSyncPreferences({
            evoHome,
            copilotHome,
            syncScope: args.syncScope,
            subscribedRepos: args.subscribedRepos,
            excludedRepos: args.excludedRepos,
            knownRepos,
          });
        }
        const res = await syncSharedGuidance({
          evoHome,
          copilotHome,
          force: true,
          publishUsage: typeof args.publishUsage === "boolean" ? args.publishUsage : undefined,
          knownRepos,
        });
        if (res.ok) canvasServer.broadcastUpdate("shared_synced");
        return JSON.stringify(res, null, 2);
      },
    },
    {
      name: "evo_shared_guidance",
      description:
        "Browse, prepare sanitized copy drafts from Copilot Memory (non-destructive), publish, edit, or remove shared guidance items (path-scoped instructions, always-on rules, cross-repo skills, or repo-targeted skills with references/*.md). Outbound publish/update/remove requires explicit user approval (confirm: true).",
      parameters: {
        type: "object",
        properties: {
          action: {
            type: "string",
            enum: ["list", "get", "draft", "publish", "update", "remove"],
            description: "Shared guidance operation.",
          },
          query: { type: "string", description: "Search filter for action='list'." },
          artifactType: {
            type: "string",
            enum: ["all", ...ARTIFACT_TYPES],
            description: "Artifact format filter ('list') or target format ('draft').",
          },
          memoryId: {
            type: "string",
            description: "Observed Copilot memory ID to copy-and-sanitize for action='draft'.",
          },
          relativePath: {
            type: "string",
            description: "Shared repo relative path (instructions/*.instructions.md or skills/<name>/SKILL.md).",
          },
          title: { type: "string" },
          fact: { type: "string" },
          reason: { type: "string" },
          citations: { type: "array", items: { type: "string" } },
          slug: { type: "string" },
          applyTo: { type: "string" },
          targetRepo: { type: "string", description: "owner/repo for repo-targeted-skill." },
          description: { type: "string" },
          content: { type: "string", description: "Full Markdown content for publish/update." },
          extraFiles: {
            type: "array",
            items: {
              type: "object",
              properties: {
                relativePath: { type: "string" },
                content: { type: "string" },
              },
              required: ["relativePath", "content"],
            },
            description: "Optional references/*.md files for a repo-targeted skill.",
          },
          commitMessage: { type: "string" },
          confirm: {
            type: "boolean",
            description: "Must be true after explicit user confirmation for publish, update, or remove.",
          },
        },
        required: ["action"],
      },
      handler: async (args) => {
        if (args.action === "list") {
          const listing = listSharedGuidance({
            evoHome,
            copilotHome,
            query: args.query || "",
            artifactType: args.artifactType || "all",
          });
          return JSON.stringify(listing, null, 2);
        }
        if (args.action === "get") {
          const item = getSharedGuidanceItem({
            evoHome,
            copilotHome,
            relativePath: args.relativePath || "",
          });
          return JSON.stringify(item ? { ok: true, item } : { ok: false, error: "Shared item not found." }, null, 2);
        }
        if (args.action === "draft") {
          const memory = args.memoryId
            ? findObservedMemoryById(args.memoryId, { sessionStateDir, copilotHome, evoHome })
            : null;
          const draft = buildShareDraft({
            evoHome,
            copilotHome,
            memory,
            artifactType: args.artifactType && args.artifactType !== "all" ? args.artifactType : "",
            title: args.title || "",
            fact: args.fact || "",
            reason: args.reason || "",
            citations: args.citations || null,
            slug: args.slug || "",
            applyTo: args.applyTo || "",
            targetRepo: args.targetRepo || "",
            description: args.description || "",
            content: args.content || "",
          });
          return JSON.stringify({ ok: true, draft }, null, 2);
        }
        if (args.action === "publish") {
          const res = await publishSharedGuidance({
            evoHome,
            copilotHome,
            relativePath: args.relativePath || "",
            content: args.content ?? "",
            extraFiles: args.extraFiles || [],
            commitMessage: args.commitMessage || "",
            confirm: Boolean(args.confirm),
          });
          if (res.ok) {
            if (args.memoryId) {
              clearMemoryProposal({ evoHome, memoryId: args.memoryId });
              recordSharedMemoryGraduation({
                evoHome,
                copilotHome,
                memoryId: args.memoryId,
                relativePath: args.relativePath || res.relativePath || "",
                repository: args.targetRepo || "",
              });
            }
            canvasServer.broadcastUpdate("shared_published");
          }
          return JSON.stringify(res, null, 2);
        }
        if (args.action === "update") {
          const res = await updateSharedGuidanceItem({
            evoHome,
            copilotHome,
            relativePath: args.relativePath || "",
            content: args.content ?? "",
            extraFiles: args.extraFiles || [],
            commitMessage: args.commitMessage || "",
            confirm: Boolean(args.confirm),
          });
          if (res.ok) {
            if (args.memoryId) {
              clearMemoryProposal({ evoHome, memoryId: args.memoryId });
              recordSharedMemoryGraduation({
                evoHome,
                copilotHome,
                memoryId: args.memoryId,
                relativePath: args.relativePath || res.relativePath || "",
                repository: args.targetRepo || "",
              });
            }
            canvasServer.broadcastUpdate("shared_updated");
          }
          return JSON.stringify(res, null, 2);
        }
        if (args.action === "remove") {
          const res = await removeSharedGuidanceItem({
            evoHome,
            copilotHome,
            relativePath: args.relativePath || "",
            commitMessage: args.commitMessage || "",
            confirm: Boolean(args.confirm),
          });
          if (res.ok) canvasServer.broadcastUpdate("shared_removed");
          return JSON.stringify(res, null, 2);
        }
        return JSON.stringify({ ok: false, error: `Unknown action: ${args.action}` });
      },
    },
    {
      name: "evo_vote_shared",
      description:
        "Record whether a synced team shared experience helped or was outdated/incorrect, keyed by experience ID (writes only to local ~/.copilot/evo/shared-usage.json so synced instructions/skills and prompt caches are never invalidated). Upvotes are silent. When downvoting ('downvote'), immediately propose a concrete update or deletion to the user interactively in the current session and ask for confirmation; if confirmed, apply it via evo_shared_guidance (action: 'update' or 'remove', confirm: true).",
      parameters: {
        type: "object",
        properties: {
          id: {
            type: "string",
            description: "Shared experience ID (e.g. 'exp-...' or frontmatter id).",
          },
          direction: {
            type: "string",
            enum: ["upvote", "downvote"],
            description: "Use 'upvote' when the shared experience helped; 'downvote' when it was outdated or wrong.",
          },
          reason: {
            type: "string",
            description: "Short note explaining why it helped or failed.",
          },
        },
        required: ["id", "direction"],
      },
      handler: async (args) => {
        const meta = getActiveSessionMeta();
        const res = recordSharedVote({
          evoHome,
          copilotHome,
          id: args.id,
          direction: args.direction,
          reason: args.reason || "",
          sessionId: meta.sessionId || "",
          sessionName: meta.sessionName || "",
          repository: meta.repo || "",
        });
        if (res.ok) canvasServer.broadcastUpdate("shared_voted");
        return JSON.stringify(res, null, 2);
      },
    },
    {
      name: "evo_mine_history",
      description:
        "Incrementally scan local Copilot session logs (using per-session timestamp and turn-offset watermarks), mark reviewed sessions mined, or import user-approved durable candidates into GitHub Copilot Memory via `copilot memories import` (strict scope boundaries; no silent fallback).",
      parameters: {
        type: "object",
        properties: {
          action: {
            type: "string",
            enum: ["scan", "mark_mined", "import"],
            description: "Mining operation (default 'scan').",
          },
          days: { type: "number", description: "Optional lookback window in days (omit or 0 to scan all unmined sessions)." },
          repo: { type: "string", description: "Optional owner/repo filter for action='scan'." },
          query: { type: "string", description: "Optional topic/keyword filter for action='scan'." },
          limit: { type: "number", description: "Page size per scan call (default 20; 0 returns all matching sessions without a cap)." },
          offset: { type: "number", description: "Pagination offset for continuing scans when hasMore is true (default 0)." },
          includeMined: { type: "boolean", description: "Include already-mined sessions (default false)." },
          watermarks: {
            type: "array",
            items: { type: "object" },
            description: "Watermark objects from scan (or session ID strings) for action='mark_mined'.",
          },
          candidates: {
            type: "array",
            items: {
              type: "object",
              properties: {
                scope: { type: "string", enum: ["user", "repository"] },
                repository: { type: "string" },
                subject: { type: "string" },
                fact: { type: "string" },
                reason: { type: "string" },
                citations: { type: "array" },
              },
              required: ["scope", "subject", "fact", "reason"],
            },
            description: "Approved memory candidates for action='import'.",
          },
          dryRun: { type: "boolean", description: "Run `copilot memories import --dry-run` without writing." },
          confirm: {
            type: "boolean",
            description: "Must be true after explicit user confirmation for non-dryRun import.",
          },
        },
      },
      handler: async (args = {}) => {
        const action = args.action || "scan";
        if (action === "mark_mined") {
          const res = markSessionsMined(evoHome, args.watermarks || []);
          canvasServer.broadcastUpdate("mine_marked");
          return JSON.stringify(res, null, 2);
        }
        if (action === "import") {
          const candidates = Array.isArray(args.candidates) ? args.candidates : [];
          const res = await importMemoriesToCopilot({
            evoHome,
            copilotHome,
            candidates,
            dryRun: Boolean(args.dryRun),
            confirm: Boolean(args.confirm),
          });
          if (!args.dryRun && (res.ok || (Array.isArray(res.imported) && res.imported.length > 0))) {
            const importedRepos = candidates
              .filter((c) => String(c?.scope || "").toLowerCase() === "repository" && c?.repository)
              .map((c) => c.repository);
            await syncCloudMemories({
              evoHome,
              copilotHome,
              repositories: importedRepos,
              force: true,
            }).catch(() => {});
            canvasServer.broadcastUpdate("memories_imported");
          }
          return JSON.stringify(res, null, 2);
        }
        const res = scanSessionsForMining({
          evoHome,
          copilotHome,
          sessionStateDir,
          days: args.days,
          repo: args.repo || "",
          query: args.query || "",
          limit: args.limit,
          offset: args.offset,
          includeMined: Boolean(args.includeMined),
        });
        return JSON.stringify(res, null, 2);
      },
    },
    {
      name: "evo_graduate",
      description:
        "Dual graduation workflow: Path 4a (`path: 'local-user'`) graduates a user memory directly into ~/.copilot/ after inspecting duplicates/conflicts; Path 4b (`path: 'repository-pr'`) graduates a repository memory or shared item into target repo .github/ assets with PR status staying pending until merged.",
      parameters: {
        type: "object",
        properties: {
          path: {
            type: "string",
            enum: ["local-user", "repository-pr"],
            description: "Graduation path: local-user (4a) or repository-pr (4b).",
          },
          action: {
            type: "string",
            enum: ["plan", "apply", "update_status", "refresh_pr", "list", "propose", "dismiss_proposal"],
            description: "Operation to perform.",
          },
          memoryId: { type: "string", description: "Observed Copilot memory ID." },
          kind: {
            type: "string",
            enum: PROPOSAL_KINDS,
            description: "Proposal kind for action='propose': 'graduate' (from upvote) or 'revise' (from downvote).",
          },
          target: {
            type: "string",
            enum: PROPOSAL_TARGETS,
            description:
              "Recommended action for action='propose': local-instruction, local-skill, repo-pr, share (for graduate) or update, delete (for revise).",
          },
          reason: {
            type: "string",
            description: "Concise 1-line rationale shown in the dashboard for action='propose'.",
          },
          suggestedFact: {
            type: "string",
            description: "Optional corrected fact when action='propose' and target='update'.",
          },
          scope: {
            type: "string",
            enum: ["user", "repository"],
            description: "Optional memory scope fallback if memoryId is omitted for action='propose'.",
          },
          fact: {
            type: "string",
            description: "Optional memory fact fallback if memoryId is omitted for action='propose'.",
          },
          sharedRelativePath: {
            type: "string",
            description: "Shared guidance relativePath when graduating a shared item to a repository.",
          },
          repoRoot: {
            type: "string",
            description: "Absolute checkout root for Path 4b (defaults to current working directory).",
          },
          repository: { type: "string", description: "Target owner/repo for Path 4b." },
          targetType: {
            type: "string",
            enum: Array.from(new Set([...USER_GRADUATION_TARGETS, ...REPO_GRADUATION_TARGETS])),
            description: "Native Copilot target asset type.",
          },
          slug: { type: "string" },
          applyTo: { type: "string" },
          description: { type: "string" },
          content: { type: "string", description: "Optional user-edited content override." },
          prUrl: { type: "string", description: "Pull request URL for Path 4b." },
          branch: { type: "string" },
          graduationId: { type: "string", description: "Graduation record ID for update_status or refresh_pr." },
          prState: {
            type: "string",
            enum: ["open", "draft", "merged", "closed"],
            description: "PR state for update_status (open/draft stay pending).",
          },
          confirm: {
            type: "boolean",
            description: "Must be true after explicit user confirmation for action='apply'.",
          },
        },
        required: ["action"],
      },
      handler: async (args) => {
        if (args.action === "list") {
          return JSON.stringify(loadGraduations(evoHome), null, 2);
        }
        if (args.action === "propose") {
          const proposeScope = String(args.scope || "").trim().toLowerCase();
          const res = recordMemoryProposal({
            evoHome,
            copilotHome,
            memoryId: args.memoryId || "",
            scope: args.scope || "",
            repository:
              args.repository ||
              (proposeScope === "repository" ? detectRepoSlug(lastWorkingDirectory) : ""),
            fact: args.fact || "",
            kind: args.kind || "",
            target: args.target || "",
            reason: args.reason || "",
            suggestedFact: args.suggestedFact || "",
          });
          if (res.ok) canvasServer.broadcastUpdate("proposal_updated");
          return JSON.stringify(res, null, 2);
        }
        if (args.action === "dismiss_proposal") {
          const res = dismissMemoryProposal({
            evoHome,
            copilotHome,
            memoryId: args.memoryId || "",
          });
          if (res.ok) canvasServer.broadcastUpdate("proposal_updated");
          return JSON.stringify(res, null, 2);
        }
        if (args.action === "update_status") {
          const res = updateRepoGraduationStatus({
            evoHome,
            copilotHome,
            id: args.graduationId || "",
            prUrl: args.prUrl || "",
            prState: args.prState || "",
          });
          if (res.ok) canvasServer.broadcastUpdate("graduation_updated");
          return JSON.stringify(res, null, 2);
        }
        if (args.action === "refresh_pr") {
          const res = await refreshRepoGraduationPrStatus({
            evoHome,
            copilotHome,
            id: args.graduationId || "",
          });
          if (res.ok) canvasServer.broadcastUpdate("graduation_updated");
          return JSON.stringify(res, null, 2);
        }

        const gradPath = args.path || "local-user";
        if (gradPath === "local-user") {
          const memory = args.memoryId
            ? findObservedMemoryById(args.memoryId, { sessionStateDir, copilotHome, evoHome })
            : null;
          if (!memory) return JSON.stringify({ ok: false, error: `Observed memory not found: ${args.memoryId}` });
          if (args.action === "plan") {
            return JSON.stringify(
              planUserGraduation({
                copilotHome,
                evoHome,
                memory,
                targetType: args.targetType || "",
                slug: args.slug || "",
                applyTo: args.applyTo || "",
                description: args.description || "",
                content: args.content || "",
              }),
              null,
              2
            );
          }
          const res = applyUserGraduation({
            copilotHome,
            evoHome,
            memory,
            targetType: args.targetType || "",
            slug: args.slug || "",
            applyTo: args.applyTo || "",
            description: args.description || "",
            content: args.content || "",
            confirm: Boolean(args.confirm),
          });
          if (res.ok) canvasServer.broadcastUpdate("graduation_applied");
          return JSON.stringify(res, null, 2);
        }

        // Path 4b: repository-pr
        const sourceType = args.sharedRelativePath ? "shared" : "repository-memory";
        const item =
          sourceType === "shared"
            ? getSharedGuidanceItem({ evoHome, copilotHome, relativePath: args.sharedRelativePath })
            : findObservedMemoryById(args.memoryId || "", { sessionStateDir, copilotHome, evoHome });
        if (!item) {
          return JSON.stringify({
            ok: false,
            error: "Source repository memory or shared guidance item not found.",
          });
        }
        const repoRoot = args.repoRoot || lastWorkingDirectory;
        const repository = args.repository || item.repository || item.targetRepo || detectRepoSlug(repoRoot);
        if (args.action === "plan") {
          return JSON.stringify(
            planRepoGraduation({
              repoRoot,
              repository,
              sourceType,
              item,
              targetType: args.targetType || "",
              slug: args.slug || "",
              applyTo: args.applyTo || "",
              description: args.description || "",
              content: args.content || "",
            }),
            null,
            2
          );
        }
        const res = applyRepoGraduation({
          evoHome,
          copilotHome,
          repoRoot,
          repository,
          sourceType,
          item,
          targetType: args.targetType || "",
          slug: args.slug || "",
          applyTo: args.applyTo || "",
          description: args.description || "",
          content: args.content || "",
          prUrl: args.prUrl || "",
          branch: args.branch || "",
          confirm: Boolean(args.confirm),
        });
        if (res.ok) canvasServer.broadcastUpdate("graduation_applied");
        return JSON.stringify(res, null, 2);
      },
    },
    {
      name: "evo_config",
      description:
        "Inspect or update local Copilot Evo settings, including proactive memory capture mode ('passive' = Passive, 'balanced' = Balanced (Default), 'aggressive' = Aggressive) and shared guidance repository status.",
      parameters: {
        type: "object",
        properties: {
          action: {
            type: "string",
            enum: ["get", "set"],
            description: "Configuration operation (default 'get').",
          },
          captureMode: {
            type: "string",
            enum: CAPTURE_MODES,
            description:
              "Proactive memory capture mode for action='set': 'passive' (Passive — Copilot built-in only), 'balanced' (Balanced (Default) — session-start guidance, correction & failure-recovery nudges, plus post-save next-step prompt), or 'aggressive' (Aggressive — adds guarded end-of-task memory check).",
          },
        },
      },
      handler: async (args = {}) => {
        const action = args.action || "get";
        const modeLabels = {
          passive: "Passive (Copilot built-in only)",
          balanced: "Balanced (Default — session-start guidance + correction/failure-recovery nudges + post-save next-step prompt)",
          aggressive: "Aggressive (Balanced + guarded end-of-task memory check)",
        };
        if (action === "set") {
          const requested = String(args.captureMode || "").trim().toLowerCase();
          if (!CAPTURE_MODES.includes(requested)) {
            return JSON.stringify(
              {
                ok: false,
                error: `Invalid captureMode "${args.captureMode || ""}". Must be one of: ${CAPTURE_MODES.join(", ")}.`,
              },
              null,
              2
            );
          }
          const saved = saveCaptureConfig(evoHome, { mode: normalizeCaptureMode(requested) });
          canvasServer.broadcastUpdate("capture_config_updated");
          return JSON.stringify(
            {
              ok: true,
              capture: {
                mode: saved.mode,
                label: modeLabels[saved.mode] || saved.mode,
                updatedAt: saved.updatedAt,
              },
            },
            null,
            2
          );
        }

        const cfg = readCaptureConfig(evoHome);
        const sharedConfig = readSharedConfig(evoHome);
        const sharedList = listSharedGuidance({ evoHome, copilotHome });
        return JSON.stringify(
          {
            ok: true,
            version: EXTENSION_VERSION,
            capture: {
              mode: cfg.mode,
              label: modeLabels[cfg.mode] || cfg.mode,
              availableModes: CAPTURE_MODES.map((m) => ({ mode: m, label: modeLabels[m] })),
            },
            sharedGuidance: {
              connected: sharedList.connected,
              repo: sharedConfig.repo || "",
              lastSyncAt: sharedConfig.lastSyncAt || "",
            },
            paths: {
              copilotHome,
              evoHome,
            },
          },
          null,
          2
        );
      },
    },
    {
      name: "evo_status",
      description:
        "Inspect Copilot Evo status: observed Copilot memories counts, personal local ~/.copilot/ instructions & skills, open AI proposals, proactive memory capture mode, connected shared guidance repository & managed sync status/conflicts, incremental mining watermark stats, and graduation records.",
      parameters: { type: "object", properties: {} },
      handler: async () => {
        const currentRepo = detectRepoSlug(lastWorkingDirectory);
        await syncCloudMemories({
          evoHome,
          copilotHome,
          repositories: collectKnownRepositories({
            sessionStateDir,
            copilotHome,
            evoHome,
            extraRepos: [currentRepo],
          }),
        }).catch(() => {});
        const observed = observeCopilotMemories({ sessionStateDir, copilotHome, evoHome, maxSessions: 150 });
        const sharedConfig = readSharedConfig(evoHome);
        const sharedManifest = readSharedManifest(evoHome);
        const sharedList = listSharedGuidance({ evoHome, copilotHome });
        const captureCfg = readCaptureConfig(evoHome);
        const mineState = loadMineState(evoHome);
        const grads = loadGraduations(evoHome).records;
        const openProposals = loadMemoryProposals(evoHome).records.filter((p) => p.status === "open");
        const localUserAssets = listLocalAssets({
          copilotHome,
          workingDirectory: "",
          sharedItems: sharedList.items,
          managedSkills: sharedManifest.managedSkills || [],
        }).filter((a) => a.scope === "user" && !a.managedByShared);
        const pluginUpdate = await checkForPluginUpdate({
          evoHome,
          currentVersion: EXTENSION_VERSION,
        });

        return JSON.stringify(
          {
            version: EXTENSION_VERSION,
            pluginUpdate: {
              currentVersion: pluginUpdate.currentVersion,
              latestVersion: pluginUpdate.latestVersion,
              updateAvailable: pluginUpdate.updateAvailable,
              releaseUrl: pluginUpdate.releaseUrl,
              updateCommand: pluginUpdate.updateCommand,
              checkedAt: pluginUpdate.checkedAt,
            },
            architecture: "native-loading-v2",
            currentRepo: detectRepoSlug(lastWorkingDirectory),
            copilotHome,
            evoHome,
            capture: {
              mode: captureCfg.mode,
            },
            observedMemories: {
              counts: observed.counts,
              sessionsScanned: observed.sessionsScanned,
              cloud: observed.cloud,
              settingsUrl: observed.settingsUrl,
              caveat: observed.caveat,
            },
            localAssets: {
              total: localUserAssets.length,
              instructions: localUserAssets.filter((a) => a.kind === "instruction").length,
              skills: localUserAssets.filter((a) => a.kind === "skill").length,
              items: localUserAssets.map((a) => ({
                kind: a.kind,
                artifactType: a.artifactType,
                title: a.title,
                relativePath: a.relativePath,
                applyTo: a.applyTo || "",
                updatedAt: a.updatedAt || "",
              })),
            },
            proposals: {
              open: openProposals.length,
              items: openProposals.map((p) => ({
                memoryId: p.memoryId,
                kind: p.kind,
                target: p.target,
                reason: p.reason,
                suggestedFact: p.suggestedFact || "",
              })),
            },
            sharedGuidance: {
              connected: sharedList.connected,
              repo: sharedConfig.repo || "(not connected)",
              lastSyncAt: sharedConfig.lastSyncAt || "",
              lastSyncCommit: sharedConfig.lastSyncCommit || "",
              lastSyncError: sharedConfig.lastSyncError || "",
              itemsCount: sharedList.items.length,
              managedInstructions: (sharedManifest.managedInstructions || []).length,
              managedSkills: (sharedManifest.managedSkills || []).length,
              conflicts: sharedManifest.conflicts || [],
            },
            mining: {
              minedSessions: Object.keys(mineState.sessions || {}).length,
              importedMemories: Object.keys(mineState.importedExternalIds || {}).length,
              dreamingNote: DREAMING_NOTE,
            },
            graduations: {
              total: grads.length,
              localApplied: grads.filter((g) => g.path === "local-user" && g.status === "applied").length,
              repoPendingPr: grads.filter((g) => g.path === "repository-pr" && g.status === "pending").length,
              repoMergedPr: grads.filter((g) => g.path === "repository-pr" && g.status === "merged").length,
            },
          },
          null,
          2
        );
      },
    },
  ],

  canvases: [
    createCanvas({
      id: "evo-dashboard",
      displayName: "Copilot Evo",
      description:
        "Review observed Copilot Memories, manage synced Shared guidance, launch dedicated session mining, and graduate proven memories to local ~/.copilot/ or repository .github/ assets.",
      inputSchema: {
        type: "object",
        properties: {
          tab: { type: "string", enum: ["memories", "local", "shared", "events"] },
          scope: { type: "string", enum: ["all", "user", "repository"] },
          repo: { type: "string" },
          selectedId: { type: "string" },
        },
      },
      actions: [
        {
          name: "refresh",
          description: "Refresh Copilot Evo Memories, Local, and Shared guidance views.",
          handler: async () => {
            canvasServer.broadcastUpdate("manual_refresh");
            return canvasServer.buildSnapshot().counts;
          },
        },
        {
          name: "select_item",
          description: "Focus a specific observed memory, local file, or shared guidance item in the dashboard.",
          inputSchema: {
            type: "object",
            properties: {
              tab: { type: "string", enum: ["memories", "local", "shared", "events"] },
              selectedId: { type: "string" },
            },
            required: ["selectedId"],
          },
          handler: async (ctx) => {
            const id = ctx.input?.selectedId;
            if (!id) throw new CanvasError("invalid_input", "selectedId is required.");
            const validTabs = new Set(["memories", "local", "shared", "events"]);
            return canvasServer.setViewState({
              tab: validTabs.has(ctx.input?.tab) ? ctx.input.tab : "memories",
              selectedId: id,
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

// Grouped, non-blocking end-of-turn cue after confirmed store_memory saves.
session.on("session.idle", async () => {
  try {
    const cue = turnMemoryTracker.flushTurnSaves();
    if (!cue) return;
    canvasServer.broadcastUpdate("memory_saved");
    try {
      await session.log(cue.summaryText);
    } catch {
      // Host does not support session.log; users can review directly in the dashboard.
    }
  } catch (err) {
    console.error("[copilot-evo] session.idle error:", err?.message || err);
  }
});
