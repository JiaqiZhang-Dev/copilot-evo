# Contributing to copilot-evo

Contributions to `copilot-evo` are welcome. Keep changes focused, tested, and aligned with the local-first privacy guarantees of the plugin.

## Development Setup

```bash
git clone https://github.com/JiaqiZhang-Dev/copilot-evo.git
cd copilot-evo
npm test
```

No external runtime dependencies are required outside Node.js (`>= 18.0.0`) and the GitHub Copilot SDK runtime provided by the Copilot host.

## Project Structure

- `plugin.json` — Plugin manifest and version metadata.
- `skills/copilot-evo/SKILL.md` — Agent skill instructions for observing Copilot Memories, sharing sanitized guidance, mining sessions, and graduating proven memories.
- `com.github.copilot/commands/` — Slash commands (`/evo-canvas`, `/evo-list`, `/evo-sync`, `/evo-share`, `/evo-graduate`, `/evo-mine`, `/evo-config`, `/evo-status`).
- `com.github.copilot/extensions/copilot-evo/` — Core modules (`common.mjs`, `memory-observer.mjs`, `memory-capture.mjs`, `local-assets.mjs`, `shared-guidance.mjs`, `mining.mjs`, `graduation.mjs`, `sanitize.mjs`, `update-check.mjs`), Copilot SDK hooks/tools (`extension.mjs`), loopback Canvas server (`canvas-server.mjs`), and browser UI (`canvas-ui/`).
- `test/` — Isolated unit and integration tests (`memory-observer.test.mjs`, `memory-capture.test.mjs`, `shared-guidance.test.mjs`, `mining.test.mjs`, `graduation.test.mjs`, `sanitize.test.mjs`, `update-check.test.mjs`, `canvas-server.test.mjs`).

## Guidelines

1. **Syntax & Tests**: Run `node --check` on modified `.mjs`/`.js` files and run `npm test` before committing. Add focused tests in `test/` for any new or changed module or Canvas API behavior.
2. **Privacy & Safety**: Never relax `sanitize.mjs` leak checks, managed `~/.copilot/` sync isolation, or explicit outbound confirmation gates without test coverage.
3. **Native-First Boundaries**: Keep personal and day-to-day repository memories in GitHub Copilot Memory and rely on native `~/.copilot/` loading for synced shared guidance rather than introducing a parallel recall engine.
4. **Documentation Style**: Write documentation as the current state in present tense and keep Markdown paragraphs and list items on single lines without hard-wrapping.
