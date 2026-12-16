# Changelog

All notable changes to `copilot-evo` are documented in this file.

## [0.29.1] - 2026-12-16

### Changed
- **Automatic anonymized team usage sync (`shared-guidance.mjs`, `canvas-server.mjs`, `extension.mjs`)**: Removed the `publishUsage` / `shareUsage` flag so `usage/<login>.json` (zero PII) is always synced automatically when connected to a shared team repository.
- **CLI `/evo-sync` & skill metadata (`com.github.copilot/commands/evo-sync.md`, `skills/copilot-evo/SKILL.md`)**: Documented `action: "configure"` for selective repository sync and synchronized skill version metadata.

## [0.29.0] - 2026-12-16

### Added
- **Selective repository sync (`shared-guidance.mjs`, `canvas-server.mjs`, `extension.mjs`, `canvas-ui/`)**: Defaulted `syncScope` to `my-repos` so cross-repo guidance and skills for repositories detected in your local Copilot sessions (`collectKnownRepositories`) sync automatically, with `subscribedRepos` and `excludedRepos` opt-out controls in both the Canvas repository modal and `evo_shared_sync` (`action: "configure"`).
- **`Shared` status & filter chip (`graduation.mjs`, `canvas-server.mjs`, `extension.mjs`, `canvas-ui/app.js`)**: Recorded `shared` status in `graduations.json` when memories are shared to the team repository, with a dedicated `Shared` filter chip and prioritized chip ordering (`Ready to graduate`, `Needs review`, `Downvoted`, `Graduated`, `Shared`, `Voted`).

### Changed
- **Post-save prompt UX (`memory-capture.mjs`)**: Placed `No, keep as saved` first in the `optimize_memory` prompt and hinted `repo-targeted-skill` + `targetRepo` from the active session's repository when sharing in chat.

## [0.28.0] - 2026-12-15

### Added
- **Per-user team usage aggregation (`shared-guidance.mjs`, `extension.mjs`, `canvas-server.mjs`, `canvas-ui/app.js`)**: Added opt-in `usage/<login>.json` sync with per-device counters (`devices[deviceId]`), interprocess repo locking, and team vote/recall breakdowns in the Shared detail view without exposing session names, IDs, repositories, or reasons.

### Changed
- **Default `Newest` sort & hourly update checks (`canvas-ui/`, `update-check.mjs`)**: Defaulted **Memories**, **Local**, and **Shared** tabs to `Newest` sort, fixed `Graduation history` detail-box whitespace formatting, and shortened the plugin update check TTL from 24 hours to 1 hour.

## [0.27.1] - 2026-12-11

### Fixed
- **Cloud recency ordering for `Newest` and `Highest score` sorts (`memory-observer.mjs`, `canvas-ui/app.js`)**: Preserved GitHub `/recent` response order as `cloudRank` (`0` = newest) on reconciled cloud memories, detected recency reordering during cloud syncs, and used `cloudRank` in `observeCopilotMemories` and Canvas `Newest` / `Highest score` sorting so cloud memories with identical initial sync timestamps sort by recency instead of falling back to A–Z subject order.

## [0.27.0] - 2026-12-11

### Added
- **Multi-repository cloud memory sync (`memory-observer.mjs`, `canvas-server.mjs`, `extension.mjs`, `canvas-ui/app.js`)**: Discovers known local repositories (`collectKnownRepositories` across the active repo, cached cloud repos, `mine-state.json`, and recent `session-state/*/workspace.yaml` files, up to 20 repos) and syncs them concurrently (concurrency 4, 60-second TTL, 5-minute per-repo failure backoff), plus on-demand syncing via `/api/state?repo=<owner/repo>` when filtering to a repository in the Canvas UI.
- **Immediate post-import cloud sync (`extension.mjs`)**: Force-syncs cloud memories for all repositories imported via `evo_mine_history({ action: "import" })` (including partial imports) before broadcasting `memories_imported`, so newly mined repository memories appear immediately in the Canvas dashboard.

### Fixed
- **Refresh updated cloud `reason` text (`memory-observer.mjs`)**: Allows non-empty cloud `reason` values to update existing reconciled memory records instead of keeping older local text.

## [0.26.1] - 2026-12-11

