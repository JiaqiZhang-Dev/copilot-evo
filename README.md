<div align="center">

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/hero-dark.svg" />
    <img src="docs/images/hero.svg" width="280" alt="Copilot Evo" />
  </picture>
</p>

<h3>Solve once. Evolve everywhere.</h3>
<p>Self-evolving Experience Engine for GitHub Copilot App &amp; CLI</p>

<p>
  <img src="https://img.shields.io/badge/Copilot-Plugin-0969da?style=flat-square" alt="Copilot Plugin" />
  <img src="https://img.shields.io/badge/Storage-Local--First-0550ae?style=flat-square" alt="Local-First" />
  <img src="https://img.shields.io/badge/Node-%3E%3D18.0.0-1f2328?style=flat-square" alt="Node 18+" />
</p>

<p>
  <a href="#quick-start">Quick Start</a> ·
  <a href="#highlights">Highlights</a> ·
  <a href="#commands">Commands</a> ·
  <a href="#canvas">Canvas</a> ·
  <a href="#how-it-works">How It Works</a> ·
  <a href="docs/architecture.md">Architecture</a>
</p>

</div>

---

> **Copilot Evo** captures architecture **Knowledge**, reusable **Rules**, and verified **Fixes** automatically, recalls what fits your active repository and task, and syncs sanitized team wisdom via a private Git repository.

<p align="center">
  <img src="docs/images/demo.gif" width="92%" alt="Copilot Evo Walkthrough" />
</p>

<table>
  <tr>
    <th width="50%">Without Copilot Evo</th>
    <th width="50%">With Copilot Evo</th>
  </tr>
  <tr>
    <td valign="top">Built-in Copilot memory stays personal and unstructured—hard-won debugging fixes and project details stay with one developer, lack error-based recall or quality ranking, and aren't shared across the team.</td>
    <td valign="top"><code>Knowledge</code>, <code>Rules</code>, and verified <code>Fixes</code> are saved as clear single-topic entries, ranked by quality and usage, recalled automatically when matching prompts or errors happen, and synced safely with your team.</td>
  </tr>
</table>

## Quick Start

### 1. Install the plugin

```bash
copilot plugin install JiaqiZhang-Dev/copilot-evo
```

### 2. Open Copilot Evo

Copilot automatically recalls relevant experiences and saves new `Knowledge`, `Rule`, and `Fix` entries locally under `~/.copilot/evo/`. Run `/evo-canvas` in Copilot App (or `/evo-list` in Copilot CLI), or open the dashboard from **`+` → `Canvas` → `Copilot Evo`**.

<p align="center">
  <img src="docs/images/quickstart-step2.png" width="68%" alt="Open Copilot Evo from the + Canvas menu" />
</p>

### 3. Connect a private team repo

Click **Connect Team Repo** in the top-right corner, enter a private GitHub repository URL such as `https://github.com/your-org/copilot-evo-data`, and choose **Connect Existing** or **Create Private Repo**. Teammates with access can connect the same URL to pull and share sanitized experiences (see [Privacy &amp; Sync](docs/privacy-and-sync.md) for offline `.evopack.json` bundles).

<p align="center">
  <img src="docs/images/quickstart-step3.png" width="68%" alt="Connect or create a private team repository in Copilot Evo" />
</p>

## Highlights

<table>
  <tr>
    <td width="50%" valign="top">
      <strong>🧬 CoALA-Inspired Memory</strong><br />
      Organizes experience into <code>Knowledge</code> (facts &amp; behavior), <code>Rule</code> (conventions &amp; workflows), and <code>Fix</code> (bug fixes), inspired by <a href="https://arxiv.org/abs/2309.02427">CoALA</a>.
    </td>
    <td width="50%" valign="top">
      <strong>🎯 Repo-Aware Recall</strong><br />
      Surfaces the highest-scoring <code>Cross-repo</code> or <code>owner/repo</code> knowledge right when prompts, reviews, or errors hit.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>🔒 Local-First &amp; Leak-Safe</strong><br />
      Keeps logs and drafts in <code>~/.copilot/evo/</code>; strips secrets and personal paths and asks before sharing.
    </td>
    <td width="50%" valign="top">
      <strong>⚡ Zero-PR Sync &amp; Canvas</strong><br />
      Shares team wisdom through a private Git repo with an interactive side-panel dashboard (<code>/evo-canvas</code>).
    </td>
  </tr>
