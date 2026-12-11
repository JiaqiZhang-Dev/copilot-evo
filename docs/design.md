# Copilot Evo Design

## Overview

Copilot Evo organizes reusable engineering experience across three tiers, relying on GitHub Copilot's native loading without a separate local store or custom recall engine:

1. **Copilot Memory:** Reads user and repository memories from [GitHub Copilot Memory](https://docs.github.com/en/copilot/concepts/prompting-and-context/copilot-memory) and lets users graduate proven user memories into deterministic local `~/.copilot/` instructions and skills.
2. **Shared guidance:** Stores cross-repository instructions and skills, plus private repo-targeted skills, shared from Copilot Memory or authored by teammates in a private Git repository and synced into managed `~/.copilot/` paths.
3. **Repository guidance:** Graduates durable, contributor-wide knowledge from repository memory or shared guidance into reviewed `.github/` instructions, prompts, and skills via pull requests.

Inbound sync is passive; outbound sharing, local writes, memory imports, and pull requests always require explicit user approval.

## Goals

- Use GitHub Copilot Memory as a read-only source and let users graduate proven user memories into deterministic local `~/.copilot/` instructions and skills.
- Share cross-repository practices and private repo-targeted skills through a lightweight private Git repository synced natively into managed local paths, with explicit copy-and-sanitize sharing.
- Mine local session history in dedicated sessions for durable learnings, replaceable by [GitHub Copilot Dreaming](https://docs.github.com/en/copilot/concepts/prompting-and-context/copilot-dreaming) once enabled.
- Graduate repository memories and shared guidance into reviewed repository instructions, prompts, and skills in dedicated repository sessions.

## Experience tiers

![Experience tiers and movement](images/experience-tiers.svg)

| Tier | What belongs here | How Copilot loads it | Ownership |
| --- | --- | --- | --- |
| **Copilot Memory** | User memories for cross-repository preferences and repository memories for single-repository facts. | Native Copilot Memory recall across surfaces; graduated user memories load from `~/.copilot/`. | Managed by GitHub Copilot; graduated `~/.copilot/` files are user-owned. |
| **Shared guidance** | Cross-repository instructions and skills, plus private repo-targeted skills, shared from Copilot Memory or authored by teammates. | Managed Git sync into `~/.copilot/` instructions and skills. | Maintained by the team in a private Git repository. |
| **Repository guidance** | Durable, contributor-wide conventions and workflows for a specific repository. | Checked-in `.github/` instructions, prompts, skills, and `AGENTS.md` across surfaces. | Maintained via repository pull request review. |

These tiers are not mandatory stages. A user memory can stay in Copilot Memory, graduate directly to local user instructions or skills (`~/.copilot/`), or be shared as an edited copy to shared guidance. A repository memory can graduate directly to repository guidance, and a shared guidance item can also graduate into a specific repository's Copilot assets—where checked-in `.github/` files load across local and cloud Copilot surfaces.

### Copilot Memory

GitHub Copilot Memory is a GitHub-managed service with two scopes and no private per-user, single-repository scope:

- **User memory:** User-level preferences (`user` scope) that apply strictly across all of the user's repositories.
- **Repository memory:** Repository-level facts (`repository` scope) that belong to one repository and are shared with eligible repository collaborators.

Copilot Evo treats native Copilot Memory as read-only source material for review, sharing, and graduation. It writes to Copilot Memory only when a user approves mined session-history candidates via [CLI memory import](https://docs.github.com/en/copilot/how-tos/use-copilot-agents/copilot-memory/create-memories), and leaves full inventory management and deletion in [GitHub's memory settings](https://github.com/settings/copilot/memory) ([managing Copilot Memory](https://docs.github.com/en/copilot/how-tos/use-copilot-agents/copilot-memory/manage-for-yourself)).

#### Graduating user memory to local instructions and skills

Because [GitHub Copilot Dreaming](https://docs.github.com/en/copilot/concepts/prompting-and-context/copilot-dreaming) updates personal memories without modifying local instruction or skill files, Evo supports graduating proven user memories into [Copilot CLI custom instructions](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-custom-instructions) (`~/.copilot/copilot-instructions.md` and `~/.copilot/instructions/*.instructions.md`) and [personal agent skills](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-skills) (`~/.copilot/skills/`):

| Dimension | User memory | Local user instructions & skills |
| --- | --- | --- |
| **Enforcement** | Probabilistic: Copilot ranks via internal voting and judges per session whether a memory still applies. | Deterministic: always loaded (`copilot-instructions.md`), matched by `applyTo` file globs (`*.instructions.md`), or lazy-loaded by skill description. |
| **Lifecycle** | Auto-curated; expires after 90 days without reinforcement. | Permanent plain Markdown on disk until edited or deleted; inspectable and toggleable via `/instructions` and `/skills`. |
| **Surfaces** | Cross-surface (Copilot app, CLI, Cloud Agent, VS Code, Mobile, Slack/Teams; not Code Review or Autofix). | Local machine only (Copilot CLI and Copilot app); edits take effect in new or resumed sessions. |
| **Best fit** | Soft, evolving preferences and cross-surface habits. | Hardened personal rules, formatting invariants, and file-type conventions that should not expire or be skipped. |

### Shared guidance

Shared guidance lives in a private Git repository populated by sanitized copies shared from Copilot Memory or files authored directly by teammates. Connecting it is a one-time opt-in; on sync, Evo reconciles shared files into isolated managed paths (`~/.copilot/instructions/evo-shared/*.instructions.md` and managed `~/.copilot/skills/` directories) without modifying user-authored files. Git additions, edits, and deletions propagate cleanly through Copilot's native loading and remain visible in `/instructions` and `/skills`.

To keep prompt overhead low, always-on `applyTo: "**"` instructions stay minimal in favor of path-scoped `applyTo` instructions and lazy-loaded skills. For repository-specific experience, collaborator-safe facts and gotchas too granular for `.github/` stay in **Copilot Repository Memory**, while durable contributor-wide rules belong in `.github/` assets. When a team needs to share private internal knowledge or troubleshooting fixes for a public or multi-team repository that cannot be committed publicly or stored in public repository memory, contributors group them in the shared repository as a **repo-targeted skill** (`SKILL.md` with `references/*.md`) whose description scopes it to that repository so Copilot lazy-loads it natively.

### Repository guidance

Repository guidance lives inside each target repository as reviewed, version-controlled Copilot assets loaded natively across Copilot surfaces for every contributor:

- **Root and path-scoped instructions:** `.github/copilot-instructions.md`, `AGENTS.md`, and `.github/instructions/*.instructions.md` for durable codebase conventions and invariants.
- **Reusable prompts:** `.github/prompts/*.prompt.md` for repeatable team tasks and review templates.
- **Repository agent skills:** `.github/skills/*/SKILL.md` for multi-step repository workflows loaded on demand.

Unlike probabilistic repository memory, checked-in repository guidance is deterministic, versioned alongside the code, and governed by the repository's normal pull request review process.

## User experience

Copilot Evo exposes five workflows through its four-tab dashboard (**Memories**, **Local**, **Shared**, and **Events**) and commands, mapped directly to the three tiers and native Copilot customization files:

![End-to-end user workflows](images/experience-workflows.svg)

### 1. Review Copilot memories

- **Proactive capture & post-save prompt:** Supports configurable capture modes (`Passive` / `Balanced (Default)` / `Aggressive`), shows one grouped, non-blocking prompt after a turn with confirmed memory saves (such as **"Copilot saved 2 memories · Review"**), and in `Balanced` and `Aggressive` modes prompts once per turn after `store_memory` with a single `ask_user` form to **Share with team**, **Graduate to local** (`user`) or **Graduate to repo** (`repository`), or **Handle later**, plus an optional **Optimize / refine this memory?** toggle (local graduation and team sharing run inline, while repository PR graduation launches a dedicated session). When **Handle later** (or Skip) is chosen, Copilot silently evaluates the memory and stages a dashboard recommendation via `evo_graduate` (`action: "propose"`).
- **Memories view:** Lists observed user (`user`) and repository (`repository`) memories (sorted by highest score by default) with scope, repository, and signal filters, local `vote_memory` counts, vote-triggered AI graduation or revision proposals, and links to personal [GitHub's memory settings](https://github.com/settings/copilot/memory) or repository Copilot Memory settings (`https://github.com/<owner>/<repo>/settings/copilot/memory`) for authoritative inventory and deletion.
- **Next steps:** Keep a memory as-is, **Graduate to local** (user memories) or **Graduate to repo** (repository memories), or **Share with team**.

### 2. Sync and curate shared guidance

- **Connect once:** Opt in by connecting or creating a private shared Git repository; Evo syncs updates automatically and on demand into managed `~/.copilot/instructions/evo-shared/` and `~/.copilot/skills/` paths.
- **Native loading:** Copilot loads synced shared instructions and skills directly—respecting `applyTo` globs, lazy skill loading, and clean Git updates or deletions without touching user-authored files.
- **Share with team:** Opens an editable copy to sanitize wording and pick the target artifact (path-scoped instruction, always-on rule, cross-repository skill, or repo-targeted skill) before publishing—never altering the original Copilot Memory entry.
- **Curate in Shared:** Browse, edit, or remove items in the **Shared** view (per Git permissions), track local per-ID votes and recalls in `shared-usage.json`, or **Graduate** an item into a specific repository's `.github/` assets when it should apply across contributors and cloud Copilot surfaces.

### 3. Mine session history

- **Dedicated session:** Runs on demand or on a personal schedule in a **new session**, leaving active work undisturbed.
- **Incremental tracking:** A local-only mining state record stores each mined session's watermark (timestamp and turn offset) so unchanged sessions are skipped and resumed sessions only scan new turns.
- **Review and save:** Filters out one-off details and groups durable candidates by scope (`user` or `repository`) to approve via [CLI memory import](https://docs.github.com/en/copilot/how-tos/use-copilot-agents/copilot-memory/create-memories), **Share with team**, or dismiss. Where [GitHub Copilot Dreaming](https://docs.github.com/en/copilot/concepts/prompting-and-context/copilot-dreaming) is enabled, teams can replace Evo mining with Dreaming.

### 4. Graduate to instructions and skills

Graduation turns a proven memory or shared item into a permanent, deterministic Copilot customization file. Because personal rules and repository-wide rules have different lifecycles and approval models, Evo separates graduation into two distinct paths:

#### 4a. Graduate user memory

Promotes a proven user memory (`user` scope) into local `~/.copilot/` files directly—no pull request required:

1. Select a user memory from **Memories** that you want loaded deterministically without the 90-day memory expiry.
2. Inspect existing `~/.copilot/copilot-instructions.md`, `~/.copilot/instructions/`, and `~/.copilot/skills/` to avoid duplicates or conflicts.
3. Propose the best local file (always-on root instruction, path-scoped `*.instructions.md`, or personal skill) and ask for user confirmation before writing.
4. Once written, Copilot loads the updated file natively on new or resumed sessions.

#### 4b. Graduate to repository guidance

Promotes a repository memory (`repository` scope) or shared guidance item into checked-in `.github/` assets in a **new repository session**:

1. Select a repository memory or shared item and launch a dedicated session in the target repository (leaving active work undisturbed).
2. Verify that the guidance is accurate, durable, and useful to all repository contributors (excluding personal preferences and temporary workarounds), and inspect existing repository instructions, prompts, and skills to avoid duplicates or conflicts.
3. Propose the best native Copilot asset: root instructions (`.github/copilot-instructions.md` or `AGENTS.md`), path-scoped instructions (`.github/instructions/*.instructions.md`), reusable prompts (`.github/prompts/*.prompt.md`), or a repository skill (`.github/skills/*/SKILL.md`).
4. Confirm with the user before writing files or opening a pull request. An open or draft pull request stays **pending** until merged—Evo never marks repository graduation complete early.

### 5. Manage personal local instructions, skills, and events

- **Local view:** Lists personal `~/.copilot/copilot-instructions.md`, `~/.copilot/instructions/*.md`, and user-authored `~/.copilot/skills/*/SKILL.md` (with `references/*.md` previews), excluding Evo-managed synced Shared items.
- **Curate in Local:** Inspect rendered content, launch a dedicated Copilot edit session via the inline hint input or **Share with team**, or delete personal files with explicit confirmation and symlink-safe containment checks.
- **Events view:** Displays a chronological stream of observed memory saves, votes, graduations, and mining activity across sessions.

## Privacy and governance

- **Explicit outbound approval:** Users confirm content, scope, and destination before anything is written to local user instructions, imported into Copilot Memory, published to shared guidance, or proposed in a repository pull request. Inbound sync from a connected shared repository is passive once configured.
- **Strict scope boundaries:** Repository-specific experiences stay in repository memory, repository `.github/` assets, or repo-targeted shared skills and are never imported into user memory.
- **Non-destructive sharing and managed paths:** Sharing edits a draft copy and never alters or deletes original Copilot Memory entries. Shared sync writes only inside Evo's managed paths (`~/.copilot/instructions/evo-shared/` and managed skill directories), never overwriting user-authored files.
- **Data minimization:** Share only reusable guidance and supporting evidence; exclude secrets, personal data, and raw transcripts.
- **Authoritative access controls:** GitHub memory policies, shared repository permissions, and target repository review rules remain authoritative.
- **No silent fallback:** If a platform capability is unavailable, Evo reports the limitation rather than creating an alternative local personal store or silently changing scope.

## Feasibility and platform dependencies

| Dependency | Current platform support and constraint |
| --- | --- |
| **Listing all Copilot memories** | **Supported for user and known repository memories via Copilot's live cloud memory endpoint, with local-log enrichment and offline fallback.** When authenticated (via `gh auth token` or `GH_TOKEN`/`GITHUB_TOKEN`), Evo syncs live user memories and known repository memories (discovered from the active repo, `mine-state.json`, recent `session-state/*/workspace.yaml`, and on-demand Canvas repo filter selections) from `https://api.githubcopilot.com/agents/swe/internal/memory/v0/` into a local cache (`~/.copilot/evo/cloud-memories.json`), surfaces memories created in cloud/remote sessions or imported via `evo_mine_history`, prunes deleted memories, and enriches them with local session recall/vote history from `~/.copilot/session-state/*/events.jsonl` (`system.message` and `user.message` `<memories>` snapshots, confirmed `store_memory` saves, and `vote_memory` calls). Because this endpoint is an unofficial internal Copilot API, Evo degrades gracefully to local session-log observation whenever offline, unauthenticated, or if the API changes. Authoritative management and deletion remain in [GitHub's memory settings](https://github.com/settings/copilot/memory) and repository memory settings ([managing Copilot Memory](https://docs.github.com/en/copilot/how-tos/use-copilot-agents/copilot-memory/manage-for-yourself)). |
| **Native local instructions & skills sync** | **Supported** via [Copilot CLI custom instructions](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-custom-instructions) (`~/.copilot/copilot-instructions.md`, `~/.copilot/instructions/**/*.instructions.md`) and [agent skills](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-skills) (`~/.copilot/skills/`). Changes take effect on new or resumed sessions rather than mid-session, apply only on the local machine (CLI and Copilot app, not cloud surfaces), and `*.instructions.md` `applyTo` globs filter by file path rather than repository name. |
| **Importing approved memories** | **Supported** via [`copilot memories import`](https://docs.github.com/en/copilot/how-tos/use-copilot-agents/copilot-memory/create-memories) (`user` or `repository` scope), subject to account policies and repository write permissions. Imported entries are write-only (no update or delete API, and repeated imports can duplicate), so Evo uses Git-synced `~/.copilot/` files for ongoing shared consumption and reserves import strictly for approved session-history mining candidates. |
| **End-of-turn review summary** | Depends on reliable confirmation of observed memory saves and host support for a non-blocking actionable notification. When unavailable, users review memories directly in the dashboard or [GitHub's memory settings](https://github.com/settings/copilot/memory). |
| **Dedicated session launch** | Starting a new mining or graduation session directly from the dashboard depends on host support. When unavailable, Evo directs the user to open a new session rather than run mining or graduation in the current conversation. |
| **Replacing mining with Copilot Dreaming** | Requires an eligible paid plan, organization policy approval, supported model access, and cloud session syncing ([Copilot Dreaming](https://docs.github.com/en/copilot/concepts/prompting-and-context/copilot-dreaming)). Dreaming runs strictly on a GitHub-managed schedule with no public trigger or output API, and its personal memory curation does not modify personal instruction or skill files—so replacing Evo mining with Dreaming leaves Evo's local user graduation complementary. |

## Planned follow-ups

- **General repository documentation:** Extend repository graduation beyond Copilot customization assets to propose updates to `README.md` and `docs/*.md` when pull request or issue discussions surface missing domain or architecture context that causes agents and contributors to miss key knowledge.
- **Drift review and stale-memory cleanup:** Add lightweight `sessionStart` checks to anchor repository instructions, skills, and observed memories to cited files and hashes—flagging drifted citations, dead `applyTo` globs, and oversized instruction budgets, enforcing a pre-apply citation gate that drops graduation proposals citing missing files or invalid line ranges, and surfacing duplicate, conflicting, or post-graduation superseded memories for `vote_memory(downvote)` cleanup (subject to platform support, as `vote_memory` currently acts only within active sessions and full deletion remains in GitHub's memory settings).
- **Exact repository filtering for private shared guidance:** Copilot CLI's local `*.instructions.md` files can only filter by file path (`applyTo`), not by repository name. Today, private internal knowledge and fixes for a public or multi-team repository (which cannot be committed to that repository's `.github/` folder) rely on a shared repo-targeted skill (`SKILL.md` + `references/*.md`) whose description names the repository. If description-based matching proves unreliable, add exact `owner/repo` filtering—or adopt native repository filtering if Copilot CLI adds it.