### Fixed
- **Pruned soft-deleted `/user/recent` user memories (`memory-observer.mjs`)**: Cross-checks cloud user memories against the newest uncapped local `<memories>` user snapshot (`< 20` items) so memories deleted in GitHub Copilot Memory settings that `/user/recent` still returns are pruned automatically while newer cloud or local saves remain visible.

## [0.26.0] - 2026-12-11

### Changed
- **Memories default sort**: Changed the default sort order on the `Memories` tab back to `Highest score` (`score`) instead of `Newest`.

### Fixed
- **Cloud memory cache concurrency & reconciliation (`memory-observer.mjs`)**: Serialized `syncCloudMemories` cache read/modify/write cycles per `evoHome` (including forced refreshes and concurrent repository syncs), persisted `fetchedAt`/`limit` on unchanged successful syncs so reconciliation advances cleanly, preserved local `<memories>` observations newer than cached `fetchedAt` during offline fallback/backoff, and matched local `vote_memory` calls against cloud-only memories after cloud reconciliation.
- **Non-recursive `session-state` watcher fallback (`canvas-server.mjs`)**: Added per-session subdirectory watchers (automatically synced as session folders are added or removed, and closed on shutdown) when recursive `fs.watch` is unavailable, while keeping `cloud-memories.json` observed so external syncs and timestamp-driven pruning notify open Canvas panels immediately.

## [0.25.0] - 2026-12-11

### Added
- **Live cloud memory sync (`memory-observer.mjs`)**: Syncs live user (and active repository) memories read-only from GitHub Copilot's cloud memory service (`api.githubcopilot.com/agents/swe/internal/memory/v0/`, cached locally in `~/.copilot/evo/cloud-memories.json` with a 60-second TTL, 5-minute failure backoff, and graceful offline fallback) so memories created in cloud or remote sessions appear immediately without waiting for local session snapshots.
- **Live `session-state` file watcher (`canvas-server.mjs`)**: Watches `~/.copilot/session-state/` for `events.jsonl`, `workspace.yaml`, and new session folder updates (using recursive watching with non-recursive fallback) and pushes debounced SSE `session_state_change` updates to open Canvas panels.

### Fixed
- **Pruned deleted memories during cloud reconciliation**: Removes stale local-log memories deleted on GitHub.com when reconciled against an uncapped cloud memory response while preserving local vote counts, session history, and brand-new local `store_memory` saves created after the last cloud sync.
- **Parsed `user.message` `<memories>` snapshots**: Extracts `<memories>` XML blocks injected in `user.message` `data.transformedContent` in addition to `system.message` `data.content`.

## [0.24.0] - 2026-12-09

### Added
- **Built-in plugin update check (`update-check.mjs`)**: Added cached (24-hour TTL in `~/.copilot/evo/update-check.json`) read-only GitHub version checks surfaced in the Canvas header menu and `evo_status`, with dismissal support (`#19`).
- **Post-save next-step & optimize prompt**: Added a once-per-turn `ask_user` prompt after `store_memory` saves in `Balanced` and `Aggressive` modes to **Share with team**, **Graduate to local/repo**, or **Handle later** (with optional wording/scope refinement), automatically staging a dashboard proposal when deferred and isolating repository PR graduation in a new dedicated session (`#23`, `#24`, `#25`, `#29`).
- **Direct async Share flow & standalone shared drafts**: Added background share publishing and standalone shared guidance drafting in the Canvas dashboard, plus a `Synced` filter chip on the **Events** tab (`#21`, `#29`).
- **CodeQL analysis workflow**: Added `.github/workflows/codeql.yml` for automated code scanning (`#28`).

### Changed
- **Aligned capture mode labels**: Renamed UI, `evo_config`, `/evo-config`, and documentation capture mode labels from `Default` / `Active` / `Max` to `Passive` / `Balanced (Default)` / `Aggressive` to match `DEFAULT_CAPTURE_MODE = "balanced"` (`#29`).
- **Simplified Mine menu & uncapped session scanning**: Replaced fixed `7` / `30` day Mine menu options with **Mine now** across all unmined sessions and removed the artificial mining session count cap (`#18`).
- **Streamlined Local tab & removed dead Canvas UI**: Removed the redundant top-bar **Edit in Copilot** button on the **Local** tab in favor of the inline hint input, and removed unreachable `modal-user-grad` / `renderEventDetail` UI code and unused `sharedConfig.branch` plumbing (`#20`, `#29`).
- **Updated documentation & branding**: Documented Copilot CLI experimental mode prerequisites, aligned `README.md`, `docs/`, `SECURITY.md`, `AGENTS.md`, `CONTRIBUTING.md`, and `SKILL.md` with current modules and storage paths, and refined the interwoven double-helix logo SVG (`#15`, `#17`, `#26`, `#29`).

