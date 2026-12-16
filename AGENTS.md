# AGENTS.md

Instructions for coding agents working on `copilot-evo`, a zero-dependency Node.js (`>= 18.0.0`, ES modules) GitHub Copilot plugin built on `@github/copilot-sdk/extension` and a loopback Canvas dashboard.

## Authoritative references

- [Design specification](docs/design.md) — product design, experience tiers, end-to-end user workflows, privacy boundaries, and platform dependencies. Treat this as the source of truth for feature design and behavior.
- [Architecture](docs/architecture.md) — runtime hooks, native-loading module layout, and Canvas server design.
- [Privacy and sync](docs/privacy-and-sync.md) — redaction, leak scanning, managed `~/.copilot/` sync isolation, and consent boundaries.
- [Contributing](CONTRIBUTING.md) — development setup and contribution guidelines.

## Repository layout

- `plugin.json`, `package.json` — plugin manifest, Node engine constraint, and version metadata.
- `com.github.copilot/extensions/copilot-evo/extension.mjs` — Copilot SDK hooks (`onSessionStart`, `onUserPromptSubmitted`, `onPostToolUseFailure`, `onPostToolUse`, `onAgentStop`, `onSessionEnd`), eight tools (`evo_memories`, `evo_shared_sync`, `evo_shared_guidance`, `evo_vote_shared`, `evo_mine_history`, `evo_graduate`, `evo_config`, `evo_status`), `session.idle` grouped memory cue, and Canvas registration.
- `com.github.copilot/extensions/copilot-evo/common.mjs` — shared path helpers, JSON/YAML/frontmatter parsers, safe path containment, `runExecFile`, and repo slug detection.
- `com.github.copilot/extensions/copilot-evo/memory-observer.mjs` — read-only Copilot Memory observer syncing live user and known repository memories from `api.githubcopilot.com` (`~/.copilot/evo/cloud-memories.json`) with deletion reconciliation and local session-log enrichment (`system.message`/`user.message` `<memories>` snapshots, confirmed `store_memory` saves, and locally observed `vote_memory` tallies), plus per-turn cue tracker.
- `com.github.copilot/extensions/copilot-evo/memory-capture.mjs` — configurable proactive memory capture modes (`passive` / `balanced` / `aggressive`), session-start guidance, correction and failure-recovery nudges, and guarded end-of-task reflection.
- `com.github.copilot/extensions/copilot-evo/local-assets.mjs` — personal `~/.copilot/` instruction and skill discovery (excluding Evo-managed synced shared skills), symlink-safe deletion, and chronological event aggregation.
- `com.github.copilot/extensions/copilot-evo/shared-guidance.mjs` — private Git shared guidance repository connect/sync, Evo-managed `~/.copilot/` reconciliation, local per-ID usage/vote tracking (`shared-usage.json`), copy-and-sanitize draft builder across four artifact formats, and confirmed publish/update/remove with rollback.
- `com.github.copilot/extensions/copilot-evo/mining.mjs` — incremental local session-history scanner with per-session watermarks (`~/.copilot/evo/mine-state.json`) and `copilot memories import` JSONL v1 runner.
- `com.github.copilot/extensions/copilot-evo/graduation.mjs` — dual graduation engine for Path 4a (`user` memory to `~/.copilot/`) and Path 4b (`repository` memory or shared guidance to target repo `.github/` PRs kept `pending` until merged), vote-triggered AI proposals (`proposals.json`), and dedicated-session prompt builders.
- `com.github.copilot/extensions/copilot-evo/sanitize.mjs` — redaction, leak scanning, validation command allowlist, and evidence URL normalization.
- `com.github.copilot/extensions/copilot-evo/update-check.mjs` — cached read-only GitHub version checks (`~/.copilot/evo/update-check.json`).
- `com.github.copilot/extensions/copilot-evo/canvas-server.mjs` — loopback HTTP and SSE server powering the four-tab Canvas dashboard with live `fs.watch` updates on `~/.copilot/evo/` and `~/.copilot/session-state/`.
- `com.github.copilot/extensions/copilot-evo/canvas-ui/` — static browser UI (`index.html`, `app.js`, `app.css`) with **Memories**, **Local**, **Shared**, and **Events** views.
- `com.github.copilot/commands/` — slash command prompt definitions (`/evo-canvas`, `/evo-list`, `/evo-sync`, `/evo-share`, `/evo-graduate`, `/evo-mine`, `/evo-config`, `/evo-status`).
- `skills/copilot-evo/SKILL.md` — bundled agent skill instructions.
- `test/` — isolated `node:test` suites (`memory-observer.test.mjs`, `memory-capture.test.mjs`, `shared-guidance.test.mjs`, `mining.test.mjs`, `graduation.test.mjs`, `sanitize.test.mjs`, `update-check.test.mjs`, `canvas-server.test.mjs`).
- `docs/` — design specification, architecture docs, privacy docs, and SVG/PNG diagrams (`docs/images/`).

