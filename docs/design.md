# Copilot Evo Design

**Status:** Proposal

## Overview

Copilot Evo organizes reusable engineering experience across three distinct tiers and helps move learnings between them without duplicating storage:

1. **Copilot Memory (personal and day-to-day repository memory):** Builds on [GitHub Copilot Memory](https://docs.github.com/en/copilot/concepts/prompting-and-context/copilot-memory) for individual preferences across repositories and lightweight, day-to-day repository facts available across Copilot surfaces.
2. **Team shared store (private team experiences):** Adds a lightweight private Git repository for curated cross-repository practices, internal workflows, and team-only learnings that do not belong in a single or public repository, applied via passive Evo recall.
3. **Repository guidance (canonical repository standards):** Graduates durable, contributor-wide knowledge into reviewed repository documentation (`README` or `docs`), Copilot instructions, or skills through normal pull requests.

Reading from a connected team store is passive; outbound sharing, memory imports, and repository changes always require explicit user approval.

## Goals

- Build on native GitHub Copilot Memory as a read-only source rather than maintain a separate local personal experience store.
- Provide a lightweight private team store with passive, repository-scoped recall and explicit copy-and-sanitize sharing.
- Mine local session history in dedicated sessions for durable learnings, replaceable by [GitHub Copilot Dreaming](https://docs.github.com/en/copilot/concepts/prompting-and-context/copilot-dreaming) once enabled.
- Graduate suitable memories or team experiences into reviewed repository documentation, instructions, or skills in dedicated repository sessions.

## Experience tiers

![Experience tiers and movement](images/experience-tiers.svg)

| Tier | What belongs here | Consumption | Ownership |
| --- | --- | --- | --- |
| **Copilot Memory** | Personal preferences across repositories and lightweight, day-to-day repository facts. | Native Copilot Memory recall across Copilot surfaces. | Managed by GitHub Copilot and governed by its policies. |
| **Team shared store** | Curated cross-repository practices, internal workflows, and private team-only experiences that do not belong in a single or public repository. | Passive, repo-scoped, high-threshold Evo recall once connected. | Maintained by the team in a private, lightweight Git repository. |
| **Repository guidance** | Durable, contributor-wide documentation, instructions, and skills for everyone working in a specific repository. | Native repository docs, instructions, and skills. | Maintained through the repository's normal pull request review process. |

These tiers are not mandatory stages. A memory can stay in Copilot Memory, be shared as an edited copy to the team store, or graduate directly to a repository. A team experience can graduate directly to a repository, and a selected cross-repository team experience can optionally be imported into Copilot Memory.

### Copilot Memory

GitHub Copilot Memory is a GitHub-managed service with two scopes:

- **User preferences** apply across the user's repositories.
- **Repository facts** are shared with eligible repository collaborators, not stored as private per-user repository memories.

Copilot Evo treats native Copilot Memory as read-only source material for review, sharing, and graduation. It writes to Copilot Memory only through explicit user-approved [CLI memory import](https://docs.github.com/en/copilot/how-tos/use-copilot-agents/copilot-memory/create-memories), and leaves full inventory management and deletion in [GitHub's memory settings](https://github.com/settings/copilot/memory) ([managing Copilot Memory](https://docs.github.com/en/copilot/how-tos/use-copilot-agents/copilot-memory/manage-for-yourself)).

### Team shared store

The team shared store is a private Git repository maintained by the team. Connecting it is a one-time opt-in; once connected, Evo passively surfaces relevant team experiences during matching work using strict repository scoping and a high relevance threshold so unrelated guidance stays out of active conversations.

## User experience

Copilot Evo exposes four workflows through its dashboard (**Memories** and **Team** views) and commands, mapped directly to the three experience tiers:

![End-to-end user workflows](images/experience-workflows.svg)

| Workflow | Trigger | User action | Tier |
| --- | --- | --- | --- |
| **Review memories** | End-of-turn cue or **Memories** view | Inspect observed memories; keep, **Share with team**, or **Graduate** | Copilot Memory |
| **Use and curate team store** | One-time Git connect; automatic thereafter | Passive recall in sessions; browse, update, or **Import to Copilot Memory** in **Team** view | Team shared store |
| **Mine session history** | On-demand or personal schedule | Review durable candidates in a new session; import or **Share with team** | Copilot Memory / Team |
| **Graduate to repository** | On-demand from any memory or team item | Approve a proposed doc, instruction, or skill PR in a new repo session | Repository guidance |

### 1. Review Copilot memories

- **End-of-turn cue:** After a turn with confirmed memory saves, Evo shows one grouped, non-blocking prompt (such as **"Copilot saved 2 memories · Review"**).
- **Memories view:** Lists observed personal (`user`) and repository (`repository`) memories with scope and last-seen time, plus links to [GitHub's memory settings](https://github.com/settings/copilot/memory) for full inventory and deletion.
- **Next steps:** Keep a memory as-is, **Share with team**, or **Graduate** it to a repository.

### 2. Use and curate the team store

- **Connect once:** Opt in by connecting or creating a private team Git repository; Evo syncs updates automatically and on demand.
- **Passive recall:** Relevant cross-repository and matching repository-scoped experiences apply automatically during work, with updates and removals reflected on sync.
- **Share with team:** Opens an editable copy to sanitize wording and pick cross-repository or single-repository scope before publishing—never altering the original Copilot Memory entry.
- **Manage and optionally import:** Browse, edit, or remove items in the **Team** view (per Git permissions), or run **Import to Copilot Memory** ([CLI memory import](https://docs.github.com/en/copilot/how-tos/use-copilot-agents/copilot-memory/create-memories)) on a cross-repository item to use it on Copilot surfaces without the plugin.

### 3. Mine session history

- **Dedicated session:** Runs on demand or on a personal schedule in a **new session**, leaving active work undisturbed.
- **Incremental tracking:** A local-only mining state record stores each mined session's watermark (timestamp and turn offset) so unchanged sessions are skipped and resumed sessions only scan new turns.
- **Review and save:** Filters out one-off details and groups durable candidates by scope (`user` or `repository`) to approve via [CLI memory import](https://docs.github.com/en/copilot/how-tos/use-copilot-agents/copilot-memory/create-memories), **Share with team**, or dismiss. Where [GitHub Copilot Dreaming](https://docs.github.com/en/copilot/concepts/prompting-and-context/copilot-dreaming) is enabled, teams can replace Evo mining with Dreaming.

### 4. Graduate to repository guidance

Triggered from any Copilot memory or team experience, graduation runs in a **new repository session**:

1. Check that the guidance is accurate, durable, and useful to all repository contributors (excluding personal preferences and temporary workarounds).
2. Inspect existing repository docs, instructions, and skills to avoid duplicates or conflicts.
3. Propose the best fit: docs (`README` or `docs`) for knowledge, instructions for conventions, or a skill for repeatable workflows.
4. Confirm with the user before writing files or opening a pull request.

An open or draft pull request stays **pending** until merged—Evo never marks graduation complete or suppresses the source item early.

## Privacy and governance

- **Explicit outbound approval:** Users confirm content, scope, and destination before anything is imported into Copilot Memory, published to the team store, or proposed to a repository. Inbound recall from a connected team store is passive once configured.
- **Non-destructive sharing:** Sharing edits a draft copy and never alters or deletes original Copilot Memory entries.
- **Data minimization:** Share only the reusable guidance and supporting evidence; exclude secrets, personal data, and raw transcripts.
- **Authoritative access controls:** GitHub memory policies, team repository permissions, and target repository review rules remain authoritative.
- **No silent fallback:** If a platform capability is unavailable, Evo reports the limitation rather than creating an alternative local personal store or silently changing scope.

## Feasibility and platform dependencies

| Dependency | Current platform support and constraint |
| --- | --- |
| **Listing all Copilot memories** | **Not supported by public APIs or a local cache database.** GitHub's public REST and GraphQL APIs, Copilot CLI, and the Copilot SDK do not expose a memory-listing endpoint, and Copilot does not store a local memory cache table. Evo reconstructs an explicitly labeled view of **observed personal and repository memories** by parsing local session logs (`~/.copilot/session-state/*/events.jsonl` injected `<memories>` snapshots and confirmed `store_memory` saves), with scope and last-seen time. Because each session snapshot injects a capped subset of repository memories (typically up to 20), unvisited repositories are absent, deletions on GitHub.com linger in older local logs, and the log format is unofficial (the parser degrades gracefully). Authoritative inventory and deletion remain in [GitHub's memory settings](https://github.com/settings/copilot/memory) and repository memory settings ([managing Copilot Memory](https://docs.github.com/en/copilot/how-tos/use-copilot-agents/copilot-memory/manage-for-yourself)). |
| **Importing approved memories** | **Supported** via [`copilot memories import`](https://docs.github.com/en/copilot/how-tos/use-copilot-agents/copilot-memory/create-memories) (`user` or `repository` scope), subject to account policies and repository write permissions. Imported entries are write-only (no update or delete API, and repeated imports can duplicate), so Evo uses Git-synced recall for ongoing team consumption and reserves import for explicit user-approved writes. |
| **End-of-turn review summary** | Depends on reliable confirmation of observed memory saves and host support for a non-blocking actionable notification. When unavailable, users review memories directly in the dashboard or [GitHub's memory settings](https://github.com/settings/copilot/memory). |
| **Dedicated session launch** | Starting a new mining or graduation session directly from the dashboard depends on host support. When unavailable, Evo directs the user to open a new session rather than run mining or graduation in the current conversation. |
| **Replacing mining with Copilot Dreaming** | Requires an eligible paid plan, organization policy approval, supported model access, and cloud session syncing ([Copilot Dreaming](https://docs.github.com/en/copilot/concepts/prompting-and-context/copilot-dreaming)). Dreaming runs strictly on a GitHub-managed schedule with no public trigger or output API, so replacing Evo mining means relying on Dreaming directly rather than invoking it from Evo. |

