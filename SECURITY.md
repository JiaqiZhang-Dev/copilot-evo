# Security Policy

## Supported Versions

Security fixes are applied to the latest commit on `main`.

| Version | Supported |
| ------- | --------- |
| `main` (latest) | Yes |
| Older commits | No |

## Reporting a Vulnerability

Please **do not** report security vulnerabilities through public GitHub issues.

Instead, report them privately using [GitHub Private Vulnerability Reporting](https://github.com/JiaqiZhang-Dev/copilot-evo/security/advisories/new). Include:

- A description of the vulnerability and its potential impact.
- Minimal steps to reproduce or a proof of concept.
- Affected files, endpoints, or configuration (if known).

You can expect an initial acknowledgment within 3 business days and regular updates until a fix is published.

## Security Model & Scope

`copilot-evo` runs locally as a GitHub Copilot CLI / Desktop plugin and is designed around local-first privacy:

- **Local-only Canvas server**: Binds strictly to `127.0.0.1`, requires a per-launch random token, and blocks cross-origin `POST` requests.
- **No external telemetry or third-party cloud storage**: Memories remain in GitHub Copilot Memory; authenticated read-only cloud memory sync reads live user and active-repository memories from `api.githubcopilot.com` (cached locally in `~/.copilot/evo/cloud-memories.json` without uploading local transcripts); configured Git and GitHub CLI operations communicate only with the user's connected private shared repository and target GitHub repositories (such as shared sync, private repo creation, and `gh pr view` graduation status checks); the only automatic unauthenticated request is a read-only plugin version check against `api.github.com` / `raw.githubusercontent.com` (cached locally in `~/.copilot/evo/update-check.json`).
- **Secret redaction & leak checks**: Outbound shared guidance is sanitized and checked for credentials, tokens, emails, and private paths before publishing.
- **Explicit confirmation**: Outbound Git pushes, shared updates/removals, local `~/.copilot/` asset deletions (with symlink and canonical-containment checks), and local/repository graduations require explicit user confirmation (`confirm: true`).

Reports involving secret leakage, path traversal in managed sync paths (`~/.copilot/instructions/evo-shared/` and manifest-tracked `~/.copilot/skills/`), command injection, or Canvas server CSRF/auth bypasses are in scope.
