<div align="center">

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/hero-dark.svg" />
    <img src="docs/images/hero.svg" width="280" alt="Copilot Evo" />
  </picture>
</p>

<h3>Solve once. Evolve everywhere.</h3>
<p>Native-loading companion for GitHub Copilot Memory, private Git-synced shared guidance, session mining, and graduation workflows</p>

<p>
  <img src="https://img.shields.io/badge/Copilot-Plugin-0969da?style=flat-square" alt="Copilot Plugin" />
  <img src="https://img.shields.io/badge/Loading-Native%20Copilot-0550ae?style=flat-square" alt="Native Copilot Loading" />
  <img src="https://img.shields.io/badge/Node-%3E%3D18.0.0-1f2328?style=flat-square" alt="Node 18+" />
</p>

<p>
  <a href="#quick-start">Quick Start</a> ·
  <a href="#experience-tiers">Experience Tiers</a> ·
  <a href="#commands">Commands</a> ·
  <a href="#canvas">Canvas</a> ·
  <a href="docs/design.md">Design</a> ·
  <a href="docs/architecture.md">Architecture</a>
</p>

</div>

---

> **Copilot Evo** works alongside native GitHub Copilot Memory and native `~/.copilot/` loading—giving teams a read-only local view of Copilot Memories, private Git-synced shared instructions and skills, incremental session-history mining via `copilot memories import`, and dual graduation to `~/.copilot/` or repository `.github/` pull requests.

## Quick Start

### Prerequisites

