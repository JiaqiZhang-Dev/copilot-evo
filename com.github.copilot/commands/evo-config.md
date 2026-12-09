---
description: View or update Copilot Evo local settings, including proactive memory capture mode and shared guidance repository configuration.
---

# Configure Copilot Evo (`/evo-config`)

Inspect or update local Copilot Evo settings without needing the Desktop App Canvas.

## Steps

1. **Read current configuration**: Call `evo_config({ "action": "get" })`.
2. **Apply requested changes or prompt interactively**:
   - If the user specified a capture mode in their message (`passive`, `balanced`, or `aggressive`), call `evo_config({ "action": "set", "captureMode": "<mode>" })`.
   - If the user asked to connect, create, sync, or disconnect a shared repository, route to `evo_shared_sync` (following `/evo-sync`).
   - If the user ran `/evo-config` without arguments, display the current settings concisely (proactive capture mode, connected shared repo & last sync time, and `copilotHome` / `evoHome` paths) and call `ask_user` to let them pick a new capture mode (`passive` = Passive, `balanced` = Balanced (Default), `aggressive` = Aggressive) or keep current settings.
3. **Confirm the result**: Report the saved capture mode and what hooks are active (`Passive` = Copilot built-in only, `Balanced (Default)` = session-start guidance + correction/failure-recovery nudges + post-save next-step prompt, `Aggressive` = Balanced + guarded end-of-task memory check).
