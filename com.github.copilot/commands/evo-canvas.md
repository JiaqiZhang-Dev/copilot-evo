---
description: Open the Copilot Evo dashboard (Canvas side panel in Copilot App, or local browser window in Copilot CLI) with the Memories, Local, Shared, and Events views.
---

# Open Copilot Evo Dashboard (`/evo-canvas`)

1. If `open_canvas` is available in this host (Copilot Desktop App), call `open_canvas` once with:

```json
{
  "canvasId": "evo-dashboard",
  "instanceId": "copilot-evo-dashboard",
  "input": {}
}
```

   After success, briefly confirm that the Copilot Evo Canvas panel is open.

2. If `open_canvas` is unavailable (for example, in Copilot CLI), call `evo_open_dashboard` (`{ "openBrowser": true }`) to start the local dashboard server and open it in the default web browser.
   Report the clickable local URL (`http://127.0.0.1:<port>/`) and mention that it stays available while the current Copilot CLI session remains open.