### Fixed
- **Citation normalization & target inference**: Normalized string `citations` before inferring `applyTo` globs and recommended share/graduation targets in `graduation.mjs`, `shared-guidance.mjs`, and Canvas clarity scoring (`#29`).
- **Events timeline & mining watermark persistence**: Aligned `collectRecentEvents` with persisted graduation (`appliedAt`, `targetRelativePath`, `sourceId`) and `mine-state.json` (`minedAt`, `turnOffset`, `repository`) fields, preserved `repository` across mining watermarks, and fixed real vote timestamps and sync counts (`#21`, `#29`).
- **Sanitization, managed-skill safety, & prompts**: Expanded Windows user-home path redaction and leak scanning to lowercase drive letters and forward slashes, matched Evo-managed shared skills case-insensitively during local graduation, included the mining workflow prompt in scheduled mining instructions, preserved `references/*.md` on content overrides for repo-targeted skills, and fixed the Canvas launch modal repo label (`#14`, `#22`, `#29`).

## [0.23.0] - 2026-12-08

### Added
- **Copilot CLI slash commands**: Added `/evo-sync`, `/evo-share`, `/evo-graduate`, and `/evo-config` so Copilot CLI users have full parity with the Desktop App Canvas for syncing private shared guidance, sharing sanitized memories or local `~/.copilot/` files, graduating proven guidance, and configuring proactive capture mode.
- **`evo_config` tool**: Added a local configuration tool to inspect and update proactive memory capture mode (`passive` / Default, `balanced` / Active, `aggressive` / Max) and inspect shared guidance repo settings from chat or CLI, broadcasting updates to any open Canvas.

### Changed
- **Upgraded `/evo-list` & `evo_status`**: Enriched `evo_status` with personal `~/.copilot/` local assets (`localAssets`), open AI proposals (`proposals`), and current proactive capture mode (`capture`), and updated `/evo-list` and `/evo-status` to surface them in chat.

## [0.22.1] - 2026-12-07

### Changed
- **Memories default sort**: Changed the default sort order on the `Memories` tab from `Highest score` to `Newest` so recently recorded memories appear at the top.

### Fixed
- **Repository memory GitHub settings link**: Pointed **Delete on GitHub** (and the top **Manage on GitHub** link when filtered to a specific repository) to `https://github.com/<owner>/<repo>/settings/copilot/memory` for repository-scoped memories instead of the personal user memory settings page.

## [0.22.0] - 2026-12-07

### Added
- **Local tab in Copilot Evo Canvas**: Added a `Local` tab showing personal `~/.copilot/` instructions (`copilot-instructions.md`, `instructions/*.md`) and skills (`skills/*/SKILL.md` with `references/*.md`), automatically excluding Evo-managed synced Shared items so Local and Shared stay cleanly separated. Includes `All` / `Instructions` / `Skills` filters, search, sorting, rendered Markdown preview, **Edit in Copilot** (plus inline hint bar), **Share with team**, and confirmation-gated **Delete**.

## [0.21.2] - 2026-12-07

### Changed
- **PR review & coupled-file memory capture cues**: Updated `SESSION_START_MEMORY_GUIDANCE` and `AGENT_STOP_REFLECTION_PROMPT` to explicitly check PR review comments/nits, missed coupled files (such as lockfiles, manifests, env/config tags, and docs), and gaps in existing skills or instructions when deciding whether to call `store_memory`.

## [0.21.1] - 2026-12-04

### Changed
- **Proactive `vote_memory` guidance at session start**: Added a concise `vote_memory` reminder to `SESSION_START_MEMORY_GUIDANCE` so Copilot actively upvotes verified/helpful recalled memories and downvotes outdated or incorrect ones without waiting to be asked.

