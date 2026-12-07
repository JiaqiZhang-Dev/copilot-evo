---
description: List locally observed GitHub Copilot memories, personal ~/.copilot/ guidance, open AI proposals, and synced team shared guidance in chat.
---

# List Memories, Local Guidance, and Shared Guidance (`/evo-list`)

Call `evo_memories` (`{ "scope": "all", "limit": 25 }`), `evo_shared_guidance` (`{ "action": "list" }`), and `evo_status` in parallel, then present a concise grouped summary with three sections:

- **Observed Copilot Memories** (grouped by `User` and `Repository`, showing `subject`, `fact`, repository slug if any, any locally observed `+up / -down` votes, and any open AI graduation/revision proposals from `evo_status`; briefly note that this is a local observation and link to `https://github.com/settings/copilot/memory` for user memories or `https://github.com/<owner>/<repo>/settings/copilot/memory` for repository memories).
- **Personal Local Guidance (`~/.copilot/`)** (from `evo_status` `localAssets.items`, showing `artifactType`, `title`, `relativePath`, and `applyTo` if any, excluding Evo-managed synced items).
- **Synced Shared Guidance** (showing `artifactType`, `title`, `relativePath`, and `applyTo` or `targetRepo`, or noting that no private shared repository is connected yet and suggesting `/evo-sync`).