## Product and architecture invariants

Follow `docs/design.md` when designing or extending features:

- **Respect the three native-loading tiers:** (1) native GitHub Copilot Memory for personal preferences and day-to-day repository facts, (2) a private Git-backed shared guidance repository synced into Evo-managed `~/.copilot/` paths (`~/.copilot/instructions/evo-shared/` and manifest-tracked `~/.copilot/skills/<name>/`) so Copilot loads team guidance natively without overwriting user-authored files, and (3) reviewed repository `.github/` guidance graduated via pull requests. Never introduce a parallel personal experience store or custom prompt-time recall engine.
- **Treat Copilot Memory as read-only:** Sync live user (and active repository) memories read-only from GitHub Copilot Memory (`api.githubcopilot.com`, cached in `~/.copilot/evo/cloud-memories.json` with offline fallback) and enrich them from local session logs (`~/.copilot/session-state/*/events.jsonl`) with explicit caveats and links to GitHub's memory settings. Write to Copilot Memory only through explicit user-approved `copilot memories import`.
- **Separate passive inbound sync from explicit outbound writes:** Inbound sync from the connected shared Git repository into Evo-managed `~/.copilot/` paths runs passively (throttled on `onSessionStart` and manually via Sync). Publishing, editing, or removing shared guidance, importing to Copilot Memory, writing local `~/.copilot/` graduations, and opening repository graduation PRs always require explicit user confirmation (`confirm: true`).
- **Keep sharing non-destructive:** Sharing creates and sanitizes an editable copy without modifying or deleting original Copilot Memory entries.
- **Isolate mining and graduation in dedicated sessions:** Run session-history mining and repository graduation in new dedicated sessions rather than active work sessions. Store mining watermarks (`sessionId`, `lastTimestamp`, `turnOffset`, `importedExternalIds`) strictly locally and never sync them to Git. Keep open or draft graduation pull requests `pending` until merged.
- **Report platform limitations honestly:** Never silently fall back to an alternative store or silently change scope when a platform capability or CLI command (`copilot memories import`, `gh`) is unavailable.
- **Keep users passive:** Prefer automatic detection (such as `my-repos` active repository discovery via `collectKnownRepositories`) and non-intrusive cues over requiring manual memory management.
- **Copilot CLI + Desktop Canvas parity:** Expose every new feature, configuration option, and status field in both the Canvas UI (`canvas-server.mjs`, `canvas-ui/`) and Copilot CLI (`evo_*` tools in `extension.mjs` and `/evo-*` commands).
- **`ask_user` option ordering:** Place the safe/default choice first when setting a `default` (such as `keep` before `refine`), and omit `default` when no option should be pre-selected.

## Commands and verification

No build step or external npm install is required. Run the narrowest check covering your change, then run the full test suite before finishing:

```bash
node --check com.github.copilot/extensions/copilot-evo/common.mjs
node --check com.github.copilot/extensions/copilot-evo/sanitize.mjs
node --check com.github.copilot/extensions/copilot-evo/memory-observer.mjs
node --check com.github.copilot/extensions/copilot-evo/memory-capture.mjs
node --check com.github.copilot/extensions/copilot-evo/local-assets.mjs
node --check com.github.copilot/extensions/copilot-evo/shared-guidance.mjs
node --check com.github.copilot/extensions/copilot-evo/mining.mjs
node --check com.github.copilot/extensions/copilot-evo/graduation.mjs
node --check com.github.copilot/extensions/copilot-evo/update-check.mjs
node --check com.github.copilot/extensions/copilot-evo/canvas-server.mjs
node --check com.github.copilot/extensions/copilot-evo/extension.mjs
node --check com.github.copilot/extensions/copilot-evo/canvas-ui/app.js
npm test
```

- Isolate all test state in temporary directories (`os.tmpdir()`) using explicit `copilotHome`, `evoHome`, and `sessionStateDir` options or `COPILOT_EVO_HOME`; never read or mutate the developer's real `~/.copilot/` directory in tests.
- Add focused regression tests in `test/` for any new or changed observer, shared sync, sanitization, mining, graduation, or Canvas server behavior.

## Security, privacy, and Canvas guardrails

- **Zero external runtime dependencies:** Use only Node.js built-ins (`node:*`) and `@github/copilot-sdk/extension` supplied by the Copilot host. Do not add third-party dependencies to `package.json` without explicit approval.
- **Preserve sanitization and leak checks:** Never weaken `redactString`, `fullLeakCheck`, environment-variable secret detection, `isValidationCommandAllowed`, or `normalizeEvidenceLink` in `sanitize.mjs`. Cover any sanitization change with regression tests in `test/sanitize.test.mjs`.
- **Zero PII in `usage/<login>.json`:** Store only `{ recalls, upvotes, downvotes, lastUsedAt }` keyed by experience ID and opaque `deviceId`—never `sessionId`, `sessionName`, `repository`, or `reason`.
- **Dangling symlink & lock safety:** Always call `isSymlinkSafe(p)` directly without gating on `fs.existsSync(p)`, and guard shared repository mutations inside `withRepoLock`.
- **Keep Canvas loopback-only and authenticated:** Bind `canvas-server.mjs` strictly to `127.0.0.1`, validate mutation tokens with `timingSafeEqual`, enforce `safeUiFilePath` path-traversal protection and `no-store`/`nosniff`/`no-referrer` security headers, enforce strict CSP (`script-src 'self'` with zero inline scripts or inline handlers), and block cross-site mutating requests.
- **Stay cross-platform:** Support both Windows and POSIX environments; build paths with `node:path` and `os.homedir()`, and invoke `git`/`gh`/`copilot` via `execFile` / `execFileSync` argument arrays instead of shell string interpolation.

## Coding, release, and documentation conventions

- **Match existing patterns:** Inspect sibling helpers, tests, and Canvas endpoints before adding new code rather than introducing one-off abstractions.
- **Keep comments short and purposeful:** Add brief comments only where intent or invariants are non-obvious.
- **Keep versions synchronized:** Bump `version` in `package.json`, `plugin.json`, `skills/copilot-evo/SKILL.md`, and `EXTENSION_VERSION` in `com.github.copilot/extensions/copilot-evo/extension.mjs`, and update `CHANGELOG.md` on feature or fix PRs.
- **Reload after plugin edits:** When testing changes against a running Copilot instance, reload extensions after modifying files under `com.github.copilot/` so the runtime picks them up.
- **Markdown style:** Write documentation as the current state in present tense without narrating intermediate history, and keep paragraphs and list items on single unwrapped lines with no hard line breaks.
- **Commit messages:** Use conventional commit prefixes (`feat:`, `fix:`, `docs:`, `chore:`, `test:`).