## [0.21.0] - 2026-12-04

### Added
- **Vote-triggered AI proposals (`evo_graduate` `propose` / `dismiss_proposal`)**: Upvoting a memory via `vote_memory` prompts Copilot (without interrupting chat) to evaluate whether it should stay as a memory or graduate (`local-instruction`, `local-skill`, `repo-pr`, or `share`); downvoting prompts an `update` or `delete` proposal with an optional suggested fact. Proposals are stored strictly locally in `~/.copilot/evo/proposals.json`, preserve `dismissed` tombstones, and auto-clear once graduated or shared.
- **Dashboard proposal UX**: Replaced the fixed `3+ upvotes` rule for `Ready to graduate` with open AI graduation proposals, added a `Needs review` chip for downvote proposals, target hint pills on memory rows, Dismiss actions, and a dedicated **Update in Copilot** flow for downvoted memories.

### Changed
- **Cross-source deduplication in launch prompts**: Both **Graduate to local** and **Share with team** launch prompts now inspect related memories (`evo_memories`), local `~/.copilot/` assets, and synced team guidance (`evo_shared_guidance`) before proposing changes to avoid duplicates.

## [0.20.0] - 2026-12-01

### Changed
- **Native-loading three-tier architecture**: Replaced the parallel local experience store (`store.mjs`) and custom recall/GDI engine with native GitHub Copilot Memory observation (`memory-observer.mjs`), private Git-synced shared guidance under Evo-managed `~/.copilot/` paths (`shared-guidance.mjs`), incremental session-history mining via `copilot memories import` (`mining.mjs`), and dual graduation workflows (`graduation.mjs`).
- **Read-only Copilot Memory observer (`evo_memories`)**: Reconstructs observed `user` and `repository` memories from local `~/.copilot/session-state/*/events.jsonl` logs (`<memories>` snapshots, confirmed `store_memory` saves, and locally observed `vote_memory` tallies) with explicit caveats, links to GitHub Memory Settings, and a single grouped non-blocking `session.idle` cue after confirmed memory saves.
- **Managed shared guidance sync & non-destructive sharing (`evo_shared_sync`, `evo_shared_guidance`)**: Syncs private Git `instructions/*.instructions.md` into `~/.copilot/instructions/evo-shared/` and `skills/<name>/` into manifest-tracked `~/.copilot/skills/<name>/` without overwriting user-authored files; supports copy-and-sanitize sharing across four artifact types (`path-scoped-instruction`, `always-on-instruction`, `cross-repo-skill`, `repo-targeted-skill` with `references/*.md`), explicit confirmation gates, leak blocking, and push-failure rollback.
- **Incremental session mining (`evo_mine_history`)**: Tracks per-session `turnOffset` and `lastTimestamp` watermarks strictly locally in `~/.copilot/evo/mine-state.json`, enforces `user` vs. `repository` scope boundaries, and imports approved candidates via `copilot memories import` with dry-run support and non-silent CLI-unavailability reporting.
- **Dual graduation (`evo_graduate`)**: Supports Path 4a direct local graduation of `user` memories into `~/.copilot/` after duplicate and managed-shared conflict checks, and Path 4b dedicated-session graduation of `repository` memories or shared guidance into `.github/` pull requests tracked `pending` until merged.
- **Two-view Canvas dashboard (`evo-dashboard`)**: Rebuilt the side-panel UI around **Memories** and **Shared** views with interactive Share, Local Graduation, Shared Repo, Edit, and Remove modals, Mine dropdown, and strict CSP/token/origin hardening.

## [0.19.0] - 2026-11-30

### Changed
- **Score-driven, suitability-gated graduation**: Replaced redundant standalone recall/win-rate graduation thresholds with existing GDI Score Tier (`A`/`S`, `>= 65`) plus explicit proven confirmations (`successCount >= 2` or pinned), scoped strictly to `team`-validated repo experiences, excluding transient single-step `Fix` items from automatic suggestions.
- **Smarter target routing**: `Knowledge` recommends Markdown docs (`README.md` / `docs/*.md`), path-scoped `Rule` recommends `.github/instructions/*.instructions.md`, repo-wide `Rule` recommends `.github/copilot-instructions.md`, and repeatable multi-step/validated `Fix` playbooks recommend `.github/skills/*/SKILL.md`.
- **Quieter graduation workflow & `Keep in Evo` opt-out**: Removed the per-session `onSessionStart` graduation nag, added `keep_dynamic` / `allow_graduation` actions in `evo_manage_asset` and Canvas (`Keep in Evo` button), and updated the Canvas graduation prompt so Copilot evaluates suitability before proposing a PR or doc edit.

