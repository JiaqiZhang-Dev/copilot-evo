---
name: copilot-evo
description: Use copilot-evo to observe GitHub Copilot Memory, sync private Git team guidance into managed ~/.copilot/ paths, mine local sessions into Copilot Memory, and graduate proven memories into deterministic ~/.copilot/ or repository .github/ customizations.
metadata:
  version: "0.27.1"
---

# Copilot Evo

Copilot Evo complements native GitHub Copilot loading across three tiers without maintaining a parallel personal experience store or custom recall engine:

1. **GitHub Copilot Memory (Tier 1)**: Native personal preferences (`user`) and day-to-day repository facts (`repository`) managed by Copilot. Use `evo_memories` for a read-only local observation reconstructed from session logs (including locally observed `vote_memory` counts), and direct users to personal GitHub Copilot Memory settings (`https://github.com/settings/copilot/memory`) or repository Copilot Memory settings (`https://github.com/<owner>/<repo>/settings/copilot/memory`) for authoritative inventory and deletion.
2. **Private Shared Guidance (Tier 2)**: Team-curated Markdown instructions and skills stored in a private Git repository and synced passively into Evo-managed paths (`~/.copilot/instructions/evo-shared/` and manifest-tracked `~/.copilot/skills/<name>/`) so Copilot loads them natively without overwriting user-authored files. Use `evo_shared_sync` to connect or sync, `evo_shared_guidance` to list, copy-and-sanitize (`action: "draft"`), publish, update, or remove items, and `evo_vote_shared` to record local upvotes or downvotes without mutating synced Markdown.
3. **Reviewed Repository Guidance (Tier 3)**: Durable repository-wide conventions graduated into target repository `.github/` files (`copilot-instructions.md`, `AGENTS.md`, `.github/instructions/*.instructions.md`, `.github/prompts/*.prompt.md`, `.github/skills/*/SKILL.md`) via pull requests.

## Core Workflows

1. **Share a sanitized copy with the team (`evo_shared_guidance`)**: Sharing is always non-destructive—it never modifies or deletes the original Copilot Memory entry. Call `evo_shared_guidance({ action: "draft", memoryId, artifactType })` choosing among `path-scoped-instruction` (preferred for file-pattern rules), `always-on-instruction` (only for concise universal rules), `cross-repo-skill` (multi-step workflows), or `repo-targeted-skill` (`SKILL.md` plus `references/<topic>.md` for private team guidance targeting a specific repository). Show the sanitized draft and any redaction or leak warnings to the user, ask for explicit confirmation via `ask_user`, and only call `publish`, `update`, or `remove` with `confirm: true` after approval.
2. **Mine local session history (`evo_mine_history`)**: Run session mining in a dedicated session rather than interrupting active coding work. Call `evo_mine_history({ action: "scan" })` (passing optional `days`, `repo`, or `query` when specified, and paginating with `offset: nextOffset` while `hasMore` is `true` so all matching sessions are covered) to read only new turns and checkpoints since each session's local watermark in `~/.copilot/evo/mine-state.json`. Distill concise, durable candidates while enforcing strict scope boundaries (`user` for cross-repository preferences without a repository field; `repository` with an explicit `owner/repo` for repository-specific facts). Ask the user via `ask_user` which candidates to import via `evo_mine_history({ action: "import", candidates, confirm: true })` (optionally previewing with `dryRun: true`) or share with the team, and mark reviewed sessions mined via `evo_mine_history({ action: "mark_mined", watermarks })`. If `copilot memories import` is unavailable, report that clearly instead of writing to an alternative store.
3. **Graduate proven memories (`evo_graduate`)**:
   - **Local personal graduation (`path: "local-user"`)**: For proven `user` memories, call `evo_graduate({ path: "local-user", action: "plan", memoryId, targetType })` to inspect existing `~/.copilot/` files for duplicates and managed-shared conflicts, confirm with the user, then apply with `confirm: true`.
   - **Repository PR graduation (`path: "repository-pr"`)**: Run in a dedicated session in the target repository checkout. Inspect `.github/` and `AGENTS.md` via `evo_graduate({ path: "repository-pr", action: "plan", ... })`, confirm with the user, create a new branch, apply the write via `action: "apply", confirm: true`, run checks, commit, push, open a PR, and attach the PR URL via `action: "update_status"`. Keep open or draft PRs `pending` until merged (refresh state with `action: "refresh_pr"`).
4. **Dashboard, CLI commands & configuration (`/evo-canvas`, `/evo-list`, `/evo-mine`, `/evo-sync`, `/evo-share`, `/evo-graduate`, `/evo-config`, `/evo-status`)**: Open the side-panel **Memories**, **Local**, **Shared**, and **Events** dashboard via `open_canvas({ canvasId: "evo-dashboard", instanceId: "copilot-evo-dashboard", input: {} })` in Copilot App, or use the CLI slash commands and `evo_config` / `evo_status` for full chat-based management of proactive capture mode, observed memories, personal `~/.copilot/` local guidance, shared repo sync, sharing, mining, and graduation.

## Privacy & Consent Rules

- Passive inbound sync reads from the connected private shared Git repo into Evo-managed `~/.copilot/` paths only. Outbound writes (`publish`, `update`, `remove`, `import`, and graduation writes/PRs) always require explicit user confirmation.
- Never include tokens, passwords, private keys, internal IPs, emails, or personal filesystem paths in shared guidance. `evo_shared_guidance` redacts patterns and blocks publishing if leaks remain.
- Keep `~/.copilot/evo/mine-state.json`, `shared-config.json`, `shared-manifest.json`, `shared-usage.json`, `capture-config.json`, `graduations.json`, `proposals.json`, `activity-log.json`, `cloud-memories.json`, and `update-check.json` strictly local; never commit them to the shared repository.