- **Node.js `>= 18.0.0`** and **`git`** (plus **`gh`** if creating a private shared guidance repository or opening graduation PRs).
- **Copilot Desktop App**: Extensions are enabled automatically—no extra setup needed.
- **Copilot CLI**: Executable plugin extensions (`extension.mjs`, which provides the `evo_*` tools, SDK hooks, and Canvas) are currently gated behind **experimental mode** (see [About Copilot CLI extensions](https://docs.github.com/en/copilot/concepts/agents/copilot-cli/about-cli-extensions) or run `copilot help extensions`). Enable it once by running `/settings experimental on` inside Copilot CLI (or launch with `copilot --experimental`), then approve launching `copilot-evo` when prompted (check status anytime with `/extensions`).

### 1. Install the plugin

```bash
copilot plugin install JiaqiZhang-Dev/copilot-evo
```

### 2. Open the Copilot Evo Canvas

Run `/evo-canvas` in **Copilot App** or **Copilot CLI** (or open **`+` → `Canvas` → `Copilot Evo`** in Copilot App) to browse observed **Memories**, personal **Local** instructions and skills, synced **Shared** guidance, and **Events**. In Copilot CLI, you can also use `/evo-status`, `/evo-list`, `/evo-config`, `/evo-sync`, `/evo-share`, `/evo-graduate`, and `/evo-mine` directly in your terminal.

<p align="center">
  <img src="docs/images/quickstart-step2.png" width="68%" alt="Open Copilot Evo from the + Canvas menu" />
</p>

### 3. Connect a private shared guidance repository

In **Copilot App**, click **Sync** (or **Connect repo**) in the top-right corner, enter a private GitHub repository (`owner/repo` or Git URL), and connect an existing repo or create a new private repository via `gh`. In **Copilot CLI**, run `/evo-sync` to do the same interactively. By default (`my-repos` sync scope), cross-repo rules and skills for repositories you actively work on (auto-detected from your local Copilot sessions) are synced passively into Evo-managed paths under `~/.copilot/`, and you can customize `subscribedRepos` / `excludedRepos` or switch to **All team items** anytime.

<p align="center">
  <img src="docs/images/quickstart-step3.png" width="68%" alt="Connect or create a private team repository in Copilot Evo" />
</p>

## Experience Tiers

<p align="center">
  <img src="docs/images/experience-tiers.svg" width="96%" alt="Three native-loading experience tiers" />
</p>

| Tier | Storage & Loading | Copilot Evo's Role |
| --- | --- | --- |
| **1. GitHub Copilot Memory** | Managed natively by GitHub Copilot (`user` and `repository` scopes) | Read-only local observation from session logs (with local `vote_memory` counts and GitHub settings links), incremental session mining via `copilot memories import`, and grouped end-of-turn cues when Copilot saves a memory |
| **2. Private Shared Guidance** | Private team Git repo synced to Evo-managed `~/.copilot/instructions/evo-shared/` and manifest-tracked `~/.copilot/skills/<name>/` | Passive throttled pull on session start without overwriting user-authored files, non-destructive copy-and-sanitize sharing across four artifact formats, and confirmed edit/remove pushes |
| **3. Reviewed Repository Guidance** | Checked-in `.github/copilot-instructions.md`, `AGENTS.md`, `.github/instructions/`, `.github/prompts/`, and `.github/skills/` | Dedicated-session PR graduation from repository memories or shared items (tracked `pending` until merged), plus direct local `~/.copilot/` graduation for personal `user` memories |

## Highlights

<table>
  <tr>
    <td width="50%" valign="top">
      <strong>🧬 Native Copilot Loading</strong><br />
      Uses GitHub Copilot Memory and native <code>~/.copilot/</code> instructions and skills directly—no parallel personal database or custom prompt-injection recall loop.
    </td>
    <td width="50%" valign="top">
      <strong>🔒 Non-Destructive &amp; Leak-Safe Sharing</strong><br />
      <strong>Share with team</strong> creates a sanitized, editable copy without touching original Copilot Memories and blocks publishing if secrets or internal IPs remain.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>⛏️ Incremental Session Mining</strong><br />
      Scans only new local session turns via per-session watermarks in <code>~/.copilot/evo/mine-state.json</code> and imports user-approved memories via <code>copilot memories import</code>.
    </td>
    <td width="50%" valign="top">
      <strong>🎓 Dual Graduation Workflows</strong><br />
      Graduates proven <code>user</code> memories directly to <code>~/.copilot/</code> after duplicate and conflict checks, and graduates repo or shared guidance to <code>.github/</code> PRs in dedicated sessions.
    </td>
  </tr>
</table>

## Commands

| Command | Action |
| --- | --- |
| `/evo-canvas` | Open the **Copilot Evo** dashboard (**Memories**, **Local**, **Shared**, and **Events**) in Copilot App or Copilot CLI |
| `/evo-list` | Preview locally observed Copilot Memories (and open AI proposals), personal `~/.copilot/` Local guidance, and synced Shared guidance in chat |
| `/evo-sync` | Connect, create, sync, configure repo filters (`syncScope`, `subscribedRepos`, `excludedRepos`), inspect conflicts, or disconnect the private shared guidance Git repository |
| `/evo-share` | Share a sanitized copy of an observed Copilot Memory or personal `~/.copilot/` instruction/skill to the connected team repo |
| `/evo-graduate` | Graduate a proven memory or shared item into `~/.copilot/` (personal) or a target repository's `.github/` assets via PR |
| `/evo-mine` | Incrementally mine recent local sessions and import approved memories via `copilot memories import` |
| `/evo-config` | View or update proactive memory capture mode (`Passive` / `Balanced (Default)` / `Aggressive`) and inspect local Evo settings |
| `/evo-status` | Inspect capture mode, observed memory counts, open proposals, personal local assets, shared repo sync status, conflicts, mining watermarks, and graduations |

## Canvas

Open `/evo-canvas` for a four-tab workspace:

- **Memories**: Browse observed `User` and `Repository` Copilot memories (synced live from cloud when authenticated and sorted by newest by default) with repository and signal filters (**Ready to graduate**, **Needs review**, **Downvoted**, **Graduated**, **Shared**, **Voted**), local `vote_memory` counts, AI graduation and revision proposals, links to personal and repository GitHub Memory Settings, non-destructive **Share with team**, **Graduate to local** (for user memories), and **Graduate to repo** (for repository memories).
- **Local**: Browse personal `~/.copilot/` instructions (`copilot-instructions.md`, `instructions/*.md`) and skills (`skills/*/SKILL.md` with `references/*.md`), excluding Evo-managed synced Shared items, with an inline Copilot edit hint bar, **Share with team**, and confirmation-gated **Delete**.
- **Shared**: Manage your connected private shared guidance repository (including **Sync scope** filtering for active repositories), inspect synced path-scoped instructions, always-on rules, cross-repo skills, and repo-targeted skills (`references/*.md`), view opt-in team vote/recall breakdowns (`usage/<user>.json`), check managed-path conflict notices, edit or remove items with explicit confirmation, and launch repository graduation PRs.
- **Events**: View a chronological stream of observed memory saves, votes, graduations, and session mining runs.
- **Header controls**: Switch proactive memory capture mode (`Passive` / `Balanced (Default)` / `Aggressive`), sync or configure your shared repo, open the **Mine** menu (`Mine now` across unmined sessions, or configure a personal recurring mining schedule), and see hourly plugin update notifications without interrupting your active coding conversation.

## Workflows

<p align="center">
  <img src="docs/images/experience-workflows.svg" width="96%" alt="Copilot Evo end-to-end workflows" />
</p>

<details>
<summary><strong>Tools, Environment Variables &amp; Tests</strong></summary>

- **Upgrade**: `copilot plugin update copilot-evo`
- **Tools**: `evo_memories`, `evo_shared_sync`, `evo_shared_guidance`, `evo_vote_shared`, `evo_mine_history`, `evo_graduate`, `evo_config`, `evo_status`
- **Env Vars**: `COPILOT_HOME` (`~/.copilot`), `COPILOT_EVO_HOME` (`~/.copilot/evo`)
- **Tests**: `npm test`

</details>

---

<p align="center">
  <a href="docs/design.md">Design</a> ·
  <a href="docs/architecture.md">Architecture</a> ·
  <a href="docs/privacy-and-sync.md">Privacy &amp; Sync</a> ·
  <a href="CONTRIBUTING.md">Contributing</a> ·
  <a href="LICENSE">MIT License</a>
</p>


