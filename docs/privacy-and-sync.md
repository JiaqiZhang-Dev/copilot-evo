# Privacy, Sanitization, and Shared Guidance Sync

`copilot-evo` enforces strict local-first boundaries so raw session logs, local filesystem paths, personal memories, and credentials never leave your machine without explicit review and confirmation.

## Local State Layout

Plugin operational metadata lives locally under `~/.copilot/evo/` (or `$COPILOT_EVO_HOME`) and is never committed to Git:

| Path | Purpose | Synced to Git? |
| --- | --- | --- |
| `~/.copilot/evo/shared-config.json` | Connected private shared guidance repo slug/URL, clone path, and last sync metadata | Never shared |
| `~/.copilot/evo/shared-manifest.json` | Ownership manifest tracking Evo-managed instruction and skill paths plus conflict warnings | Never shared |
| `~/.copilot/evo/shared-usage.json` | Local per-ID votes (`evo_vote_shared`) and recall counts plus your local session activity (`sessionName`, `reason`) | Never shared directly |
| `~/.copilot/evo/shared-repos/<slug>/usage/<user>.json` | Per-user sanitized aggregate counts only (`recalls`, `upvotes`, `downvotes`, `lastUsedAt` — zero session names, IDs, repos, or reasons); published only with explicit `publishUsage` / `shareUsage` consent | Synced via Git (opt-in) |
| `~/.copilot/evo/capture-config.json` | User-selected proactive memory capture mode (`passive`, `balanced`, or `aggressive`) | Never shared |
| `~/.copilot/evo/mine-state.json` | Incremental per-session mining watermarks (`turnOffset`, `lastTimestamp`) and imported external IDs | Never shared |
| `~/.copilot/evo/graduations.json` | History of local `~/.copilot/` and repository PR graduations (`pending` until merged) | Never shared |
| `~/.copilot/evo/proposals.json` | Local AI graduation and revision proposals triggered by `vote_memory` | Never shared |
| `~/.copilot/evo/activity-log.json` | Local audit log of Evo activity events (such as removed shared guidance) shown in the **Events** tab | Never shared |
| `~/.copilot/evo/cloud-memories.json` | Local cache of live user and known repository memories fetched read-only from GitHub Copilot Memory (`api.githubcopilot.com`) | Never shared |
| `~/.copilot/evo/update-check.json` | Cached latest plugin version metadata (24-hour TTL) from read-only GitHub release/manifest checks | Never shared |
| `~/.copilot/evo/shared-repos/<slug>/` | Local Git clone of the connected private shared guidance repository | Synced via Git |

## Managed `~/.copilot/` Isolation

When pulling from a connected private shared guidance repository, Copilot Evo reconciles files exclusively inside Evo-managed locations:

- **Shared instructions**: `instructions/*.instructions.md` from the shared repo sync strictly into `~/.copilot/instructions/evo-shared/`. Personal files directly in `~/.copilot/instructions/` and `~/.copilot/copilot-instructions.md` are never modified or deleted by sync.
- **Shared skills**: `skills/<name>/` directories from the shared repo sync into `~/.copilot/skills/<name>/` and are recorded in `shared-manifest.json`. If a directory with the same name already exists and is not tracked in the manifest, sync preserves the user-authored directory untouched and records a non-blocking conflict warning in the Canvas and `evo_status`.
- **Clean disconnect**: Disconnecting a shared repository removes only manifest-tracked Evo-managed copies (when requested) and leaves all user-authored files intact.

## Consent Boundaries

1. **Passive inbound sync only**: On `onSessionStart`, Copilot Evo performs a throttled read-only pull from the connected shared repository into Evo-managed paths.
2. **Non-destructive sharing**: **Share with team** prepares a sanitized, editable copy of a Copilot Memory without modifying or deleting the original memory entry.
3. **Explicit outbound confirmation**: Publishing, updating, or removing shared guidance, deleting personal `~/.copilot/` files in the **Local** tab (guarded by strict boolean `confirm: true`, case-insensitive managed-skill protection, and symlink/canonical-containment checks), running `copilot memories import`, writing local `~/.copilot/` graduations, and opening repository `.github/` graduation PRs all require explicit user confirmation (`confirm: true`).
4. **Push-failure rollback**: If pushing a shared guidance commit fails (for example due to branch protection or permission errors), Copilot Evo resets the local clone back to its pre-commit state and keeps the local managed files consistent with the remote.
5. **Read-only cloud memory & version checks**: When authenticated (`gh auth token` or `GH_TOKEN`/`GITHUB_TOKEN`), `memory-observer.mjs` sends read-only `GET` requests to `api.githubcopilot.com` (cached locally in `~/.copilot/evo/cloud-memories.json` with a 60-second TTL and graceful offline fallback) to fetch live user and known repository memories without uploading local logs. `update-check.mjs` sends periodic unauthenticated read-only requests to `api.github.com` and `raw.githubusercontent.com` (cached for 24 hours in `~/.copilot/evo/update-check.json`) to check for newer `copilot-evo` plugin versions without uploading any user data.

## Redaction & Leak Detection (`sanitize.mjs`)

Every draft prepared for sharing and every publish or update to the shared repository passes through multi-stage sanitization:

- **Pattern Redaction (`redactString`)**: Masks Bearer tokens, OpenAI/Anthropic keys, GitHub PATs (`ghp_`, `gho_`, `github_pat_`), AWS access keys, npm/Slack tokens, JWTs, Azure connection secrets, private key blocks, URL basic-auth credentials, user home paths (`/Users/<name>`, `/home/<name>`, `C:\Users\<name>`, `c:/Users/<name>`), and email addresses (preserving `noreply@` / `@users.noreply.github.com`).
- **Active Leak Scanning (`fullLeakCheck`)**: Blocks publishing or updating shared guidance if any literal secret pattern, internal RFC-1918 IP address (`10.x`, `172.16-31.x`, `192.168.x`), or live secret environment variable value remains in the payload.
- **Validation Command Allowlist (`isValidationCommandAllowed`)**: Permits only safe verification commands (`node`, `npm`, `npx`, `pytest`, `dotnet`, `cargo`, `go test`) without shell chaining or command substitution.
- **Evidence URL Safety (`normalizeEvidenceLink`)**: Permits only public `https://` URLs without embedded credentials or private hosts (`localhost`, `127.0.0.1`, RFC-1918 IPs, `.local`) and strips sensitive query parameters (`token`, `pat`, `key`, `secret`, `sig`, `auth`).

## Shared Repository Setup

Each team stores shared `instructions/*.instructions.md` and `skills/<name>/SKILL.md` (with optional `references/*.md` files for private repo-targeted skills) in its own private Git repository:

1. **Canvas Setup (Copilot App)**: Open `/evo-canvas`, click **Connect repo**, enter your private repository (`owner/repo` or Git URL), and connect an existing repo or check **Create a new private GitHub repository** to initialize one via `gh`.
2. **CLI Setup (Copilot CLI)**: Run `/evo-sync` to interactively connect an existing private repository, create a new private GitHub repository, sync updates, or inspect conflicts.
3. **Tool Setup**: Call `evo_shared_sync` with `action: "connect"` or `action: "create_private"` and `repo: "my-org/team-copilot-guidance"`.