</table>

## Commands

<p align="center">
  <img src="docs/images/commands-autocomplete.png" width="76%" alt="Copilot Evo slash commands autocomplete" />
</p>

| Command | Action |
| --- | --- |
| `/evo-canvas` | Open the **Copilot Evo** side-panel dashboard |
| `/evo-mine` | Mine reusable `Knowledge`, `Rule`, and `Fix` candidates from recent local Copilot sessions |
| `/evo-list` | Preview `Team`, `Local`, and `Starter` experiences in chat |
| `/evo-status` | Inspect store counts, recent signals, and sync status |

## Canvas

Open the side-panel dashboard anytime with `/evo-canvas`:

<table>
  <tr>
    <td align="center" width="50%">
      <strong>Experiences &amp; Inspector</strong><br />
      <sub>Score-ranked <code>Team</code> &amp; <code>Built-in</code> rules, repo filter, and Copilot refine</sub><br /><br />
      <img src="docs/images/canvas-experiences.png" alt="Experiences view" width="100%" />
    </td>
    <td align="center" width="50%">
      <strong>Local Workspace</strong><br />
      <sub>Unshared drafts with inline Copilot refine and one-click team share</sub><br /><br />
      <img src="docs/images/canvas-local.png" alt="Local workspace view" width="100%" />
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <strong>Relationships Graph</strong><br />
      <sub>Force-directed network of rules, fixes, and shared signals</sub><br /><br />
      <img src="docs/images/canvas-relationships.png" alt="Relationships graph view" width="100%" />
    </td>
    <td align="center" width="50%">
      <strong>Session-Attributed Events</strong><br />
      <sub>Full timeline of recalls, outcomes, and Git syncs per session</sub><br /><br />
      <img src="docs/images/canvas-events.png" alt="Events timeline view" width="100%" />
    </td>
  </tr>
</table>

## How It Works

```mermaid
flowchart LR
  A[Prompt / Tool Failure] -->|Signals + Repo| B[Recall Top EXP]
  B --> C[Solve & Verify]
  C -->|evo_solidify| D[Atomic Local EXP]
  D -->|Confirm| E{Share?}
  E -->|Local| F[(~/.copilot/evo)]
  E -->|Team| G[Redact + Leak Check]
  G --> H[(Private Git Repo)]
  C -->|Outcome| I[Auto Score Sync]
  I --> H
```

1. **Recall**: Matches top `Knowledge`, `Rule`, and `Fix` experiences to your prompt, error signals, and active repo.
2. **Solidify**: Captures each fact, rule, or verified fix as a single focused entry in English (`scope: "local"`).
3. **Confirm**: Asks before sharing so you can keep an entry local, refine it inline, or remove sensitive data and push to your team's private repo.
4. **Evolve**: Tracks recalls, recoveries, and validation runs to continuously rank what works best (modeled after [Cognitive Architectures for Language Agents (CoALA)](https://arxiv.org/abs/2309.02427)).

<details>
<summary><strong>Tools, Environment Variables &amp; Tests</strong></summary>

- **Upgrade**: `copilot plugin update copilot-evo`
- **Tools**: `evo_search`, `evo_solidify`, `evo_manage_asset`, `evo_sync_repo`, `evo_mine_history`, `evo_graduate`, `evo_status`
- **Env Vars**: `COPILOT_EVO_HOME` (`~/.copilot/evo`), `COPILOT_EVO_SYNC_REPO`, `COPILOT_EVO_AUTHOR`
- **Tests**: `npm test`

</details>

---

<p align="center">
  <a href="docs/architecture.md">Architecture</a> ·
  <a href="docs/privacy-and-sync.md">Privacy &amp; Sync</a> ·
  <a href="CONTRIBUTING.md">Contributing</a> ·
  <a href="LICENSE">MIT License</a>
</p>


