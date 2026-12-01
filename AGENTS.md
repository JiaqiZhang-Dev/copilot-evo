# AGENTS.md

Instructions for coding agents working on `copilot-evo`, a zero-dependency Node.js (`>= 18.0.0`, ES modules) GitHub Copilot plugin built on `@github/copilot-sdk/extension` and a loopback Canvas dashboard.

## Authoritative references

- [Design specification](docs/design.md) — product design, experience tiers, end-to-end user workflows, privacy boundaries, and platform dependencies. Treat this as the source of truth for feature design and behavior.
- [Architecture](docs/architecture.md) — runtime hooks, storage model, and recall/scoring lifecycle.
- [Privacy and sync](docs/privacy-and-sync.md) — redaction, leak scanning, consent boundaries, and private Git team sync.
- [Contributing](CONTRIBUTING.md) — development setup and contribution guidelines.

## Repository layout

- `plugin.json`, `package.json` — plugin manifest, Node engine constraint, and version metadata.
- `com.github.copilot/extensions/copilot-evo/extension.mjs` — Copilot SDK hooks, tools, session lifecycle, and Canvas registration.
- `com.github.copilot/extensions/copilot-evo/store.mjs` — experience storage, recall/scoring, Git sync, session mining, and graduation logic.
- `com.github.copilot/extensions/copilot-evo/sanitize.mjs` — redaction, leak scanning, validation command allowlist, and evidence URL normalization.
- `com.github.copilot/extensions/copilot-evo/canvas-server.mjs` — loopback HTTP and SSE server powering the Canvas dashboard.
- `com.github.copilot/extensions/copilot-evo/canvas-ui/` — static browser UI (`index.html`, `app.js`, `app.css`).
- `com.github.copilot/commands/` — slash command prompt definitions (`/evo-canvas`, `/evo-list`, `/evo-mine`, `/evo-status`).
- `skills/copilot-evo/SKILL.md` — bundled agent skill instructions.
- `assets/experiences/` — bundled default assets; never commit personal or private team experiences here.
- `test/` — `node:test` suites (`sanitize.test.mjs`, `store.test.mjs`, `canvas-server.test.mjs`).
- `docs/` — design specification, architecture docs, privacy docs, and SVG/PNG diagrams (`docs/images/`).

## Product and architecture invariants

Follow `docs/design.md` when designing, implementing, or refactoring features:

- **Respect the three experience tiers:** (1) native GitHub Copilot Memory for personal preferences and day-to-day repository facts, (2) a private Git-backed team shared store for curated cross-repository and private team-only experiences, and (3) reviewed repository guidance (`README`, `docs`, Copilot instructions, and skills). Never introduce a parallel local personal experience store.
- **Treat Copilot Memory as read-only:** List observed personal and repository memories from local session logs (`~/.copilot/session-state/*/events.jsonl`) with explicit caveats and links to GitHub's memory settings. Write to Copilot Memory only through explicit user-approved `copilot memories import`.
- **Separate passive inbound recall from explicit outbound writes:** Recall from a connected team store is passive and uses strict repository scoping with a high relevance threshold. Sharing with the team (**Share with team**), importing to Copilot Memory, and proposing repository PRs always require explicit user approval.
- **Keep sharing non-destructive:** Sharing creates and sanitizes an editable copy without modifying or deleting original Copilot Memory entries.
- **Isolate mining and graduation in dedicated sessions:** Run session-history mining and repository graduation in new dedicated sessions rather than active work sessions. Store mining watermarks (session ID, timestamp, turn offset) strictly locally and never sync them to Git. Keep open or draft graduation pull requests pending until merged.
- **Report platform limitations honestly:** Never silently fall back to an alternative store or silently change scope when a platform capability or API is unavailable.

## Commands and verification

No build step or external npm install is required. Run the narrowest check covering your change, then run the full test suite before finishing:

```bash
node --check com.github.copilot/extensions/copilot-evo/extension.mjs
node --check com.github.copilot/extensions/copilot-evo/store.mjs
node --check com.github.copilot/extensions/copilot-evo/sanitize.mjs
node --check com.github.copilot/extensions/copilot-evo/canvas-server.mjs
node --check com.github.copilot/extensions/copilot-evo/canvas-ui/app.js
node --test test/sanitize.test.mjs
npm test
```

- Isolate all test state in temporary directories (`os.tmpdir()`) using the `evoHome` parameter or `COPILOT_EVO_HOME`; never read or mutate the developer's real `~/.copilot/evo/` or `~/.copilot/session-state/` directories in tests.
- Add focused regression tests in `test/` for any new or changed store, sanitization, mining, graduation, or Canvas server behavior.

## Security, privacy, and Canvas guardrails

- **Zero external runtime dependencies:** Use only Node.js built-ins (`node:*`) and `@github/copilot-sdk/extension` supplied by the Copilot host. Do not add third-party dependencies to `package.json` without explicit approval.
- **Preserve sanitization and leak checks:** Never weaken `redactString`, `fullLeakCheck`, environment-variable secret detection, `isValidationCommandAllowed`, or `normalizeEvidenceLink` in `sanitize.mjs`. Cover any sanitization change with regression tests in `test/sanitize.test.mjs`.
- **Keep Canvas loopback-only and authenticated:** Bind `canvas-server.mjs` strictly to `127.0.0.1`, validate mutation tokens with `timingSafeEqual`, enforce `safeUiFilePath` path-traversal protection and `no-store`/`nosniff`/`no-referrer` security headers, and block cross-site mutating requests.
- **Stay cross-platform:** Support both Windows and POSIX environments; build paths with `node:path` and `os.homedir()`, and invoke `git`/`gh` via `execFileSync` argument arrays instead of shell string interpolation.

## Coding, release, and documentation conventions

- **Match existing patterns:** Inspect sibling helpers, tests, and Canvas endpoints before adding new code rather than introducing one-off abstractions.
- **Keep comments short and purposeful:** Add brief comments only where intent or invariants are non-obvious.
- **Keep versions synchronized:** When cutting a release, update `package.json`, `plugin.json`, `EXTENSION_VERSION` in `com.github.copilot/extensions/copilot-evo/extension.mjs`, and `CHANGELOG.md` together.
- **Reload after plugin edits:** When testing changes against a running Copilot instance, reload extensions after modifying files under `com.github.copilot/` so the runtime picks them up.
- **Markdown style:** Write documentation as the current state in present tense without narrating intermediate history, and keep paragraphs and list items on single unwrapped lines with no hard line breaks.
- **Commit messages:** Use conventional commit prefixes (`feat:`, `fix:`, `docs:`, `chore:`, `test:`).
