---
description: Connect, create, sync, inspect conflicts, or disconnect the private shared guidance Git repository.
---

# Sync Shared Guidance (`/evo-sync`)

Manage the private Git repository used to share team-wide Copilot instructions and skills across machines.

## Steps

1. **Inspect current status**: Call `evo_shared_sync` with `{ "action": "status" }`.
2. **Determine the requested operation** (if the user did not specify one, act based on current state):
   - **Already connected**: Run `evo_shared_sync({ "action": "sync" })` to pull the latest shared guidance and reconcile Evo-managed `~/.copilot/instructions/evo-shared/` and manifest-tracked `~/.copilot/skills/<dir>/` paths. Report the synced commit, counts of managed instructions/skills, and any conflicts (conflicting user-authored skills are never overwritten).
   - **Configure selective repo sync**: Run `evo_shared_sync({ "action": "configure", "syncScope": "my-repos" | "all", "subscribedRepos": [...], "excludedRepos": [...] })` to control which repositories' guidance syncs into `~/.copilot/`.
   - **Not connected**: Call `ask_user` to ask whether the user wants to **Connect an existing private GitHub repository** (`owner/repo` or Git URL) or **Create a new private GitHub repository** (`owner/repo`), then run `evo_shared_sync({ "action": "connect", "repo": "..." })` or `evo_shared_sync({ "action": "create_private", "repo": "..." })`.
   - **Disconnect requested**: Confirm with `ask_user` (including whether to remove Evo-managed local copies; user-authored files are never touched), then call `evo_shared_sync({ "action": "disconnect", "removeManagedFiles": true|false })`.
3. **Summarize clearly**: Report the repository, sync timestamp/commit, managed instruction/skill counts, and any skipped conflicting paths.