## [0.18.1] - 2026-11-30

### Added
- **Canvas `Mine` dropdown (`Mine now` / `Schedule automation`)**: Clicking `Mine` in Copilot Evo Canvas now opens a compact menu with `Mine now (last 7 days)` and `Schedule automation` (checks `list_workflows` first to avoid duplicates, or opens the prefilled `save_workflow` Automation editor dialog).

## [0.18.0] - 2026-11-30

### Added
- **Per-signal edge scoring & noisy-signal suppression**: Track local `(signal, experience)` recall/outcome edges in `~/.copilot/evo/signal-edges.json` using Laplace-smoothed `edgeScore = (successes + 1) / (successes + failures + 2)`. Automatically mute noisy edges (`attempts >= 2 && edgeScore < 0.2`, or `recalls >= 8 && successes === 0` for unpinned experiences) without silencing other valid signals on the same experience or explicit `evo_search` queries, boost high-confidence edges (`edgeScore >= 0.7`), expose per-signal edge stats in `evo_manage_asset({ action: "inspect" })` and `evo_status`, and prune edges on deletion.

## [0.17.0] - 2026-11-30

### Added
- **Markdown doc graduation (`targetType: "doc"`)**: Extended `evo_graduate` and `/api/assets/graduate-preview` / `/api/assets/graduate-apply` to preview and patch sections inside `README.md` or `docs/*.md` (with optional `section` heading matching that respects fenced code blocks, appends a new `## <section>` if missing, and includes verified reference links).

## [0.16.2] - 2026-11-30

### Changed
- **Remove fixed candidate count cap in `/evo-mine`**: Distill as many or as few candidates as clear the quality bar (including zero) instead of capping at 3-5.

## [0.16.1] - 2026-11-30

### Changed
- **Higher signal bar for Knowledge capture & `/evo-mine`**: Focus `Knowledge` capture and `/evo-mine` distillation on external platform/runtime quirks, cross-repo gotchas, non-obvious error fixes, and user workflow rules, skipping facts easily read from the repo's own code or schemas.

## [0.16.0] - 2026-11-30

### Added
- **Historical session mining (`/evo-mine` & `evo_mine_history`)**: Scan unmined local Copilot session checkpoints and high-signal turns (workflow cues, corrections, error→recovery pairs) across a time or repo window, deduplicate against existing experiences, confirm before saving locally, and track mined sessions in `~/.copilot/evo/mine-state.json`.
- **Canvas `Mine` button**: Launch `/evo-mine` directly from the Copilot Evo topbar (`POST /api/mine/request`).

### Changed
- **Lower live-turn nudge noise**: Removed the generic per-edit `[copilot-evo semantic check]` reminder in `onPostToolUse` so live turns only nudge on explicit workflow/rule cues, real error recoveries, or explicit corrections.
- **Clean Copilot Desktop message footers**: Strip untagged `This reference identifies this direct user message...` footers in `stripRuntimePromptMetadata()`.

## [0.15.6] - 2026-11-30

### Removed
- **Uncaptured turn banner on `session.idle`**: Removed the heuristic pending-capture queue and Canvas banner (`Extract with Copilot` / `Dismiss`) to eliminate false-positive noise from normal iterative edits.

## [0.15.5] - 2026-11-30

### Fixed
- **Strip Copilot Desktop runtime metadata from prompts**: Clean `[[PLAN]]`, `<copilot_tauri_workspace>`, `<current_datetime>`, `<canvas-context>`, and `<system_reminder>` blocks before cue/signal extraction and pending capture storage, and sanitize legacy truncated `pending-captures.json` entries on load so the Canvas banner shows readable session context and prompt/summary text.

## [0.15.4] - 2026-11-30

