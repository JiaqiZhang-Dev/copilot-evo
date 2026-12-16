import { randomBytes, timingSafeEqual } from "node:crypto";
import fs, { watch } from "node:fs";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { getCopilotHome, getEvoHome, getSessionStateDir } from "./common.mjs";
import {
  collectKnownRepositories,
  findObservedMemoryById,
  observeCopilotMemories,
  syncCloudMemories,
} from "./memory-observer.mjs";
import {
  buildShareDraft,
  connectSharedRepo,
  disconnectSharedRepo,
  getSharedGuidanceItem,
  listSharedGuidance,
  publishSharedGuidance,
  readSharedConfig,
  removeSharedGuidanceItem,
  syncSharedGuidance,
  updateSharedGuidanceItem,
  updateSharedSyncPreferences,
} from "./shared-guidance.mjs";
import { countUnminedSessions, DREAMING_NOTE, loadMineState } from "./mining.mjs";
import { CAPTURE_MODES, readCaptureConfig, saveCaptureConfig } from "./memory-capture.mjs";
import { collectRecentEvents, deleteLocalAsset, findLocalUserAsset, listLocalAssets, readActivityEvents, readFullLocalUserAsset } from "./local-assets.mjs";
import {
  applyUserGraduation,
  clearMemoryProposal,
  dismissMemoryProposal,
  loadGraduations,
  loadMemoryProposals,
  planUserGraduation,
  recordSharedMemoryGraduation,
  refreshRepoGraduationPrStatus,
} from "./graduation.mjs";
import {
  checkForPluginUpdate,
  dismissPluginUpdate,
  getInstalledPluginVersion,
  readCachedUpdateState,
} from "./update-check.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const UI_ROOT = join(__dirname, "canvas-ui");
const CONTENT_TYPES = new Map([
  [".html", "text/html; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".svg", "image/svg+xml"],
]);

function setSecurityHeaders(res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Content-Type-Options", "nosniff");
}

function sendJson(res, status, data) {
  const body = Buffer.from(JSON.stringify(data));
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Content-Length", body.length);
  setSecurityHeaders(res);
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > 512 * 1024) throw new Error("Request body too large.");
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function safeUiFilePath(pathname) {
  const clean =
    decodeURIComponent(pathname) === "/" ? "index.html" : decodeURIComponent(pathname).replace(/^\/+/, "");
  const candidate = resolve(UI_ROOT, clean);
  const rel = relative(UI_ROOT, candidate);
  if (rel === ".." || rel.startsWith(`..${sep}`) || resolve(candidate) === resolve(UI_ROOT)) {
    throw new Error("Invalid UI asset path.");
  }
  return candidate;
}

export function createEvoCanvasServer({
  evoHome,
  copilotHome,
  sessionStateDir,
  getCurrentRepo = () => "",
  getWorkingDirectory = () => process.cwd(),
  getSessionInfo = () => ({}),
  onUserGraduateRequest = null,
  onRepoGraduateRequest = null,
  onShareLaunchRequest = null,
  onSharedEditLaunchRequest = null,
  onLocalEditLaunchRequest = null,
  onLocalShareLaunchRequest = null,
  onMemoryUpdateLaunchRequest = null,
  onMineRequest = null,
  currentVersion = getInstalledPluginVersion(),
  enableUpdateCheck = false,
  updateCheckFetch = undefined,
  enableCloudMemorySync = false,
  cloudMemoryFetch = undefined,
  cloudMemoryAuthToken = "",
  cloudMemoryGetAuthToken = null,
  preferRecursiveSessionWatch = true,
  idleCloseDelayMs = 15_000,
} = {}) {
  const resolvedCopilotHome = getCopilotHome(copilotHome);
  const resolvedEvoHome = getEvoHome(evoHome, resolvedCopilotHome);
  const resolvedSessionStateDir = getSessionStateDir(sessionStateDir, resolvedCopilotHome);
  const resolvedVersion = String(currentVersion || getInstalledPluginVersion());

  const canvasToken = randomBytes(32).toString("hex");
  const sseClients = new Set();
  const activeInstances = new Set();
  let viewState = { tab: "memories", scope: "all", repo: "all", selectedId: "" };
  let serverInfo = null;
  let serverPromise = null;
  let fsWatcher = null;
  let watchTimer = null;
  let sessionStateWatcher = null;
  const sessionSubWatchers = new Map();
  let sessionWatchTimer = null;
  let idleCloseTimer = null;
  let updateCheckController = null;
  let cloudSyncController = null;

  function triggerCloudMemorySync({ force = false, extraRepos = [] } = {}) {
    if (!enableCloudMemorySync) return;
    if (!cloudSyncController || cloudSyncController.signal.aborted) {
      cloudSyncController = new AbortController();
    }
    const { signal } = cloudSyncController;
    const repositories = collectKnownRepositories({
      sessionStateDir: resolvedSessionStateDir,
      copilotHome: resolvedCopilotHome,
      evoHome: resolvedEvoHome,
      extraRepos: [getCurrentRepo(), viewState.repo && viewState.repo !== "all" ? viewState.repo : "", ...extraRepos],
    });
    syncCloudMemories({
      evoHome: resolvedEvoHome,
      copilotHome: resolvedCopilotHome,
      repositories,
      force,
      signal,
      ...(cloudMemoryFetch ? { fetchImpl: cloudMemoryFetch } : {}),
      ...(cloudMemoryAuthToken ? { token: cloudMemoryAuthToken } : {}),
      ...(cloudMemoryGetAuthToken ? { getAuthToken: cloudMemoryGetAuthToken } : {}),
    })
      .then((res) => {
        if (!signal.aborted && res?.changed) {
          broadcastUpdate("cloud_memories_synced");
        }
      })
      .catch(() => {
        // Silent offline fallback
      });
  }

  function buildSnapshot() {
    const observedMemories = observeCopilotMemories({
      sessionStateDir: resolvedSessionStateDir,
      copilotHome: resolvedCopilotHome,
      evoHome: resolvedEvoHome,
      maxSessions: 150,
    });
    const repositories = collectKnownRepositories({
      evoHome: resolvedEvoHome,
      copilotHome: resolvedCopilotHome,
      sessionStateDir: resolvedSessionStateDir,
    });
    const shared = listSharedGuidance({
      evoHome: resolvedEvoHome,
      copilotHome: resolvedCopilotHome,
      knownRepos: repositories,
    });
    const localAssets = listLocalAssets({
      copilotHome: resolvedCopilotHome,
      workingDirectory: "",
      sharedItems: shared.items,
      managedSkills: shared.manifest?.managedSkills || [],
    }).filter((asset) => asset.scope === "user" && !asset.managedByShared);
    const graduations = loadGraduations(resolvedEvoHome).records;
    const proposals = loadMemoryProposals(resolvedEvoHome).records;
    const mineState = loadMineState(resolvedEvoHome);
    const pendingRepoPrs = graduations.filter((g) => g.path === "repository-pr" && g.status === "pending").length;
    const events = collectRecentEvents({
      observedMemories,
      graduations,
      mineState,
      shared,
      activityEvents: readActivityEvents({
        evoHome: resolvedEvoHome,
        copilotHome: resolvedCopilotHome,
      }),
    });
    const capture = readCaptureConfig(resolvedEvoHome);
    const unminedSessions = countUnminedSessions({
      evoHome: resolvedEvoHome,
      sessionStateDir: resolvedSessionStateDir,
    });
    const pluginUpdate = readCachedUpdateState({
      evoHome: resolvedEvoHome,
      currentVersion: resolvedVersion,
    });

    return {
      evoHome: resolvedEvoHome,
      copilotHome: resolvedCopilotHome,
      currentRepo: getCurrentRepo(),
      currentSession: getSessionInfo(),
      repositories,
      pluginUpdate,
      observedMemories,
      localAssets,
      shared,
      events,
      graduations,
      proposals,
      capture,
      mining: {
        minedSessions: Object.keys(mineState.sessions || {}).length,
        unminedSessions,
        importedMemories: Object.keys(mineState.importedExternalIds || {}).length,
        dreamingNote: DREAMING_NOTE,
      },
      counts: {
        memories: observedMemories.counts.total,
        userMemories: observedMemories.counts.user,
        repositoryMemories: observedMemories.counts.repository,
        local: localAssets.length,
        shared: shared.items.length,
        events: events.length,
        conflicts: (shared.conflicts || []).length,
        pendingRepoPrs,
      },
      viewState,
    };
  }

  function broadcastUpdate(reason = "updated") {
    const payload = `event: update\ndata: ${JSON.stringify({ reason, viewState })}\n\n`;
    for (const res of sseClients) {
      try {
        res.write(payload);
      } catch {
        sseClients.delete(res);
      }
    }
  }

  function isValidToken(req) {
    const token = req.headers["x-evo-token"];
    if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return false;
    return timingSafeEqual(Buffer.from(token), Buffer.from(canvasToken));
  }

  async function handleRequest(req, res) {
    const port = req.socket.localPort;
    const expectedHost = `127.0.0.1:${port}`;
    const expectedOrigin = `http://${expectedHost}`;
    const reqUrl = new URL(req.url || "/", expectedOrigin);
    const isMutating = req.method !== "GET" && req.method !== "HEAD";

    if (
      req.headers.host !== expectedHost ||
      (req.headers.origin && req.headers.origin !== expectedOrigin) ||
      (isMutating && req.headers["sec-fetch-site"] === "cross-site")
    ) {
      sendJson(res, 403, { error: "Forbidden origin." });
      return;
    }

    if (reqUrl.pathname === "/api/health" && (req.method === "GET" || req.method === "HEAD")) {
      sendJson(res, 200, { ok: true });
      return;
    }

    if (reqUrl.pathname === "/api/config" && req.method === "GET") {
      sendJson(res, 200, { canvasToken });
      return;
    }

    if (reqUrl.pathname === "/api/state" && req.method === "GET") {
      const requestedRepo = String(reqUrl.searchParams.get("repo") || "").trim();
      triggerCloudMemorySync({ extraRepos: requestedRepo ? [requestedRepo] : [] });
      sendJson(res, 200, buildSnapshot());
      return;
    }

    if (reqUrl.pathname === "/api/events" && req.method === "GET") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store",
        Connection: "keep-alive",
      });
      res.write(`event: ready\ndata: ${JSON.stringify({ ok: true })}\n\n`);
      sseClients.add(res);
      req.on("close", () => sseClients.delete(res));
      return;
    }

    if (reqUrl.pathname.startsWith("/api/") && req.method === "POST") {
      if (!isValidToken(req)) {
        sendJson(res, 403, { ok: false, error: "Invalid canvas token." });
        return;
      }

      const body = await readJsonBody(req);
      let result;

      if (reqUrl.pathname === "/api/capture-config") {
        const mode = String(body.mode || "").trim().toLowerCase();
        if (!CAPTURE_MODES.includes(mode)) {
          sendJson(res, 400, { ok: false, error: `Invalid capture mode. Expected one of: ${CAPTURE_MODES.join(", ")}.` });
          return;
        }
        const capture = saveCaptureConfig(resolvedEvoHome, { mode });
        result = { ok: true, capture };
      } else if (reqUrl.pathname === "/api/shared/connect") {
        result = await connectSharedRepo({
          evoHome: resolvedEvoHome,
          copilotHome: resolvedCopilotHome,
          repo: body.repo || "",
          createPrivate: Boolean(body.createPrivate),
        });
      } else if (reqUrl.pathname === "/api/shared/disconnect") {
        result = disconnectSharedRepo({
          evoHome: resolvedEvoHome,
          copilotHome: resolvedCopilotHome,
          removeManagedFiles: body.removeManagedFiles !== false,
        });
      } else if (reqUrl.pathname === "/api/shared/sync") {
        const knownRepos = collectKnownRepositories({
          evoHome: resolvedEvoHome,
          copilotHome: resolvedCopilotHome,
          sessionStateDir: resolvedSessionStateDir,
        });
        result = await syncSharedGuidance({
          evoHome: resolvedEvoHome,
          copilotHome: resolvedCopilotHome,
          force: true,
          publishUsage: typeof body.publishUsage === "boolean" ? body.publishUsage : undefined,
          knownRepos,
        });
      } else if (reqUrl.pathname === "/api/shared/preferences") {
        const knownRepos = collectKnownRepositories({
          evoHome: resolvedEvoHome,
          copilotHome: resolvedCopilotHome,
          sessionStateDir: resolvedSessionStateDir,
        });
        result = await updateSharedSyncPreferences({
          evoHome: resolvedEvoHome,
          copilotHome: resolvedCopilotHome,
          syncScope: body.syncScope,
          subscribedRepos: body.subscribedRepos,
          excludedRepos: body.excludedRepos,
          ignoreId: body.ignoreId,
          unignoreId: body.unignoreId,
          knownRepos,
        });
      } else if (reqUrl.pathname === "/api/shared/draft") {
        const memory = body.memoryId
          ? findObservedMemoryById(body.memoryId, {
              sessionStateDir: resolvedSessionStateDir,
              copilotHome: resolvedCopilotHome,
              evoHome: resolvedEvoHome,
            })
          : body.memory || null;
        let localAsset = null;
        if (body.localRelativePath) {
          const shared = listSharedGuidance({ evoHome: resolvedEvoHome, copilotHome: resolvedCopilotHome });
          localAsset = readFullLocalUserAsset({
            copilotHome: resolvedCopilotHome,
            relativePath: String(body.localRelativePath),
            sharedItems: shared.items || [],
            managedSkills: shared.manifest?.managedSkills || [],
          });
          if (!localAsset) {
            result = { ok: false, error: "Personal local instruction or skill not found." };
          }
        }
        if (!result) {
          const draft = buildShareDraft({
            evoHome: resolvedEvoHome,
            copilotHome: resolvedCopilotHome,
            memory,
            localAsset,
            artifactType: body.artifactType || "",
            title: body.title || "",
            fact: body.fact || "",
            reason: body.reason || "",
            citations: body.citations || null,
            slug: body.slug || "",
            applyTo: body.applyTo || "",
            targetRepo: body.targetRepo || "",
            description: body.description || "",
            content: body.content || "",
          });
          result = { ok: true, draft };
        }
      } else if (reqUrl.pathname === "/api/shared/publish") {
        result = await publishSharedGuidance({
          evoHome: resolvedEvoHome,
          copilotHome: resolvedCopilotHome,
          relativePath: body.relativePath || "",
          content: body.content ?? "",
          extraFiles: Array.isArray(body.extraFiles) ? body.extraFiles : [],
          commitMessage: body.commitMessage || "",
          confirm: Boolean(body.confirm),
        });
        if (result?.ok && body.memoryId) {
          clearMemoryProposal({ evoHome: resolvedEvoHome, memoryId: String(body.memoryId) });
          recordSharedMemoryGraduation({
            evoHome: resolvedEvoHome,
            copilotHome: resolvedCopilotHome,
            memoryId: String(body.memoryId),
            relativePath: body.relativePath || result.relativePath || "",
            repository: body.targetRepo || "",
          });
        }
      } else if (reqUrl.pathname === "/api/shared/update") {
        result = await updateSharedGuidanceItem({
          evoHome: resolvedEvoHome,
          copilotHome: resolvedCopilotHome,
          relativePath: body.relativePath || "",
          content: body.content ?? "",
          extraFiles: Array.isArray(body.extraFiles) ? body.extraFiles : [],
          commitMessage: body.commitMessage || "",
          confirm: Boolean(body.confirm),
        });
        if (result?.ok && body.memoryId) {
          clearMemoryProposal({ evoHome: resolvedEvoHome, memoryId: String(body.memoryId) });
          recordSharedMemoryGraduation({
            evoHome: resolvedEvoHome,
            copilotHome: resolvedCopilotHome,
            memoryId: String(body.memoryId),
            relativePath: body.relativePath || result.relativePath || "",
            repository: body.targetRepo || "",
          });
        }
      } else if (reqUrl.pathname === "/api/shared/remove") {
        result = await removeSharedGuidanceItem({
          evoHome: resolvedEvoHome,
          copilotHome: resolvedCopilotHome,
          relativePath: body.relativePath || "",
          commitMessage: body.commitMessage || "",
          confirm: Boolean(body.confirm),
        });
      } else if (reqUrl.pathname === "/api/graduate/user-plan") {
        const memory = body.memoryId
          ? findObservedMemoryById(body.memoryId, {
              sessionStateDir: resolvedSessionStateDir,
              copilotHome: resolvedCopilotHome,
              evoHome: resolvedEvoHome,
            })
          : body.memory || null;
        if (!memory) {
          result = { ok: false, error: "Observed user memory not found." };
        } else {
          result = planUserGraduation({
            copilotHome: resolvedCopilotHome,
            evoHome: resolvedEvoHome,
            memory,
            targetType: body.targetType || "",
            slug: body.slug || "",
            applyTo: body.applyTo || "",
            description: body.description || "",
            content: body.content || "",
          });
        }
      } else if (reqUrl.pathname === "/api/graduate/user-apply") {
        const memory = body.memoryId
          ? findObservedMemoryById(body.memoryId, {
              sessionStateDir: resolvedSessionStateDir,
              copilotHome: resolvedCopilotHome,
              evoHome: resolvedEvoHome,
            })
          : body.memory || null;
        if (!memory) {
          result = { ok: false, error: "Observed user memory not found." };
        } else {
          result = applyUserGraduation({
            copilotHome: resolvedCopilotHome,
            evoHome: resolvedEvoHome,
            memory,
            targetType: body.targetType || "",
            slug: body.slug || "",
            applyTo: body.applyTo || "",
            description: body.description || "",
            content: body.content || "",
            confirm: Boolean(body.confirm),
          });
        }
      } else if (reqUrl.pathname === "/api/graduate/user-launch") {
        if (typeof onUserGraduateRequest !== "function") {
          result = { ok: false, error: "Copilot session bridge is unavailable." };
        } else {
          const memory = findObservedMemoryById(body.id || body.memoryId || "", {
            sessionStateDir: resolvedSessionStateDir,
            copilotHome: resolvedCopilotHome,
            evoHome: resolvedEvoHome,
          });
          if (!memory) {
            result = { ok: false, error: "Observed user memory not found." };
          } else {
            await onUserGraduateRequest({
              memory,
              targetType: String(body.targetType || ""),
              userNotes: String(body.userNotes || "").trim(),
            });
            result = { ok: true, launched: true };
          }
        }
      } else if (reqUrl.pathname === "/api/graduate/repo-launch") {
        if (typeof onRepoGraduateRequest !== "function") {
          result = { ok: false, error: "Copilot session bridge is unavailable." };
        } else {
          const sourceType = body.sourceType === "shared" ? "shared" : "repository-memory";
          const item =
            sourceType === "shared"
              ? getSharedGuidanceItem({
                  evoHome: resolvedEvoHome,
                  copilotHome: resolvedCopilotHome,
                  relativePath: body.id || body.relativePath || "",
                })
              : findObservedMemoryById(body.id || "", {
                  sessionStateDir: resolvedSessionStateDir,
                  copilotHome: resolvedCopilotHome,
                  evoHome: resolvedEvoHome,
                });
          if (!item) {
            result = { ok: false, error: "Selected item could not be found." };
          } else {
            await onRepoGraduateRequest({
              sourceType,
              item,
              repository: String(body.repository || item.repository || item.targetRepo || getCurrentRepo() || ""),
              targetType: String(body.targetType || ""),
              userNotes: String(body.userNotes || "").trim(),
            });
            result = { ok: true, launched: true };
          }
        }
      } else if (reqUrl.pathname === "/api/shared/launch") {
        if (typeof onShareLaunchRequest !== "function") {
          result = { ok: false, error: "Copilot session bridge is unavailable." };
        } else {
          const sharedConfig = readSharedConfig(resolvedEvoHome);
          if (!sharedConfig?.repo) {
            result = { ok: false, error: "Connect a private shared guidance repository first." };
          } else {
            const memory = findObservedMemoryById(body.id || body.memoryId || "", {
              sessionStateDir: resolvedSessionStateDir,
              copilotHome: resolvedCopilotHome,
              evoHome: resolvedEvoHome,
            });
            if (!memory) {
              result = { ok: false, error: "Observed memory not found." };
            } else {
              await onShareLaunchRequest({
                memory,
                sharedRepoUrl: sharedConfig.repo,
                userNotes: String(body.userNotes || "").trim(),
              });
              result = { ok: true, launched: true };
            }
          }
        }
      } else if (reqUrl.pathname === "/api/shared/edit-launch") {
        if (typeof onSharedEditLaunchRequest !== "function") {
          result = { ok: false, error: "Copilot session bridge is unavailable." };
        } else {
          const sharedConfig = readSharedConfig(resolvedEvoHome);
          if (!sharedConfig?.repo) {
            result = { ok: false, error: "Connect a private shared guidance repository first." };
          } else {
            const item = getSharedGuidanceItem({
              evoHome: resolvedEvoHome,
              copilotHome: resolvedCopilotHome,
              relativePath: String(body.relativePath || ""),
            });
            if (!item) {
              result = { ok: false, error: "Shared guidance item not found." };
            } else {
              await onSharedEditLaunchRequest({
                item,
                sharedRepoUrl: sharedConfig.repo,
                userNotes: String(body.userNotes || "").trim(),
              });
              result = { ok: true, launched: true };
            }
          }
        }
      } else if (reqUrl.pathname === "/api/graduate/refresh-pr") {
        result = await refreshRepoGraduationPrStatus({
          evoHome: resolvedEvoHome,
          copilotHome: resolvedCopilotHome,
          id: body.id || "",
        });
      } else if (reqUrl.pathname === "/api/proposals/dismiss") {
        result = dismissMemoryProposal({
          evoHome: resolvedEvoHome,
          copilotHome: resolvedCopilotHome,
          memoryId: String(body.memoryId || body.id || ""),
        });
      } else if (reqUrl.pathname === "/api/memory/update-launch") {
        if (typeof onMemoryUpdateLaunchRequest !== "function") {
          result = { ok: false, error: "Copilot session bridge is unavailable." };
        } else {
          const memory = findObservedMemoryById(body.id || body.memoryId || "", {
            sessionStateDir: resolvedSessionStateDir,
            copilotHome: resolvedCopilotHome,
            evoHome: resolvedEvoHome,
          });
          if (!memory) {
            result = { ok: false, error: "Observed memory not found." };
          } else {
            const proposal =
              loadMemoryProposals(resolvedEvoHome).records.find((p) => p.memoryId === memory.id && p.status === "open") ||
              null;
            await onMemoryUpdateLaunchRequest({
              memory,
              proposal,
              userNotes: String(body.userNotes || "").trim(),
            });
            result = { ok: true, launched: true };
          }
        }
      } else if (reqUrl.pathname === "/api/local/edit-launch") {
        if (typeof onLocalEditLaunchRequest !== "function") {
          result = { ok: false, error: "Copilot session bridge is unavailable." };
        } else {
          const shared = listSharedGuidance({
            evoHome: resolvedEvoHome,
            copilotHome: resolvedCopilotHome,
          });
          const asset = findLocalUserAsset({
            copilotHome: resolvedCopilotHome,
            relativePath: String(body.relativePath || body.id || ""),
            sharedItems: shared.items,
            managedSkills: shared.manifest?.managedSkills || [],
          });
          if (!asset) {
            result = { ok: false, error: "Local instruction or skill not found." };
          } else {
            await onLocalEditLaunchRequest({
              asset,
              userNotes: String(body.userNotes || "").trim(),
            });
            result = { ok: true, launched: true };
          }
        }
      } else if (reqUrl.pathname === "/api/local/share-launch") {
        if (typeof onLocalShareLaunchRequest !== "function") {
          result = { ok: false, error: "Copilot session bridge is unavailable." };
        } else {
          const sharedConfig = readSharedConfig(resolvedEvoHome);
          if (!sharedConfig?.repo) {
            result = { ok: false, error: "Connect a private shared guidance repository first." };
          } else {
            const shared = listSharedGuidance({
              evoHome: resolvedEvoHome,
              copilotHome: resolvedCopilotHome,
            });
            const asset = findLocalUserAsset({
              copilotHome: resolvedCopilotHome,
              relativePath: String(body.relativePath || body.id || ""),
              sharedItems: shared.items,
              managedSkills: shared.manifest?.managedSkills || [],
            });
            if (!asset) {
              result = { ok: false, error: "Local instruction or skill not found." };
            } else {
              await onLocalShareLaunchRequest({
                asset,
                sharedRepoUrl: sharedConfig.repo,
                userNotes: String(body.userNotes || "").trim(),
              });
              result = { ok: true, launched: true };
            }
          }
        }
      } else if (reqUrl.pathname === "/api/local/delete") {
        if (body.confirm !== true) {
          result = { ok: false, error: "Explicit confirmation (confirm: true) is required before deleting a local file." };
        } else {
          const shared = listSharedGuidance({
            evoHome: resolvedEvoHome,
            copilotHome: resolvedCopilotHome,
          });
          result = deleteLocalAsset({
            evoHome: resolvedEvoHome,
            copilotHome: resolvedCopilotHome,
            relativePath: String(body.relativePath || ""),
            sharedItems: shared.items,
            managedSkills: shared.manifest?.managedSkills || [],
          });
        }
      } else if (reqUrl.pathname === "/api/mine/launch") {
        if (typeof onMineRequest !== "function") {
          result = { ok: false, error: "Copilot session bridge is unavailable." };
        } else {
          await onMineRequest({
            mode: body.mode === "schedule" ? "schedule" : "now",
            ...(Number(body.days) > 0 ? { days: Number(body.days) } : {}),
            repo: String(body.repo || ""),
          });
          result = { ok: true, launched: true };
        }
      } else if (reqUrl.pathname === "/api/update/dismiss") {
        const pluginUpdate = dismissPluginUpdate({
          evoHome: resolvedEvoHome,
          version: String(body.version || ""),
          currentVersion: resolvedVersion,
        });
        result = { ok: true, pluginUpdate };
      } else {
        sendJson(res, 404, { ok: false, error: "Unknown endpoint." });
        return;
      }

      if (result?.ok && reqUrl.pathname !== "/api/shared/draft" && reqUrl.pathname !== "/api/graduate/user-plan") {
        broadcastUpdate("mutation");
      }
      const status =
        reqUrl.pathname === "/api/graduate/user-plan" && result?.conflicts?.length
          ? 200
          : result?.ok
            ? 200
            : 400;
      sendJson(res, status, result);
      return;
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      sendJson(res, 405, { error: "Method not allowed." });
      return;
    }

    try {
      const filePath = safeUiFilePath(reqUrl.pathname);
      const body = await readFile(filePath);
      res.statusCode = 200;
      res.setHeader(
        "Content-Type",
        CONTENT_TYPES.get(extname(filePath).toLowerCase()) || "application/octet-stream"
      );
      res.setHeader("Content-Length", body.length);
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'"
      );
      setSecurityHeaders(res);
      res.end(req.method === "HEAD" ? undefined : body);
    } catch {
      sendJson(res, 404, { error: "Not found." });
    }
  }

  async function ensureStarted() {
    if (serverInfo) return serverInfo;
    if (!serverPromise) {
      serverPromise = (async () => {
        const server = createServer((req, res) => {
          handleRequest(req, res).catch((err) => {
            console.error(`[copilot-evo canvas] request error (${req.method} ${req.url}):`, err?.message || err);
            if (!res.headersSent) {
              sendJson(res, 500, { ok: false, error: err.message });
            } else {
              res.destroy(err);
            }
          });
        });
        await new Promise((resolveListen, rejectListen) => {
          server.once("error", rejectListen);
          server.listen(0, "127.0.0.1", () => {
            server.off("error", rejectListen);
            resolveListen();
          });
        });
        server.on("error", (err) => {
          console.error("[copilot-evo canvas] server error:", err?.message || err);
        });
        const { port } = server.address();
        serverInfo = { server, url: `http://127.0.0.1:${port}/` };
        try {
          fs.mkdirSync(resolvedEvoHome, { recursive: true });
          fsWatcher = watch(resolvedEvoHome, { persistent: false }, (_eventType, filename) => {
            const name = String(filename || "");
            if (name && !/\.json$/i.test(name)) return;
            if (watchTimer) clearTimeout(watchTimer);
            watchTimer = setTimeout(() => broadcastUpdate("external_change"), 200);
          });
          fsWatcher.on("error", () => {});
        } catch {
          // Ignore fs.watch failures on unsupported filesystems.
        }
        try {
          if (fs.existsSync(resolvedSessionStateDir)) {
            const onSessionChange = (_eventType, filename) => {
              const rel = String(filename || "").replace(/\\/g, "/");
              // Ignore noisy lock, hold, db, and analytics files; react to session transcripts, workspace metadata, or new session dirs.
              if (rel && !/(?:^|\/)(?:events\.jsonl|workspace\.yaml)$/i.test(rel) && rel.includes(".")) {
                return;
              }
              if (sessionWatchTimer) clearTimeout(sessionWatchTimer);
              sessionWatchTimer = setTimeout(() => broadcastUpdate("session_state_change"), 400);
            };
            const syncSessionSubdirWatchers = () => {
              let dirs = [];
              try {
                dirs = fs.readdirSync(resolvedSessionStateDir, { withFileTypes: true }).filter((d) => d.isDirectory());
              } catch {
                return;
              }
              const activePaths = new Set();
              for (const d of dirs) {
                const subPath = join(resolvedSessionStateDir, d.name);
                activePaths.add(subPath);
                if (sessionSubWatchers.has(subPath)) continue;
                try {
                  const subWatcher = watch(subPath, { persistent: false }, (evType, fn) => {
                    onSessionChange(evType, fn ? `${d.name}/${fn}` : d.name);
                  });
                  subWatcher.on("error", () => {
                    try {
                      subWatcher.close();
                    } catch {}
                    sessionSubWatchers.delete(subPath);
                  });
                  sessionSubWatchers.set(subPath, subWatcher);
                } catch {
                  // Ignore unreadable or transient session directory.
                }
              }
              for (const [subPath, subWatcher] of sessionSubWatchers.entries()) {
                if (activePaths.has(subPath)) continue;
                try {
                  subWatcher.close();
                } catch {}
                sessionSubWatchers.delete(subPath);
              }
            };
            let usedRecursive = false;
            if (preferRecursiveSessionWatch) {
              try {
                sessionStateWatcher = watch(
                  resolvedSessionStateDir,
                  { recursive: true, persistent: false },
                  onSessionChange
                );
                usedRecursive = true;
              } catch {
                usedRecursive = false;
              }
            }
            if (!usedRecursive) {
              syncSessionSubdirWatchers();
              sessionStateWatcher = watch(resolvedSessionStateDir, { persistent: false }, (evType, fn) => {
                syncSessionSubdirWatchers();
                onSessionChange(evType, fn);
              });
            }
            sessionStateWatcher.on("error", () => {});
          }
        } catch {
          // Ignore fs.watch failures on unsupported filesystems.
        }
        triggerCloudMemorySync();
        if (enableUpdateCheck) {
          updateCheckController?.abort();
          updateCheckController = new AbortController();
          const { signal } = updateCheckController;
          checkForPluginUpdate({
            evoHome: resolvedEvoHome,
            currentVersion: resolvedVersion,
            signal,
            ...(updateCheckFetch ? { fetchImpl: updateCheckFetch } : {}),
          })
            .then((res) => {
              if (!signal.aborted && res?.updatedCache && res?.updateAvailable) {
                broadcastUpdate("update-check");
              }
            })
            .catch(() => {
              // Silent offline fallback
            });
        }
        return serverInfo;
      })().catch((err) => {
        serverPromise = null;
        throw err;
      });
    }
    return serverPromise;
  }

  async function shutdownServer() {
    if (updateCheckController) {
      updateCheckController.abort();
      updateCheckController = null;
    }
    if (cloudSyncController) {
      cloudSyncController.abort();
      cloudSyncController = null;
    }
    if (idleCloseTimer) {
      clearTimeout(idleCloseTimer);
      idleCloseTimer = null;
    }
    if (!serverInfo) return;
    if (watchTimer) clearTimeout(watchTimer);
    watchTimer = null;
    if (fsWatcher) {
      fsWatcher.close();
      fsWatcher = null;
    }
    if (sessionWatchTimer) clearTimeout(sessionWatchTimer);
    sessionWatchTimer = null;
    if (sessionStateWatcher) {
      sessionStateWatcher.close();
      sessionStateWatcher = null;
    }
    for (const subWatcher of sessionSubWatchers.values()) {
      try {
        subWatcher.close();
      } catch {}
    }
    sessionSubWatchers.clear();
    for (const res of sseClients) res.end();
    sseClients.clear();
    const { server } = serverInfo;
    serverInfo = null;
    serverPromise = null;
    await new Promise((r) => server.close(() => r()));
  }

  async function openInstance(ctx) {
    if (idleCloseTimer) {
      clearTimeout(idleCloseTimer);
      idleCloseTimer = null;
    }
    activeInstances.add(ctx.instanceId);
    if (ctx.input && typeof ctx.input === "object") {
      const validTabs = new Set(["memories", "local", "shared", "events"]);
      const nextTab = validTabs.has(ctx.input.tab) ? ctx.input.tab : viewState.tab;
      viewState = {
        tab: nextTab,
        scope: ctx.input.scope || viewState.scope,
        repo: ctx.input.repo || viewState.repo,
        selectedId: ctx.input.selectedId ?? viewState.selectedId,
      };
    }
    const entry = await ensureStarted();
    broadcastUpdate("open");
    const snap = buildSnapshot();
    return {
      title: "Copilot Evo",
      status: `${snap.counts.memories} Memories · ${snap.counts.local} Local · ${snap.counts.shared} Shared`,
      url: `${entry.url}?open=${randomBytes(6).toString("hex")}`,
    };
  }

  async function closeInstance(ctx) {
    activeInstances.delete(ctx.instanceId);
    if (activeInstances.size > 0 || !serverInfo) return;
    if (idleCloseDelayMs <= 0) {
      await shutdownServer();
      return;
    }
    if (idleCloseTimer) clearTimeout(idleCloseTimer);
    idleCloseTimer = setTimeout(() => {
      idleCloseTimer = null;
      if (activeInstances.size === 0) {
        shutdownServer().catch(() => {});
      }
    }, idleCloseDelayMs);
    idleCloseTimer.unref?.();
  }

  function setViewState(patch) {
    viewState = { ...viewState, ...patch };
    broadcastUpdate("action");
    return viewState;
  }

  return {
    openInstance,
    closeInstance,
    close: shutdownServer,
    broadcastUpdate,
    setViewState,
    buildSnapshot,
  };
}
