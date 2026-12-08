---
description: Incrementally mine durable Copilot memory candidates from recent local sessions and import approved memories via copilot memories import.
---

# Mine Historical Sessions (`/evo-mine`)

Incrementally mine local Copilot sessions for durable user preferences and repository facts without re-scanning already-processed turns.

## Steps

1. **Incremental scan**: Call `evo_mine_history` with `{ "action": "scan" }` (honor any `days`, `repo`, `query` topic, or `includeMined` parameter the user requested). This reads only turns and checkpoints after each session's stored local watermark (`~/.copilot/evo/mine-state.json`). If `hasMore` is `true`, continue calling `evo_mine_history` with `offset: nextOffset` until all matching sessions are scanned.
2. **Distill durable candidates with strict scope separation**: Review the returned checkpoints and high-signal turns and distill only genuinely durable, non-obvious candidates (return zero if nothing clears the bar):
   - **`user` scope**: Cross-repository workflow preferences only (must not include a `repository` field).
   - **`repository` scope**: Repository-specific conventions, build/test commands, or verified troubleshooting facts (must include an explicit `owner/repo` `repository` field).
   Skip one-off task details, facts trivially readable from the repo's own code, and unverified speculation.
3. **Deduplicate**: Call `evo_memories` (`{ "scope": "all", "limit": 100 }`) to avoid proposing memories already observed in Copilot Memory.
4. **Confirm before importing or sharing**: Present the proposed candidates grouped by scope (`user` vs `repository`) and call `ask_user` so the user can choose which candidates to **Import to Copilot Memory**, **Share to team guidance** (via `evo_shared_guidance({ action: "draft", ... })`), or **Dismiss**.
5. **Import approved candidates**: For candidates approved for Copilot Memory, call `evo_mine_history({ "action": "import", "candidates": [...], "confirm": true })` (optionally previewing with `dryRun: true` first). If `copilot memories import` is unavailable on this machine, report the unavailability clearly instead of writing to an alternative store.
6. **Advance watermarks**: Call `evo_mine_history({ "action": "mark_mined", "watermarks": [...] })` using the combined watermark entries returned across all scan pages so processed turns are skipped on future runs.