### Fixed
- **Canvas loading resilience**: Retry `/api/config` and `/api/state` fetches on startup, detect SSE disconnects, and display an actionable Retry / reopen banner instead of getting stuck on `Loading...`.
- **Canvas server stability**: Allow embedded WebView `GET` requests with `Sec-Fetch-Site: cross-site` while keeping `POST` mutations strictly guarded, add `/api/health`, log server errors, and delay idle HTTP server teardown (15s) so rapid panel close/reopen keeps the same port.

## [0.15.3] - 2026-11-27

### Added
- **Uncaptured turn detection on `session.idle`**: Automatically queues turns that involve cross-turn revisions, error recoveries, follow-up edits, or workflow cues without calling `evo_solidify` into a non-intrusive Canvas banner (`Extract with Copilot` / `Dismiss`), with no noisy chat prompts.
- **Refinement-aware revision check**: Cross-turn re-edit hooks now surface active recalled experience IDs so Copilot can refine an existing rule in place or save a new local rule.

### Fixed
- **PR & Markdown doc recall**: Extract `pull_request` / `pr_description` / `documentation` / `markdown` signals, recall relevant rules in `onPreToolUse` when creating PRs or editing `.md` files, and avoid auto-muting unvoted experiences.

## [0.15.2] - 2026-11-26

### Added
- **Path-scoped recall (`pathPatterns`)**: Support optional repo-relative glob patterns (e.g., `tools/sdk-ai-bots/**`) on experiences so auto-recall triggers only when matching files are active.
- **Session recall cooldown**: Skip re-injecting the exact same experience on consecutive prompt turns within the cooldown window (5 turns / 10 minutes).
- **Low-ROI auto-muting**: Automatically exclude unpinned experiences with high recalls (`recallCount >= 10`) and low helpfulness (`successCount <= 1`) from passive injection while keeping them searchable via `evo_search`.

## [0.15.1] - 2026-11-25

### Added
- **BM25 + synonym expansion recall**: Upgrade `selectAssets()` with BM25 scoring and domain synonym expansion (e.g., `pr` ↔ `pull_request`, `description` ↔ `summary`).
- **PR creation/edit recall**: Extract `pull_request` / `pr_description` signals and recall PR rules before `pull_request` or `gh pr create` / `gh pr edit` tool calls.
- **Copilot-driven graduation PRs**: Delegate **Graduate to Repo** to Copilot to inspect existing `.github/` instructions/skills, merge or draft a structured skill/instructions file, and open a PR with `evo_graduate` (`markOnly: true`).
- **Repo graduation checklist**: Show clear eligibility criteria (`Needs <repo> session`, `Helpful`, `Pass`, `Score`) with hover tooltips in the Canvas detail drawer.

### Fixed
- **Hidden follow-up detection**: Replace visible `onAgentStop` blocks with hidden `additionalContext` trajectory checks and track `gh pr edit` targets across turns.
- **Detail header layout**: Fix horizontal clipping for long experience titles/IDs and simplify score display while keeping the 4-metric breakdown bars.

## [0.15.0] - 2026-11-25

### Added
- **Experience Graduation**: Add `findGraduationCandidates`, `recommendGraduationTarget`, `renderGraduationArtifact`, `graduateAsset`, and the `evo_graduate` tool to graduate high-frequency repo-scoped experiences into `.github/` instructions or skills and suppress redundant recall once graduated.

## [0.14.9] - 2026-11-25

### Added
- **Trajectory follow-up detection**: Detect short follow-up edits across turns without relying only on hardcoded phrases.

## [0.14.0] - [0.14.8] - 2026-11-24

### Added
- **Decoupled private team repo**: Remove bundled team experiences from the plugin, add `configure` action to `evo_sync_repo`, and add the **Private Team Repository** modal in Canvas UI (`Connect Existing`, `Create Private Repo`, `Disconnect`).
- **Documentation & Quick Start**: Add 3-step Quick Start with screenshots, Before/After comparison table, and plugin logo.

### Fixed
- **Score preservation**: Preserve `successCount` and pending score deltas when updating or refining an experience in place.
- **Disconnect cleanup**: Remove synced team items from local store when disconnecting a team repo.
- **Canvas UX**: Fix modal input sizing, inline loading indicator, and GitHub repo URL normalization.
