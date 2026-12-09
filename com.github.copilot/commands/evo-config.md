---
description: View or update Copilot Evo local settings, including proactive memory capture mode and shared guidance repository configuration.
---

# Configure Copilot Evo (`/evo-config`)

Inspect or update local Copilot Evo settings without needing the Desktop App Canvas.

## Steps

1. **Read current configuration**: Call `evo_config({ "action": "get" })`.
2. **Apply requested changes or prompt interactively**:
   - If the user specified a capture mode in their message, map UI aliases if needed (`default` → `passive`, `active` → `balanced`, `max` → `aggressive`) and call `evo_config({ "action": "set", "captureMode": "<mode>" })`.
   - If the user asked to connect, create, sync, or disconnect a shared repository, route to `evo_shared_sync` (following `/evo-sync`).
   - If the user ran `/evo-config` without arguments, display the current settings concisely (proactive capture mode, connected shared repo & last sync time, and `copilotHome` / `evoHome` paths) and call `ask_user` to let them pick a new capture mode (`passive` = Default, `balanced` = Active, `aggressive` = Max) or keep current settings.
3. **Confirm the result**: Report the saved capture mode and what hooks are active (`Default` = Copilot built-in only, `Active` = session-start guidance + correction/failure-recovery nudges + post-save next-step prompt, `Max` = Active + guarded end-of-task memory check).
