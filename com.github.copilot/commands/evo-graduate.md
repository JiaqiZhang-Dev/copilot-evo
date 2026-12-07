---
description: Graduate a proven Copilot memory or shared guidance item into ~/.copilot/ (personal) or a target repository's .github/ assets via PR.
---

# Graduate Guidance (`/evo-graduate`)

Promote proven Copilot memories or shared guidance into native Copilot instructions or skills, preserving strict scope boundaries and requiring confirmation before writing.

## Steps

1. **Gather candidates and open proposals**: Call `evo_status`, `evo_memories({ "scope": "all", "limit": 25 })`, and `evo_graduate({ "action": "list" })` in parallel.
   - Highlight any open AI graduation/revision proposals from `evo_status` (`proposals.items`) first.
2. **Select target and graduation path**:
   - If the user did not specify an item, call `ask_user` to pick a candidate memory (or shared guidance item) and confirm the graduation path:
     - **Path 4a (`local-user`)**: Graduate a `user`-scoped memory directly into `~/.copilot/` (`~/.copilot/instructions/<slug>.instructions.md` for topic/tool-specific rules, `~/.copilot/copilot-instructions.md` for short always-on preferences, or `~/.copilot/skills/<slug>/SKILL.md` for multi-step workflows).
     - **Path 4b (`repository-pr`)**: Graduate a `repository`-scoped memory or shared guidance item into the target repository's `.github/` assets (`copilot-instructions.md`, `.github/instructions/*.instructions.md`, `.github/skills/<name>/SKILL.md`, `AGENTS.md`, or `.github/prompts/*.prompt.md`) on a new branch for a pull request.
   - **Dedicated-session gate for Path 4b**: Do not run Path 4b branch/file mutations inline during active coding. If this conversation is not already a dedicated graduation session in the target repository checkout, launch a dedicated session via `create_session` (when available) or give the user a ready-to-run handoff prompt to open in a new session in that repository checkout and stop here.
3. **Plan and inspect duplicates/conflicts**:
   - Call `evo_graduate({ "action": "plan", "path": "local-user" | "repository-pr", ... })` and also inspect existing files in `~/.copilot/` or the target repo's `.github/` (plus synced shared guidance) to avoid semantic duplicates or conflicts.
   - Rewrite the memory into a concise, imperative instruction rather than copying meta-commentary.
4. **Review and confirm**: Present the exact target file path, proposed content/diff, and any detected overlaps, then call `ask_user` for explicit confirmation.
5. **Apply and record**:
   - **Path 4a (`local-user`)**: After confirmation, always call `evo_graduate({ "action": "apply", "path": "local-user", "memoryId": "...", "targetType": "...", "content": "<complete final or merged file content>", "confirm": true })` (even when merging into an existing file such as `~/.copilot/copilot-instructions.md`) so the graduation record is persisted and any open AI proposal is cleared.
   - **Path 4b (`repository-pr`)**: After confirmation, create a new branch in the target repository checkout, call `evo_graduate({ "action": "apply", "path": "repository-pr", ..., "branch": "...", "content": "...", "confirm": true })` to write the file and create the `pending` graduation record, run relevant checks, commit, push, open a pull request, and attach the PR URL via `evo_graduate({ "action": "update_status", "graduationId": "...", "prUrl": "...", "prState": "open" })` (status stays `pending` until the PR is merged).
