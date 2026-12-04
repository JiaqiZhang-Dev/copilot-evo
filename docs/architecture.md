# Architecture

`copilot-evo` is a zero-dependency Node.js (`>= 18.0.0`, ES modules) plugin built on `@github/copilot-sdk/extension` and a loopback Canvas dashboard. Rather than maintaining a parallel personal experience store or prompt-time recall engine, Copilot Evo integrates directly with native GitHub Copilot loading across three tiers: GitHub Copilot Memory, Evo-managed shared guidance under `~/.copilot/`, and reviewed `.github/` repository assets.

## Runtime Modules

- **`extension.mjs`**: Registers the Copilot SDK hooks (`onSessionStart`, `onPostToolUse`), the `session.idle` grouped memory cue, six agent tools (`evo_memories`, `evo_shared_sync`, `evo_shared_guidance`, `evo_mine_history`, `evo_graduate`, `evo_status`), and the `evo-dashboard` Canvas surface.
- **`common.mjs`**: Provides shared `~/.copilot/` and `~/.copilot/evo/` path resolution, safe JSON read/write, YAML frontmatter and `workspace.yaml` parsing, path-traversal-safe resolution (`safeResolveInside`), non-interactive subprocess execution (`runExecFile`), HTML entity decoding, and Git repository slug detection.
- **`memory-observer.mjs`**: Reconstructs a read-only view of locally observed GitHub Copilot memories by parsing `<memories>` XML blocks, confirmed `store_memory` tool calls, and confirmed `vote_memory` calls across `~/.copilot/session-state/*/events.jsonl` with mtime/size-keyed per-session caching, explicit observation caveats, and a link to GitHub's memory settings. Also provides `createTurnMemoryTracker` for the grouped `session.idle` cue.
- **`shared-guidance.mjs`**: Manages a private team Git repository (`~/.copilot/evo/shared-repo/`), passively reconciles synced Markdown files into Evo-managed paths (`~/.copilot/instructions/evo-shared/` and manifest-tracked `~/.copilot/skills/<name>/`) while protecting user-authored files from overwrites, builds non-destructive sanitized share drafts across four artifact types (`path-scoped-instruction`, `always-on-instruction`, `cross-repo-skill`, and `repo-targeted-skill` with `references/*.md`), and executes confirmed publish, update, and remove operations with push-failure rollback.
- **`mining.mjs`**: Incrementally scans local Copilot session history using per-session `turnOffset` and `lastTimestamp` watermarks in `~/.copilot/evo/mine-state.json`, filters runtime prompt metadata, extracts workflow and error-recovery cues, validates strict `user` vs. `repository` scope boundaries, builds `copilot memories import` JSONL v1 payloads, and runs dry-run or confirmed imports with partial-failure tracking and non-silent CLI-unavailability reporting.
- **`graduation.mjs`**: Implements two graduation paths—Path 4a (`planUserGraduation` / `applyUserGraduation`) for promoting proven `user` memories into `~/.copilot/copilot-instructions.md`, `~/.copilot/instructions/*.instructions.md`, or `~/.copilot/skills/*/SKILL.md` after duplicate and managed-shared conflict checks, and Path 4b (`planRepoGraduation` / `applyRepoGraduation` / `refreshRepoGraduationPrStatus`) for graduating repository memories or shared items into `.github/` or `AGENTS.md` pull requests that remain `pending` until merged.
- **`sanitize.mjs`**: Provides pattern redaction (`redactString`), active leak scanning (`fullLeakCheck` including live secret environment variables and RFC-1918 IPs), safe validation command filtering, and public evidence URL normalization.
- **`canvas-server.mjs` & `canvas-ui/`**: Serves the two-view (**Memories** and **Shared**) side-panel UI over a loopback HTTP + SSE server with live `fs.watch` updates and dedicated-session launch bridges for mining and repository graduation.

## Session Hooks

- **`onSessionStart`**: Tracks the active working directory and triggers a non-blocking, 5-minute throttled inbound `syncSharedGuidance` pull from the connected private shared repository into Evo-managed `~/.copilot/` paths.
- **`onPostToolUse`**: Records confirmed `store_memory` saves in the current turn via `turnMemoryTracker` without mutating or intercepting Copilot's native memory flow.
- **`session.idle`**: Flushes any confirmed `store_memory` saves from the finished turn into a single grouped, non-blocking `session.log` notice and notifies open Canvas dashboards via SSE.

## Loopback Canvas Server (`canvas-server.mjs`)

The **Copilot Evo** side panel (`evo-dashboard`) runs on an ephemeral loopback HTTP server bound exclusively to `127.0.0.1:0` with:

- Strict `Host` and `Origin` validation on every request, permitting cross-site `GET`/`HEAD` asset loads for embedded WebViews while blocking cross-site `POST` mutations.
- Per-process 256-bit `X-Evo-Token` validation (`timingSafeEqual`) required on all `POST /api/*` endpoints.
- Strict Content Security Policy (`default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'`) with zero inline scripts or inline event handlers.
- Path-traversal protection (`safeUiFilePath`), `no-store`/`nosniff`/`no-referrer` headers, 15-second idle teardown delay for seamless close/reopen port reuse, and Server-Sent Events (`/api/events`) backed by `fs.watch` on `~/.copilot/evo/`.
