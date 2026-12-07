---
description: List locally observed GitHub Copilot memories and synced team shared guidance in chat.
---

# List Memories and Shared Guidance

Call `evo_memories` (`{ "scope": "all", "limit": 25 }`) and `evo_shared_guidance` (`{ "action": "list" }`) in parallel, then present a concise grouped summary with two sections:

- **Observed Copilot Memories** (grouped by `User` and `Repository`, showing `subject`, `fact`, repository slug if any, and any locally observed `+up / -down` votes; briefly note that this is a local observation and link to `https://github.com/settings/copilot/memory` for user memories or `https://github.com/<owner>/<repo>/settings/copilot/memory` for repository memories).
- **Synced Shared Guidance** (showing `artifactType`, `title`, `relativePath`, and `applyTo` or `targetRepo`, or noting that no private shared repository is connected yet).

