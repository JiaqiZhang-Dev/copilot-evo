---
description: Share a sanitized copy of an observed Copilot memory or personal ~/.copilot/ instruction or skill to the connected shared guidance repository.
---

# Share to Team Guidance (`/evo-share`)

Create and publish a sanitized copy of a personal Copilot memory or local `~/.copilot/` instruction/skill into the connected private shared guidance repository (the original memory or local file is never deleted or modified).

## Steps

1. **Check connection and available sources**: Call `evo_shared_sync({ "action": "status" })`, `evo_shared_guidance({ "action": "list" })`, `evo_memories({ "scope": "all", "limit": 25 })`, and `evo_status` in parallel.
   - If no private shared repository is connected, inform the user and offer to connect or create one first via `/evo-sync` (`evo_shared_sync`).
2. **Select the source item**:
   - If the user already specified a memory ID, subject, or local `~/.copilot/` file path, locate it directly.
   - Otherwise, present the top observed memories and personal `~/.copilot/` local assets (`localAssets.items`) and call `ask_user` to pick which item to share (and whether to share as a `path-scoped-instruction`, `always-on-instruction`, `cross-repo-skill`, or `repo-targeted-skill`).
3. **Prepare a sanitized draft and check for duplicates**:
   - **From a Copilot Memory**: Call `evo_shared_guidance({ "action": "draft", "memoryId": "...", "artifactType": "...", ... })`.
   - **From a personal `~/.copilot/` file**: Read the complete file from disk (and any `references/*.md` files for skills), generalize any personal/machine-specific details, and check existing items from `evo_shared_guidance({ "action": "list" })` for overlaps.
   - If an existing shared item covers the same topic, offer to update it (`action: "update"`) instead of publishing a duplicate.
4. **Review and confirm**: Show the target `relativePath`, full sanitized Markdown content, any `extraFiles` (`references/*.md` from `draft.extraFiles` for `repo-targeted-skill` or local skill reference files), and any redaction/secret-scan findings, then call `ask_user` for explicit confirmation before writing.
5. **Publish**: Only after confirmation, call `evo_shared_guidance({ "action": "publish", "relativePath": "...", "content": "...", "extraFiles": [...], "confirm": true })` (or `action: "update"` with `extraFiles` when updating an existing item — always passing `extraFiles` whenever reference files are present) and confirm the commit and synced path.
