---
description: Mine reusable Knowledge, Rules, and Fixes from recent historical Copilot sessions.
---

# Mine Historical Sessions (`/evo-mine`)

Mine past local Copilot App/CLI sessions for genuinely reusable `Knowledge`, `Rule`, and `Fix` experiences without waiting for issues to recur.

## Steps

1. **Fast local pre-filter**: Call `evo_mine_history` (default `{ "days": 7, "limit": 10 }`; honor any time window, repo filter, or `includeMined` flag specified by the user). Optionally supplement with `session_store_sql` (`source: "local"`) if a candidate session needs additional turn or `session_refs` context.
2. **Distill atomic candidates**: Review the returned checkpoints and high-signal turns and distill only genuinely reusable atomic English candidates (`Knowledge`, `Rule`, or `Fix`) — return zero if nothing clears the bar, and do not artificially cap or pad the count. Prioritize external platform/runtime quirks, cross-repo gotchas, non-obvious error fixes, and user workflow rules. **Skip** facts that are already obvious from reading the repo's own code or schemas, as well as one-off task edits, routine typos, and session-specific status updates. Attach verified public `https://` PR/issue/doc links when present.
3. **Deduplicate against existing store**: Call `evo_search` for each candidate topic and label every candidate as **New** or **Refine `<existing-id>`**.
4. **Confirm before writing**: Present a concise preview table/list of candidates and call `ask_user` so the user can choose which ones to **Save locally** (`scope: "local"`), **Refine**, or **Discard**. Never auto-push to a team repo without explicit confirmation.
5. **Update watermark**: After user review, call `evo_mine_history({ "markMinedIds": [...] })` with the inspected session IDs so unchanged sessions are skipped on future runs.
