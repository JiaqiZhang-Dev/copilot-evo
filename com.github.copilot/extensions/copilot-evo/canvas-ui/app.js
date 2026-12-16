(() => {
  const ARTIFACT_LABELS = {
    "path-scoped-instruction": "Path instruction",
    "always-on-instruction": "Always-on rule",
    "cross-repo-skill": "Cross-repo skill",
    "repo-targeted-skill": "Repo skill",
  };

  const ARTIFACT_SHORT = {
    "path-scoped-instruction": { label: "Path", cls: "is-path" },
    "always-on-instruction": { label: "Always-on", cls: "is-always" },
    "cross-repo-skill": { label: "Skill", cls: "is-skill" },
    "repo-targeted-skill": { label: "Repo skill", cls: "is-repo-skill" },
  };

  const ICON_SPARKLE = `<svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M7.53 1.282a.5.5 0 0 1 .94 0l1.178 3.24a2.5 2.5 0 0 0 1.494 1.494l3.24 1.178a.5.5 0 0 1 0 .94l-3.24 1.178a2.5 2.5 0 0 0-1.494 1.494l-1.178 3.24a.5.5 0 0 1-.94 0l-1.178-3.24a2.5 2.5 0 0 0-1.494-1.494L1.618 8.134a.5.5 0 0 1 0-.94l3.24-1.178a2.5 2.5 0 0 0 1.494-1.494l1.178-3.24Z"></path></svg>`;
  const ICON_FOLDER = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round" aria-hidden="true"><path d="M2.25 4.25A1 1 0 0 1 3.25 3.25h3.1l1.3 1.5h5.1a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-9.5a1 1 0 0 1-1-1v-7.5Z"/></svg>`;
  const ICON_GIT_PR = `<svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M1.5 3.25a2.25 2.25 0 1 1 3 2.122v5.256a2.251 2.251 0 1 1-1.5 0V5.372A2.25 2.25 0 0 1 1.5 3.25Zm5.677-.177L9.573.677A.25.25 0 0 1 10 .854V2.5h1A2.5 2.5 0 0 1 13.5 5v5.628a2.251 2.251 0 1 1-1.5 0V5a1 1 0 0 0-1-1h-1v1.646a.25.25 0 0 1-.427.177L7.177 3.427a.25.25 0 0 1 0-.354ZM3.75 2.5a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm0 9.5a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm8.25.75a.75.75 0 1 0 1.5 0 .75.75 0 0 0-1.5 0Z"/></svg>`;
  const ICON_PEOPLE = `<svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M2 5.5a3.5 3.5 0 1 1 5.898 2.549 5.508 5.508 0 0 1 3.034 4.084.75.75 0 1 1-1.482.235 4 4 0 0 0-7.9 0 .75.75 0 0 1-1.482-.236A5.507 5.507 0 0 1 3.102 8.05 3.493 3.493 0 0 1 2 5.5ZM11 4a3.001 3.001 0 0 1 2.22 5.018 5.01 5.01 0 0 1 2.56 3.012.749.749 0 0 1-.885.954.752.752 0 0 1-.549-.514 3.507 3.507 0 0 0-2.522-2.372.75.75 0 0 1-.574-.73v-.352a.75.75 0 0 1 .416-.672A1.5 1.5 0 0 0 11 5.5.75.75 0 0 1 11 4Zm-5.5-.5a2 2 0 1 0-.001 3.999A2 2 0 0 0 5.5 3.5Z"/></svg>`;
  const ICON_TRASH = `<svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M11 1.75V3h2.25a.75.75 0 0 1 0 1.5H2.75a.75.75 0 0 1 0-1.5H5V1.75C5 .784 5.784 0 6.75 0h2.5C10.216 0 11 .784 11 1.75ZM4.496 6.675l.66 6.6a.25.25 0 0 0 .249.225h5.19a.25.25 0 0 0 .249-.225l.66-6.6a.75.75 0 0 1 1.492.149l-.66 6.6A1.748 1.748 0 0 1 10.595 15h-5.19a1.75 1.75 0 0 1-1.741-1.575l-.66-6.6a.75.75 0 1 1 1.492-.15ZM6.5 1.75V3h3V1.75a.25.25 0 0 0-.25-.25h-2.5a.25.25 0 0 0-.25.25Z"></path></svg>`;
  const ICON_THUMB_UP = `<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5.5 7.2V13.5H3a.8.8 0 0 1-.8-.8V8a.8.8 0 0 1 .8-.8h2.5Zm0 0 2.3-4.6a1.1 1.1 0 0 1 1.9.7V6h3.2a1.1 1.1 0 0 1 1.1 1.3l-.9 5.1a1.2 1.2 0 0 1-1.2 1.1H5.5"/></svg>`;
  const ICON_THUMB_DOWN = `<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5.5 8.8V2.5H3a.8.8 0 0 0-.8.8V8a.8.8 0 0 0 .8.8h2.5Zm0 0 2.3 4.6a1.1 1.1 0 0 0 1.9-.7V10h3.2a1.1 1.1 0 0 0 1.1-1.3l-.9-5.1a1.2 1.2 0 0 0-1.2-1.1H5.5"/></svg>`;

  const AUTO_REFRESH_INTERVAL_MS = 10_000;

  let canvasToken = "";
  let snapshot = null;
  let lastSnapshotJson = "";
  let snapshotInFlightCount = 0;
  let snapshotRequestSeq = 0;
  let state = {
    tab: "memories",
    scope: "all",
    repo: "all",
    signal: "all", // all | graduate | voted | downvoted | graduated
    sort: "newest", // newest | score | votes | graduation | subject
    localKind: "all", // all | instruction | skill
    localSort: "newest", // newest | name
    sharedScope: "all", // all | cross-repo | repo
    sharedRepo: "all",
    sharedSignal: "all", // all | voted | downvoted
    sharedSort: "newest", // newest | score | votes
    eventKind: "all",
    search: "",
    selectedId: "",
  };

  let activeShareMemory = null;
  let activeShareLocalAsset = null;
  let activeShareProposal = null;
  let activeShareDraft = null;
  let shareDraftRequestSeq = 0;
  const inFlightShares = new Set();
  let activeRemoveSharedItem = null;
  let activeDeleteLocalAsset = null;
  const sharedEditPrompts = new Map();
  const localEditPrompts = new Map();
  let repoFilterTouched = false;
  let toastTimer = null;

  const $ = (id) => document.getElementById(id);

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function shortRepoName(slug) {
    if (!slug) return "";
    const parts = String(slug).split("/");
    return parts.length > 1 ? parts[parts.length - 1] : slug;
  }

  function formatLocalTime(ts) {
    if (!ts) return "";
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return String(ts);
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function formatRelativeTime(ts) {
    if (!ts) return "";
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return "";
    const diffSec = Math.max(0, Math.floor((Date.now() - d.getTime()) / 1000));
    if (diffSec < 60) return "just now";
    const mins = Math.floor(diffSec / 60);
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    if (days < 7) return `${days}d ago`;
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function formatTimePhrase(verb, ts) {
    const rel = formatRelativeTime(ts);
    if (!rel) return "";
    return /^\d{4}-\d{2}-\d{2}$/.test(rel) ? `${verb} at ${rel}` : `${verb} ${rel}`;
  }

  function formatCalendarDate(iso) {
    if (!iso) return "";
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return String(iso);
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const dateStart = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
    const diffDays = Math.round((todayStart - dateStart) / 86400000);
    if (diffDays === 0) return "Today";
    if (diffDays === 1) return "Yesterday";
    const opts =
      date.getFullYear() === now.getFullYear()
        ? { month: "short", day: "numeric" }
        : { month: "short", day: "numeric", year: "numeric" };
    return date.toLocaleDateString(undefined, opts);
  }

  function formatShortDate(iso) {
    if (!iso) return "";
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return String(iso);
    return date.toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  function renderVoteBadge(memory) {
    const up = memory.observedUpvotes || 0;
    const down = memory.observedDownvotes || 0;
    if (up === 0 && down === 0) return "";
    const title = `Voted (up): ${up} · Downvoted: ${down}`;
    return `<span class="vote-stat" title="${escapeHtml(title)}"><span class="vote-up">${up}</span><span class="meta-dot">/</span><span class="${down > 0 ? "vote-down" : "seen-label"}">${down}</span></span>`;
  }

  async function copyText(text, label = "Copied to clipboard.") {
    try {
      await navigator.clipboard.writeText(text);
      showToast(label);
    } catch {
      showToast("Copy unavailable in this browser context.", true);
    }
  }

  function showToast(message, optionsOrIsError = false) {
    const opts =
      typeof optionsOrIsError === "object" && optionsOrIsError !== null
        ? optionsOrIsError
        : { variant: optionsOrIsError ? "error" : "default" };
    const variant = opts.variant || "default";
    const durationMs = Number(opts.durationMs) || 4200;
    const el = $("toast");
    el.innerHTML = "";
    const textSpan = document.createElement("span");
    textSpan.className = "toast-text";
    textSpan.textContent = message;
    el.appendChild(textSpan);
    if (opts.actionLabel && typeof opts.onAction === "function") {
      const actionBtn = document.createElement("button");
      actionBtn.type = "button";
      actionBtn.className = "toast-action";
      actionBtn.textContent = opts.actionLabel;
      actionBtn.addEventListener("click", () => {
        el.classList.add("hidden");
        if (toastTimer) clearTimeout(toastTimer);
        opts.onAction();
      });
      el.appendChild(actionBtn);
    }
    el.classList.toggle("toast-error", variant === "error");
    el.classList.toggle("toast-success", variant === "success");
    el.classList.remove("hidden");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add("hidden"), durationMs);
  }

  function setModalError(errorId, message = "") {
    const el = $(errorId);
    if (!el) return;
    if (message) {
      el.textContent = message;
      el.classList.remove("hidden");
    } else {
      el.textContent = "";
      el.classList.add("hidden");
    }
  }

  function openModal(id) {
    $(id).classList.remove("hidden");
  }

  function closeModal(id) {
    $(id).classList.add("hidden");
  }

  async function apiGet(path) {
    const res = await fetch(path, { cache: "no-store" });
    if (!res.ok) throw new Error(`Request failed (${res.status})`);
    return res.json();
  }

  async function apiPost(path, payload = {}) {
    let res;
    try {
      res = await fetch(path, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Evo-Token": canvasToken,
        },
        body: JSON.stringify(payload),
      });
    } catch (err) {
      throw new Error(`Canvas server unreachable (${err?.message || "network error"}). Try reopening the Canvas.`);
    }
    const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
    if (!res.ok || data?.ok === false) {
      throw new Error(data?.error || `Request failed (${res.status})`);
    }
    return data;
  }

  function getRepoCounts(memories) {
    const map = new Map();
    for (const m of memories || []) {
      if (m.scope === "repository" && m.repository) {
        map.set(m.repository, (map.get(m.repository) || 0) + 1);
      }
    }
    const currentRepo = snapshot?.currentRepo || "";
    if (currentRepo && !map.has(currentRepo)) {
      map.set(currentRepo, 0);
    }
    return [...map.entries()]
      .sort((a, b) => {
        if (currentRepo && a[0] === currentRepo) return -1;
        if (currentRepo && b[0] === currentRepo) return 1;
        if (b[1] !== a[1]) return b[1] - a[1];
        return a[0].localeCompare(b[0]);
      });
  }

  function getScopedMemoriesBase() {
    const list = snapshot?.observedMemories?.memories || [];
    return list.filter((m) => {
      if (state.scope !== "all" && m.scope !== state.scope) return false;
      if (state.repo !== "all") {
        if (state.scope === "repository") {
          if ((m.repository || "") !== state.repo) return false;
        } else if (state.scope === "all") {
          if (m.scope === "repository" && (m.repository || "") !== state.repo) return false;
        }
      }
      return true;
    });
  }

  function tsMs(iso) {
    if (!iso) return 0;
    const ms = Date.parse(iso);
    return Number.isFinite(ms) ? ms : 0;
  }

  function cmpText(a, b) {
    return String(a || "").localeCompare(String(b || ""), undefined, { sensitivity: "base" });
  }

  function isMemoryShared(memory) {
    return getGraduationsForMemory(memory.id).some((g) => g.status === "shared");
  }

  function isMemoryGraduatedOnly(memory) {
    return getGraduationsForMemory(memory.id).some(
      (g) => g.status === "applied" || g.status === "merged" || g.status === "pending"
    );
  }

  function isMemoryGraduatedOrPending(memory) {
    return isMemoryGraduatedOnly(memory) || isMemoryShared(memory);
  }

  function computeMemoryScore(m) {
    const up = Number(m.observedUpvotes) || 0;
    const down = Number(m.observedDownvotes) || 0;
    const reliability =
      up + down === 0
        ? 40
        : Math.max(
            0,
            Math.min(100, Math.round(((up + 0.5) / (up + down + 1)) * 75 + Math.min(25, up * 2.5) - down * 12)),
          );

    const sessions = getSessionCount(m);
    const recall = sessions > 0 ? Math.min(100, Math.round(Math.log2(sessions + 1) * 28)) : 10;

    const factLen = String(m.fact || "").trim().length;
    const hasSubject = String(m.subject || "").trim().length >= 3;
    const hasEvidence =
      (Array.isArray(m.citations) ? m.citations.length > 0 : String(m.citations || "").trim().length > 0) ||
      String(m.reason || "").trim().length >= 10;
    const clarity = Math.min(100, (factLen >= 25 ? 50 : 25) + (hasSubject ? 20 : 0) + (hasEvidence ? 30 : 0));

    const ts = m.lastSeenAt || m.firstSeenAt;
    let freshness = 50;
    if (ts) {
      const ageDays = Math.max(0, (Date.now() - new Date(ts).getTime()) / 86400000);
      if (Number.isFinite(ageDays)) {
        freshness = ageDays <= 3 ? 100 : ageDays <= 7 ? 85 : ageDays <= 14 ? 70 : ageDays <= 30 ? 55 : 40;
      }
    }

    const total = Number((reliability * 0.45 + recall * 0.25 + clarity * 0.15 + freshness * 0.15).toFixed(1));
    const tooltip = [
      `Score ${total.toFixed(1)}`,
      `• Verification ${reliability} × 45% (${(reliability * 0.45).toFixed(1)})`,
      `• Recall ${recall} × 25% (${(recall * 0.25).toFixed(1)})`,
      `• Clarity ${clarity} × 15% (${(clarity * 0.15).toFixed(1)})`,
      `• Freshness ${freshness} × 15% (${(freshness * 0.15).toFixed(1)})`,
    ].join("\n");

    return { total, text: total.toFixed(1), tooltip };
  }

  function computeSharedScore(item) {
    const up = Number(item.upvotes) || 0;
    const down = Number(item.downvotes) || 0;
    const reliability =
      up + down === 0
        ? 40
        : Math.max(
            0,
            Math.min(100, Math.round(((up + 0.5) / (up + down + 1)) * 75 + Math.min(25, up * 2.5) - down * 12)),
          );

    const bodyLen = String(item.body || item.description || "").trim().length;
    const hasTitle = String(item.title || "").trim().length >= 3;
    const hasScope = Boolean(item.targetRepo || item.applyTo);
    const clarity = Math.min(100, (bodyLen >= 25 ? 50 : 25) + (hasTitle ? 20 : 0) + (hasScope ? 30 : 0));

    const ts = item.lastUsedAt || item.updatedAt;
    let freshness = 50;
    if (ts) {
      const ageDays = Math.max(0, (Date.now() - new Date(ts).getTime()) / 86400000);
      if (Number.isFinite(ageDays)) {
        freshness = ageDays <= 3 ? 100 : ageDays <= 7 ? 85 : ageDays <= 14 ? 70 : ageDays <= 30 ? 55 : 40;
      }
    }

    const total = Number((reliability * 0.6 + clarity * 0.2 + freshness * 0.2).toFixed(1));
    const tooltip = [
      `Score ${total.toFixed(1)}`,
      `• Verification ${reliability} × 60% (${(reliability * 0.6).toFixed(1)})`,
      `• Clarity ${clarity} × 20% (${(clarity * 0.2).toFixed(1)})`,
      `• Freshness ${freshness} × 20% (${(freshness * 0.2).toFixed(1)})`,
    ].join("\n");

    return { total, text: total.toFixed(1), tooltip };
  }

  function renderScoreRing(score, titleText = "") {
    const val = Math.max(0, Math.min(100, Number(score || 0)));
    const r = 17;
    const circ = 2 * Math.PI * r;
    const dash = ((val / 100) * circ).toFixed(1);
    const svg = `
      <svg class="score-ring" viewBox="0 0 44 44" aria-label="Score ${Math.round(val)}">
        <circle cx="22" cy="22" r="${r}" fill="none" stroke="rgba(9, 105, 218, 0.15)" stroke-width="3.5" />
        <circle cx="22" cy="22" r="${r}" fill="none" stroke="var(--accent)" stroke-width="3.5"
          stroke-linecap="round" stroke-dasharray="${dash} ${circ.toFixed(1)}" transform="rotate(-90 22 22)" />
        <text x="22" y="25.5" text-anchor="middle" fill="var(--accent)" font-size="11" font-weight="700" font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace">${Math.round(val)}</text>
      </svg>`;
    return titleText
      ? `<span class="score-ring-wrap" title="${escapeHtml(titleText)}">${svg}</span>`
      : svg;
  }

  const PROPOSAL_TARGET_LABELS = {
    "local-instruction": "Local instruction",
    "local-skill": "Local skill",
    "repo-pr": "Repo PR",
    share: "Share with team",
    update: "Update memory",
    delete: "Delete memory",
  };

  function getOpenProposalForMemory(memoryId) {
    return (snapshot?.proposals || []).find((p) => p.memoryId === memoryId && p.status === "open") || null;
  }

  // Ready to graduate is driven by open AI proposals recorded on vote_memory upvotes.
  function isGraduationProposal(memory) {
    if (isMemoryGraduatedOrPending(memory)) return false;
    const p = getOpenProposalForMemory(memory.id);
    return Boolean(p && p.kind === "graduate");
  }

  function isReviseProposal(memory) {
    const p = getOpenProposalForMemory(memory.id);
    return Boolean(p && p.kind === "revise");
  }

  function getSessionCount(memory) {
    return Array.isArray(memory.sessionIds) ? memory.sessionIds.length : 0;
  }

  function formatSessionCount(count) {
    if (!count) return "";
    return count >= 10 ? "10+ sessions" : `${count} session${count === 1 ? "" : "s"}`;
  }

  function getFilteredMemories() {
    const base = getScopedMemoriesBase();
    const q = state.search.trim().toLowerCase();
    const filtered = base.filter((m) => {
      if (state.signal === "graduate" && !isGraduationProposal(m)) return false;
      if (state.signal === "revise" && !isReviseProposal(m)) return false;
      if (state.signal === "voted" && !((m.observedUpvotes || 0) > 0 || (m.observedDownvotes || 0) > 0)) return false;
      if (state.signal === "downvoted" && !(m.observedDownvotes > 0)) return false;
      if (state.signal === "graduated" && !isMemoryGraduatedOnly(m)) return false;
      if (state.signal === "shared" && !isMemoryShared(m)) return false;
      if (!q) return true;
      const citeText = Array.isArray(m.citations) ? m.citations.join(" ") : String(m.citations || "");
      const hay = `${m.subject} ${m.fact} ${m.reason} ${m.repository || ""} ${citeText}`.toLowerCase();
      return hay.includes(q);
    });

    const sorted = [...filtered];
    // Use a finite sentinel so subtracting two missing ranks yields 0 instead of NaN.
    const cloudRankVal = (m) => (Number.isInteger(m?.cloudRank) ? m.cloudRank : Number.MAX_SAFE_INTEGER);
    if (state.sort === "score") {
      sorted.sort((a, b) => {
        const scoreDiff = computeMemoryScore(b).total - computeMemoryScore(a).total;
        if (Math.abs(scoreDiff) > 0.05) return scoreDiff;
        const upDiff = (b.observedUpvotes || 0) - (a.observedUpvotes || 0);
        if (upDiff !== 0) return upDiff;
        const rankDiff = cloudRankVal(a) - cloudRankVal(b);
        if (rankDiff !== 0) return rankDiff;
        return cmpText(a.subject, b.subject);
      });
    } else if (state.sort === "votes") {
      sorted.sort((a, b) => {
        const upDiff = (b.observedUpvotes || 0) - (a.observedUpvotes || 0);
        if (upDiff !== 0) return upDiff;
        const downDiff = (a.observedDownvotes || 0) - (b.observedDownvotes || 0);
        if (downDiff !== 0) return downDiff;
        const sessDiff = getSessionCount(b) - getSessionCount(a);
        if (sessDiff !== 0) return sessDiff;
        return cmpText(a.subject, b.subject);
      });
    } else if (state.sort === "graduation") {
      sorted.sort((a, b) => {
        const gradDiff = Number(isGraduationProposal(b)) - Number(isGraduationProposal(a));
        if (gradDiff !== 0) return gradDiff;
        const upDiff = (b.observedUpvotes || 0) - (a.observedUpvotes || 0);
        if (upDiff !== 0) return upDiff;
        const sessDiff = getSessionCount(b) - getSessionCount(a);
        if (sessDiff !== 0) return sessDiff;
        return cmpText(a.subject, b.subject);
      });
    } else if (state.sort === "newest") {
      // Within a single cloud-synced bucket (User view or a single Repo filter), GitHub's /recent
      // order (cloudRank: 0 = newest) is the true server recency order even when all items share
      // the same firstSeenAt timestamp from their initial sync.
      const bucketKeyOf = (m) =>
        m.scope === "repository" ? `repo:${String(m.repository || "").toLowerCase()}` : "user";
      const firstBucket = sorted.length ? bucketKeyOf(sorted[0]) : "";
      const isSingleBucket = Boolean(firstBucket) && sorted.every((m) => bucketKeyOf(m) === firstBucket);
      const hasCloudRanks = isSingleBucket && sorted.some((m) => Number.isInteger(m.cloudRank));
      if (hasCloudRanks) {
        const cloudMeta = snapshot?.observedMemories?.cloud || {};
        const bucketFetchedIso =
          firstBucket === "user"
            ? cloudMeta.userFetchedAt || ""
            : cloudMeta.repoFetchedAt?.[firstBucket.slice(5)] || "";
        const bucketFetchedMs = tsMs(bucketFetchedIso);
        const newestGroup = (m) => {
          if (Number.isInteger(m.cloudRank)) return 1;
          return bucketFetchedMs > 0 && tsMs(m.firstSeenAt) > bucketFetchedMs ? 0 : 2;
        };
        sorted.sort((a, b) => {
          const groupDiff = newestGroup(a) - newestGroup(b);
          if (groupDiff !== 0) return groupDiff;
          if (Number.isInteger(a.cloudRank) && Number.isInteger(b.cloudRank)) {
            const rankDiff = a.cloudRank - b.cloudRank;
            if (rankDiff !== 0) return rankDiff;
          }
          const firstDiff = tsMs(b.firstSeenAt) - tsMs(a.firstSeenAt);
          if (firstDiff !== 0) return firstDiff;
          const upDiff = (b.observedUpvotes || 0) - (a.observedUpvotes || 0);
          if (upDiff !== 0) return upDiff;
          return cmpText(a.subject, b.subject);
        });
      } else {
        sorted.sort((a, b) => {
          const firstDiff = tsMs(b.firstSeenAt) - tsMs(a.firstSeenAt);
          if (firstDiff !== 0) return firstDiff;
          const rankDiff = cloudRankVal(a) - cloudRankVal(b);
          if (rankDiff !== 0) return rankDiff;
          const upDiff = (b.observedUpvotes || 0) - (a.observedUpvotes || 0);
          if (upDiff !== 0) return upDiff;
          return cmpText(a.subject, b.subject);
        });
      }
    } else if (state.sort === "subject") {
      sorted.sort((a, b) => {
        const subjDiff = cmpText(a.subject, b.subject);
        if (subjDiff !== 0) return subjDiff;
        return cmpText(a.repository, b.repository);
      });
    }
    return sorted;
  }

  function getScopedSharedBase() {
    const list = snapshot?.shared?.items || [];
    return list.filter((item) => {
      if (item.filteredByRepo) return false;
      const isRepo = Boolean(item.targetRepo);
      if (state.sharedScope === "cross-repo" && isRepo) return false;
      if (state.sharedScope === "repo" && !isRepo) return false;
      if (state.sharedRepo !== "all" && (item.targetRepo || "") !== state.sharedRepo) return false;
      return true;
    });
  }

  function getFilteredShared() {
    const list = getScopedSharedBase();
    const q = state.search.trim().toLowerCase();
    const filtered = list.filter((item) => {
      if (state.sharedSignal === "voted" && (Number(item.upvotes) || 0) <= 0 && (Number(item.downvotes) || 0) <= 0) return false;
      if (state.sharedSignal === "downvoted" && (Number(item.downvotes) || 0) <= 0) return false;
      if (!q) return true;
      const hay = `${item.id || ""} ${item.title} ${item.author || ""} ${item.slug || ""} ${item.relativePath} ${item.description} ${item.applyTo} ${item.targetRepo} ${item.content}`.toLowerCase();
      return hay.includes(q);
    });
    const sorted = [...filtered];
    if (state.sharedSort === "votes") {
      sorted.sort((a, b) => {
        const diff = (Number(b.upvotes) || 0) - (Number(a.upvotes) || 0);
        if (diff !== 0) return diff;
        return computeSharedScore(b).total - computeSharedScore(a).total;
      });
    } else if (state.sharedSort === "newest") {
      sorted.sort((a, b) => {
        const diff = tsMs(b.updatedAt) - tsMs(a.updatedAt);
        if (diff !== 0) return diff;
        return cmpText(a.title || a.relativePath, b.title || b.relativePath);
      });
    } else {
      sorted.sort((a, b) => {
        const diff = computeSharedScore(b).total - computeSharedScore(a).total;
        if (diff !== 0) return diff;
        return (a.title || a.relativePath).localeCompare(b.title || b.relativePath);
      });
    }
    return sorted;
  }

  function renderSharedSubbar() {
    const left = $("shared-subbar-left");
    const repoSelect = $("shared-repo-filter");
    const allShared = snapshot?.shared?.items || [];
    const activeShared = allShared.filter((i) => !i.filteredByRepo);
    const repoCounts = new Map();
    for (const item of activeShared) {
      if (!item.targetRepo) continue;
      repoCounts.set(item.targetRepo, (repoCounts.get(item.targetRepo) || 0) + 1);
    }
    const repoEntries = Array.from(repoCounts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    repoSelect.innerHTML = `<option value="all">All repos (${repoEntries.length})</option>${repoEntries
      .map(([repo, count]) => `<option value="${escapeHtml(repo)}">${escapeHtml(shortRepoName(repo))} (${count})</option>`)
      .join("")}`;
    const validRepo = repoEntries.some(([r]) => r === state.sharedRepo);
    if (!validRepo) state.sharedRepo = "all";
    repoSelect.value = state.sharedRepo;
    repoSelect.classList.toggle("is-filtered", state.sharedRepo !== "all");
    repoSelect.classList.toggle("hidden", repoEntries.length === 0 || state.sharedScope === "cross-repo");
    $("shared-sort").value = state.sharedSort;

    const base = getScopedSharedBase();
    const votedCount = base.filter((i) => (Number(i.upvotes) || 0) > 0 || (Number(i.downvotes) || 0) > 0).length;
    const downvotedCount = base.filter((i) => (Number(i.downvotes) || 0) > 0).length;

    if (state.sharedSignal === "downvoted" && downvotedCount === 0) state.sharedSignal = "all";

    const chips = [
      `<button class="chip${state.sharedSignal === "all" ? " active" : ""}" type="button" data-shared-signal="all">All</button>`,
      `<button class="chip${state.sharedSignal === "voted" ? " active" : ""}" type="button" data-shared-signal="voted" title="Show shared items with local votes">Voted <span class="chip-count">${votedCount}</span></button>`,
    ];
    if (downvotedCount > 0 || state.sharedSignal === "downvoted") {
      chips.push(
        `<button class="chip${state.sharedSignal === "downvoted" ? " active" : ""}" type="button" data-shared-signal="downvoted" title="Show shared items downvoted locally">Downvoted <span class="chip-count">${downvotedCount}</span></button>`
      );
    }
    left.innerHTML = chips.join("");
    left.querySelectorAll("[data-shared-signal]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.sharedSignal = btn.dataset.sharedSignal;
        state.selectedId = "";
        render();
      });
    });
  }

  function getGraduationsForMemory(memoryId) {
    return (snapshot?.graduations || []).filter((g) => g.sourceId === memoryId);
  }

  function getGraduationsForShared(relativePath) {
    return (snapshot?.graduations || []).filter((g) => g.sourceId === relativePath);
  }

  function renderMemoriesSubbar() {
    const left = $("memories-subbar-left");
    const repoSelect = $("repo-filter");
    const allMemories = snapshot?.observedMemories?.memories || [];
    const repoEntries = getRepoCounts(allMemories);
    const currentRepo = snapshot?.currentRepo || "";

    // Keep dropdown options synced with live counts.
    repoSelect.innerHTML = `<option value="all">All repos (${repoEntries.length})</option>${repoEntries
      .map(([repo, count]) => `<option value="${escapeHtml(repo)}">${escapeHtml(shortRepoName(repo))} (${count})</option>`)
      .join("")}`;
    const validRepo = repoEntries.some(([r]) => r === state.repo);
    if (!validRepo) state.repo = "all";
    repoSelect.value = state.repo;
    repoSelect.classList.toggle("is-filtered", state.repo !== "all");

    const base = getScopedMemoriesBase();
    const gradProposalCount = base.filter((m) => isGraduationProposal(m)).length;
    const reviseProposalCount = base.filter((m) => isReviseProposal(m)).length;
    const votedCount = base.filter((m) => (m.observedUpvotes || 0) > 0 || (m.observedDownvotes || 0) > 0).length;
    const downvotedCount = base.filter((m) => (m.observedDownvotes || 0) > 0).length;
    const gradCount = base.filter((m) => isMemoryGraduatedOnly(m)).length;
    const sharedCount = base.filter((m) => isMemoryShared(m)).length;

    // Reset stale signal filter if no items exist for it.
    if (state.signal === "graduate" && gradProposalCount === 0) state.signal = "all";
    if (state.signal === "revise" && reviseProposalCount === 0) state.signal = "all";
    if (state.signal === "downvoted" && downvotedCount === 0) state.signal = "all";
    if (state.signal === "graduated" && gradCount === 0) state.signal = "all";
    if (state.signal === "shared" && sharedCount === 0) state.signal = "all";

    const buildSignalChips = (includeAllChip) => {
      const chips = [];
      if (includeAllChip) {
        chips.push(
          `<button class="chip${state.signal === "all" ? " active" : ""}" type="button" data-signal="all">All</button>`
        );
      }
      if (gradProposalCount > 0) {
        chips.push(
          `<button class="chip${state.signal === "graduate" ? " active" : ""}" type="button" data-signal="graduate" title="AI-proposed candidates ready to graduate or share">Ready to graduate <span class="chip-count">${gradProposalCount}</span></button>`
        );
      }
      if (reviseProposalCount > 0) {
        chips.push(
          `<button class="chip${state.signal === "revise" ? " active" : ""}" type="button" data-signal="revise" title="Downvoted memories with an AI proposal to update or delete">Needs review <span class="chip-count">${reviseProposalCount}</span></button>`
        );
      }
      if (downvotedCount > 0) {
        chips.push(
          `<button class="chip${state.signal === "downvoted" ? " active" : ""}" type="button" data-signal="downvoted" title="Show memories downvoted locally">Downvoted <span class="chip-count">${downvotedCount}</span></button>`
        );
      }
      if (gradCount > 0) {
        chips.push(
          `<button class="chip${state.signal === "graduated" ? " active" : ""}" type="button" data-signal="graduated">Graduated <span class="chip-count">${gradCount}</span></button>`
        );
      }
      if (sharedCount > 0) {
        chips.push(
          `<button class="chip${state.signal === "shared" ? " active" : ""}" type="button" data-signal="shared">Shared <span class="chip-count">${sharedCount}</span></button>`
        );
      }
      if (votedCount > 0 || state.signal === "voted") {
        chips.push(
          `<button class="chip${state.signal === "voted" ? " active" : ""}" type="button" data-signal="voted" title="Show memories with local votes">Voted <span class="chip-count">${votedCount}</span></button>`
        );
      }
      return chips.join("");
    };

    if (state.scope === "user") {
      repoSelect.classList.add("hidden");
      left.innerHTML = `${buildSignalChips(true)}<span class="chip-sep" aria-hidden="true"></span><span class="subbar-hint">Personal cross-repo rules · click to graduate to ~/.copilot/ or share</span>`;
    } else if (state.scope === "repository") {
      const useRepoPills = repoEntries.length > 0 && repoEntries.length <= 8;
      repoSelect.classList.toggle("hidden", useRepoPills || repoEntries.length === 0);
      if (useRepoPills) {
        const repoTotal = repoEntries.reduce((sum, [, c]) => sum + c, 0);
        const repoPills = [
          `<button class="chip${state.repo === "all" ? " active" : ""}" type="button" data-repo-pill="all">All repos <span class="chip-count">${repoTotal}</span></button>`,
          ...repoEntries.map(([repo, count]) => {
            const active = state.repo === repo ? " active" : "";
            const isCurrent = currentRepo && repo === currentRepo;
            const dot = isCurrent ? `<span class="chip-dot" title="Current workspace repository"></span>` : "";
            return `<button class="chip${active}" type="button" data-repo-pill="${escapeHtml(repo)}" title="${escapeHtml(repo)}">${dot}${escapeHtml(shortRepoName(repo))} <span class="chip-count">${count}</span></button>`;
          }),
        ].join("");
        const sig = buildSignalChips(false);
        left.innerHTML = sig ? `${repoPills}<span class="chip-sep" aria-hidden="true"></span>${sig}` : repoPills;
      } else {
        left.innerHTML = buildSignalChips(true);
      }
    } else {
      repoSelect.classList.toggle("hidden", repoEntries.length === 0);
      left.innerHTML = buildSignalChips(true);
    }

    left.querySelectorAll("[data-signal]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const val = btn.dataset.signal;
        if (state.scope === "repository" && val !== "all" && state.signal === val) {
          state.signal = "all";
        } else {
          state.signal = val;
        }
        render();
      });
    });

    left.querySelectorAll("[data-repo-pill]").forEach((btn) => {
      btn.addEventListener("click", () => {
        repoFilterTouched = true;
        state.repo = btn.dataset.repoPill;
        render();
        if (state.repo !== "all") loadSnapshot(false, { background: true }).catch(() => {});
      });
    });
  }

  function renderHeader() {
    if (!snapshot) return;
    const { counts, shared, currentRepo } = snapshot;
    const localCount = counts.local ?? (snapshot.localAssets || []).length;
    const parts = [`${counts.memories} memories`, `${localCount} local`, `${counts.shared} shared`];
    if (shared.connected && shared.config?.repo) {
      parts.push(shared.config.repo);
      if (shared.config.lastSyncAt) parts.push(`synced ${formatShortDate(shared.config.lastSyncAt)}`);
    } else {
      parts.push("not connected");
    }
    if (currentRepo) parts.push(currentRepo);
    const telemetry = $("telemetry-line");
    telemetry.textContent = parts.join(" · ");
    telemetry.title = telemetry.textContent;

    const activeSharedCount = (snapshot.shared?.items || []).filter((i) => !i.ignored && !i.filteredByRepo).length;
    $("count-memories").textContent = String(counts.memories);
    $("count-local").textContent = String(localCount);
    $("count-shared").textContent = String(snapshot.shared?.connected ? activeSharedCount : counts.shared);
    $("count-events").textContent = String(counts.events || 0);
    $("conflict-dot").classList.toggle("hidden", !(counts.conflicts > 0));

    // Scope, local kind, & shared kind counts on the left segmented switches.
    const allMemories = snapshot.observedMemories?.memories || [];
    const userMemCount = allMemories.filter((m) => m.scope === "user").length;
    const repoMemCount =
      state.repo !== "all"
        ? allMemories.filter((m) => m.scope === "repository" && (m.repository || "") === state.repo).length
        : allMemories.filter((m) => m.scope === "repository").length;
    $("scope-count-all").textContent = String(userMemCount + repoMemCount);
    $("scope-count-user").textContent = String(userMemCount);
    $("scope-count-repo").textContent = String(repoMemCount);

    const localItems = snapshot.localAssets || [];
    const localInstCount = localItems.filter((a) => a.kind === "instruction").length;
    const localSkillCount = localItems.filter((a) => a.kind === "skill").length;
    $("local-count-all").textContent = String(localItems.length);
    $("local-count-instructions").textContent = String(localInstCount);
    $("local-count-skills").textContent = String(localSkillCount);

    const sharedItems = snapshot.shared?.items || [];
    const crossSharedCount = sharedItems.filter((i) => !i.targetRepo).length;
    const repoSharedCount = sharedItems.filter((i) => Boolean(i.targetRepo)).length;
    $("shared-count-all").textContent = String(sharedItems.length);
    $("shared-count-cross").textContent = String(crossSharedCount);
    $("shared-count-repo").textContent = String(repoSharedCount);

    $("shared-repo-label").textContent = shared.connected ? "Sync" : "Connect";
    $("shared-repo-caret")?.classList.toggle("hidden", !shared.connected);

    // Capture mode & unmined sessions indicator.
    const captureMode = snapshot.capture?.mode || "balanced";
    const captureLabels = { passive: "Passive", balanced: "Balanced", aggressive: "Aggressive" };
    $("capture-mode-label").textContent = `Memory: ${captureLabels[captureMode] || "Balanced"}`;
    document.querySelectorAll("#capture-menu [data-capture-mode]").forEach((btn) => {
      const active = btn.dataset.captureMode === captureMode;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-checked", String(active));
    });

    const unmined = Number(snapshot.mining?.unminedSessions || 0);
    const mineBadge = $("mine-unmined-badge");
    if (mineBadge) {
      mineBadge.textContent = unmined > 99 ? "99+" : String(unmined);
      mineBadge.classList.toggle("hidden", unmined <= 0);
    }
    const mineNowDesc = $("mine-now-desc");
    if (mineNowDesc) {
      mineNowDesc.textContent =
        unmined > 0
          ? `${unmined} unmined session${unmined === 1 ? "" : "s"} ready to scan`
          : "Launch a dedicated session for unmined turns";
    }

    const pluginUpdate = snapshot.pluginUpdate || null;
    const showUpdate = Boolean(pluginUpdate?.updateAvailable && !pluginUpdate?.dismissed);
    const updateWrap = $("update-menu-wrap");
    if (updateWrap) {
      updateWrap.classList.toggle("hidden", !showUpdate);
      if (showUpdate) {
        const latest = String(pluginUpdate.latestVersion || "");
        const current = String(pluginUpdate.currentVersion || "");
        $("update-badge-label").textContent = latest ? `v${latest}` : "Update";
        $("update-cmd-desc").textContent = pluginUpdate.updateCommand || "copilot plugin update copilot-evo";
        $("update-version-desc").textContent = current && latest ? `v${current} → v${latest}` : "See what changed";
        const rawReleaseUrl = String(pluginUpdate.releaseUrl || "");
        $("link-update-release").href = rawReleaseUrl.startsWith("https://github.com/")
          ? rawReleaseUrl
          : "https://github.com/JiaqiZhang-Dev/copilot-evo/blob/main/CHANGELOG.md";
      }
    }

    const baseSettingsUrl = snapshot.observedMemories?.settingsUrl || "https://github.com/settings/copilot/memory";
    const settingsUrl =
      state.scope === "repository" && state.repo !== "all"
        ? buildRepoMemorySettingsUrl(state.repo) || baseSettingsUrl
        : baseSettingsUrl;
    const settingsLink = $("github-settings-link");
    settingsLink.href = settingsUrl;
    settingsLink.classList.toggle("hidden", state.tab !== "memories");
    const sessionsScanned = snapshot.observedMemories?.sessionsScanned || 0;
    const cloudSynced = Boolean(snapshot.observedMemories?.cloud?.userSynced);
    $("sessions-scanned-label").textContent = cloudSynced
      ? `Cloud + ${sessionsScanned} sessions`
      : `${sessionsScanned} sessions`;
    if (snapshot.observedMemories?.caveat) {
      settingsLink.title = snapshot.observedMemories.caveat;
    }

    $("tab-memories").classList.toggle("active", state.tab === "memories");
    $("tab-memories").setAttribute("aria-selected", String(state.tab === "memories"));
    $("tab-local").classList.toggle("active", state.tab === "local");
    $("tab-local").setAttribute("aria-selected", String(state.tab === "local"));
    $("tab-shared").classList.toggle("active", state.tab === "shared");
    $("tab-shared").setAttribute("aria-selected", String(state.tab === "shared"));
    $("tab-events").classList.toggle("active", state.tab === "events");
    $("tab-events").setAttribute("aria-selected", String(state.tab === "events"));

    $("memories-scope-switch").classList.toggle("hidden", state.tab !== "memories");
    $("memories-sort").classList.toggle("hidden", state.tab !== "memories");
    $("memories-subbar").classList.toggle("hidden", state.tab !== "memories");
    $("local-kind-switch").classList.toggle("hidden", state.tab !== "local");
    $("local-subbar").classList.toggle("hidden", state.tab !== "local");
    $("shared-scope-switch").classList.toggle("hidden", state.tab !== "shared");
    $("shared-subbar").classList.toggle("hidden", state.tab !== "shared");
    $("events-filters").classList.toggle("hidden", state.tab !== "events");
    $("search-input").placeholder =
      state.tab === "memories"
        ? "Search subject, fact, or repo…"
        : state.tab === "local"
          ? "Search local instructions, skills, or paths…"
          : state.tab === "events"
            ? "Search events by subject, action, or repo…"
            : "Search shared guidance, repo, or author…";

    $("memories-sort").value = state.sort;
    $("local-sort").value = state.localSort;

    document.querySelectorAll("#memories-scope-switch .seg").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.scope === state.scope);
    });
    document.querySelectorAll("#local-kind-switch .seg").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.localKind === state.localKind);
    });
    document.querySelectorAll("#shared-scope-switch .seg").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.sharedScope === state.sharedScope);
    });
    document.querySelectorAll("#events-filters .chip").forEach((chip) => {
      chip.classList.toggle("active", chip.dataset.eventKind === state.eventKind);
    });

    if (state.tab === "memories") {
      renderMemoriesSubbar();
    } else if (state.tab === "shared") {
      renderSharedSubbar();
    }
  }

  function renderBanner() {
    const slot = $("banner-slot");
    slot.className = "banner-slot hidden";
    slot.innerHTML = "";
    if (!snapshot) return;

    const conflicts = snapshot.shared?.conflicts || [];
    const syncErr = snapshot.shared?.config?.lastSyncError || "";
    if (syncErr) {
      slot.className = "banner-slot";
      slot.innerHTML = `<span class="banner-text"><strong>Last sync failed:</strong> ${escapeHtml(syncErr)}</span>`;
    } else if (state.tab === "shared" && conflicts.length > 0) {
      slot.className = "banner-slot";
      slot.innerHTML = `
        <span class="banner-text">
          <strong>${conflicts.length} managed-path conflict(s) skipped:</strong>
          ${conflicts.map((c) => `<code>${escapeHtml(c.localPath)}</code>`).join(", ")} (user-authored files preserved).
        </span>
      `;
    }
  }

  function renderMemoriesList(items) {
    const container = $("item-list");
    const scopedTotal = getScopedMemoriesBase().length;
    $("memories-shown-count").textContent =
      items.length === scopedTotal ? `${items.length}` : `${items.length} of ${scopedTotal}`;

    if (!items.length) {
      container.innerHTML = `
        <div class="empty-state">
          <h3>No observed memories match</h3>
          <p>Adjust your search or filters, or run <strong>Mine</strong> to extract durable memories from recent local Copilot sessions.</p>
        </div>
      `;
      return;
    }

    const rows = items
      .map((m, idx) => {
        const selected = m.id === state.selectedId ? " selected" : "";
        const isRepo = m.scope === "repository";
        const originBadge = isRepo
          ? `<span class="row-kind is-repo" title="Repository memory · ${escapeHtml(m.repository || "unknown")}">Repo</span>`
          : `<span class="row-kind is-user" title="User memory — applies across all repositories">User</span>`;

        const grads = getGraduationsForMemory(m.id);
        const openProposal = getOpenProposalForMemory(m.id);
        const gradPill = grads.some((g) => g.status === "merged" || g.status === "applied")
          ? `<span class="status-tag"><span class="status-dot is-ok"></span>Graduated</span>`
          : grads.some((g) => g.status === "shared")
            ? `<span class="status-tag"><span class="status-dot is-ok"></span>Shared</span>`
            : grads.some((g) => g.status === "pending")
              ? `<span class="status-tag"><span class="status-dot is-warn"></span>PR pending</span>`
            : openProposal && openProposal.kind === "revise"
              ? `<span class="status-tag is-revise" title="${escapeHtml(openProposal.reason || "Proposed for review")}">${openProposal.target === "delete" ? "Delete" : "Update"}</span>`
              : openProposal && openProposal.kind === "graduate"
                ? `<span class="status-tag is-proposal" title="${escapeHtml(openProposal.reason || "Ready to graduate")}">→ ${escapeHtml(PROPOSAL_TARGET_LABELS[openProposal.target] || "Graduate")}</span>`
                : "";

        const voteHtml = renderVoteBadge(m);
        const score = computeMemoryScore(m);
        const sessCount = getSessionCount(m);
        const sessText = formatSessionCount(sessCount);

        const recordedTs = m.firstSeenAt || m.lastSeenAt;
        const recordedLabel = formatTimePhrase("Recorded", recordedTs);
        const originLabel = isRepo ? (m.repository || "Repository") : "Cross-repo";
        const footParts = [
          `<span class="exp-origin">${escapeHtml(originLabel)}</span>`,
          recordedLabel ? `<span class="exp-time" title="First recorded at ${escapeHtml(formatLocalTime(recordedTs))}">${escapeHtml(recordedLabel)}</span>` : "",
          sessText ? `<span class="exp-time" title="Recalled in ${escapeHtml(sessText)}">${escapeHtml(sessText)}</span>` : "",
        ].filter(Boolean);
        const footHtml = footParts.length
          ? `<div class="exp-foot">${footParts.join(`<span aria-hidden="true">·</span>`)}</div>`
          : "";

        const trophySvg = `<svg class="trophy-icon" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-label="Rank #1"><path d="M5 2.5h6v3.2a3 3 0 0 1-6 0V2.5Z" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.3"/><path d="M5 3.5H3.2a.7.7 0 0 0-.7.7v.8A2 2 0 0 0 4.5 7H5M11 3.5h1.8a.7.7 0 0 1 .7.7v.8a2 2 0 0 1-2 2H11" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/><path d="M8 8.7v2.8M5.8 13.5h4.4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>`;
        const rankCell =
          idx === 0
            ? `<span class="exp-rank is-top" title="Rank #1">${trophySvg}</span>`
            : `<span class="exp-rank" title="Rank #${idx + 1}">${idx + 1}</span>`;

        return `
          <div class="mem-row${selected}" role="button" tabindex="0" data-select-id="${escapeHtml(m.id)}">
            ${rankCell}
            <div class="mem-row-body">
              <div class="mem-row-top">
                <div class="mem-row-title-group">
                  ${originBadge}
                  <span class="exp-title">${escapeHtml(m.subject)}</span>
                  ${gradPill}
                </div>
              </div>
              <div class="exp-summary">${escapeHtml(m.fact)}</div>
              ${footHtml}
            </div>
            <div class="mem-row-metrics">
              <span class="exp-score" title="${escapeHtml(score.tooltip)}">${escapeHtml(score.text)}</span>
              ${voteHtml || `<span class="seen-label" title="No local votes yet">—</span>`}
            </div>
          </div>
        `;
      })
      .join("");

    const headHtml = `
      <div class="list-head list-head-memories" aria-hidden="true">
        <span class="list-head-rank">#</span>
        <span class="list-head-main">Memory</span>
        <span class="list-head-num">Score</span>
        <span class="list-head-votes">Voted / Downvoted</span>
      </div>
    `;

    container.innerHTML = `${headHtml}${rows}`;
  }

  function buildRepoMemorySettingsUrl(repoSlug) {
    const clean = String(repoSlug || "").trim();
    const match = clean.match(/^([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)$/);
    if (!match) return "";
    return `https://github.com/${encodeURIComponent(match[1])}/${encodeURIComponent(match[2])}/settings/copilot/memory`;
  }

  function getMemorySettingsUrl(memory) {
    const fallback = snapshot?.observedMemories?.settingsUrl || "https://github.com/settings/copilot/memory";
    if (memory?.scope === "repository") {
      return buildRepoMemorySettingsUrl(memory.repository) || fallback;
    }
    return fallback;
  }

  function renderMemoryDetail(memory) {
    const pane = $("detail-content");
    if (!memory) {
      pane.innerHTML = "";
      return;
    }

    const settingsUrl = getMemorySettingsUrl(memory);
    const isRepo = memory.scope === "repository";
    const up = memory.observedUpvotes || 0;
    const down = memory.observedDownvotes || 0;
    const grads = getGraduationsForMemory(memory.id);
    const isGraduated = isMemoryGraduatedOrPending(memory);
    const sharedConnected = Boolean(snapshot.shared?.connected);
    const sessionsCount = getSessionCount(memory);
    const citationItems = Array.isArray(memory.citations)
      ? memory.citations.filter(Boolean)
      : String(memory.citations || "")
          .split(/\r?\n|;\s*/)
          .map((s) => s.trim())
          .filter(Boolean);

    const score = computeMemoryScore(memory);
    const scopeTag = `<span class="row-kind ${isRepo ? "is-repo" : "is-user"}">${isRepo ? "Repo" : "User"}</span>`;
    const lastRecallRel = memory.lastSeenAt ? formatRelativeTime(memory.lastSeenAt) : "";
    const metaParts = [
      up ? `<span>${up} voted</span>` : "",
      down ? `<span>${down} downvoted</span>` : "",
      sessionsCount ? `<span>${escapeHtml(formatSessionCount(sessionsCount))}</span>` : "",
      `<span>${isRepo ? escapeHtml(memory.repository || "unknown") : "Cross-repo"}</span>`,
      lastRecallRel ? `<span>Last recalled ${escapeHtml(lastRecallRel)}</span>` : "",
      memory.firstSeenAt ? `<span>${escapeHtml(formatTimePhrase("Recorded", memory.firstSeenAt))}</span>` : "",
    ].filter(Boolean);

    const openProposal = getOpenProposalForMemory(memory.id);
    let calloutHtml = "";
    if (openProposal && openProposal.kind === "revise") {
      const targetLabel = openProposal.target === "delete" ? "Delete memory" : "Update memory";
      calloutHtml = `
        <div class="grad-proposal-box is-revise">
          <div class="grad-proposal-head">
            <div class="grad-proposal-title">Suggested: ${escapeHtml(targetLabel)}</div>
            <button id="btn-dismiss-proposal" class="btn btn-xs btn-quiet" type="button" title="Dismiss this proposal">Dismiss</button>
          </div>
          <div class="grad-proposal-reason">${escapeHtml(openProposal.reason)}</div>
          ${
            openProposal.suggestedFact
              ? `<div class="grad-proposal-suggested"><strong>Suggested fact:</strong> ${escapeHtml(openProposal.suggestedFact)}</div>`
              : ""
          }
          <div class="grad-proposal-actions">
            ${
              openProposal.target === "update"
                ? `<button id="btn-proposal-update-mem" class="btn btn-xs btn-primary" type="button">Update in Copilot</button>`
                : `<a class="btn btn-xs" href="${escapeHtml(settingsUrl)}" target="_blank" rel="noopener noreferrer">Delete on GitHub ↗</a>`
            }
          </div>
        </div>
      `;
    } else if (!isGraduated && openProposal && openProposal.kind === "graduate") {
      const targetLabel = PROPOSAL_TARGET_LABELS[openProposal.target] || "Graduate";
      calloutHtml = `
        <div class="grad-proposal-box is-ready">
          <div class="grad-proposal-head">
            <div class="grad-proposal-title">Ready to graduate → ${escapeHtml(targetLabel)}</div>
            <button id="btn-dismiss-proposal" class="btn btn-xs btn-quiet" type="button" title="Dismiss this proposal">Dismiss</button>
          </div>
          <div class="grad-proposal-reason">${escapeHtml(openProposal.reason)}</div>
        </div>
      `;
    } else if (down > 0) {
      calloutHtml = `
        <div class="insight-callout is-warn">
          <span>Downvoted locally (${down}×). Review or delete this memory in GitHub Settings if it is outdated.</span>
        </div>
      `;
    }

    pane.innerHTML = `
      <div class="detail-top has-action-bar">
        <div class="detail-title-row">
          ${renderScoreRing(score.total, score.tooltip)}
          <div class="detail-head-main">
            <div class="detail-title-heading">
              ${scopeTag}
              <h2>${escapeHtml(memory.subject)}</h2>
              <span class="detail-id-sub" title="${escapeHtml(memory.id)}">${escapeHtml(memory.id)}</span>
            </div>
            <div class="detail-meta-line">${metaParts.join("")}</div>
          </div>
        </div>
        <button id="btn-close-detail" class="btn-close" type="button" title="Close details (Esc)" aria-label="Close details">×</button>
      </div>

      <div class="detail-action-bar">
        <div class="detail-action-group">
          ${
            isRepo
              ? `<button id="btn-detail-grad-repo" class="btn btn-primary" type="button" title="Launch a dedicated Copilot session to graduate this memory into a .github/ instruction or skill PR">${ICON_GIT_PR}Graduate to repo</button>`
              : `<button id="btn-detail-grad-user" class="btn btn-primary" type="button" title="Launch a dedicated Copilot session to graduate this memory into ~/.copilot/ instructions or skills">${ICON_FOLDER}Graduate to local</button>`
          }
          <button id="btn-detail-share" class="btn" type="button" title="${sharedConnected ? "Launch a dedicated Copilot session to refine and share this with your team" : "Connect a private shared repo first to share with your team"}">${ICON_PEOPLE}Share with team</button>
        </div>
        <a class="btn-danger-ghost" href="${escapeHtml(settingsUrl)}" target="_blank" rel="noopener noreferrer" title="Delete or manage this memory in GitHub Copilot Memory settings"><svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M11 1.75V3h2.25a.75.75 0 0 1 0 1.5H2.75a.75.75 0 0 1 0-1.5H5V1.75C5 .784 5.784 0 6.75 0h2.5C10.216 0 11 .784 11 1.75ZM4.496 6.675l.66 6.6a.25.25 0 0 0 .249.225h5.19a.25.25 0 0 0 .249-.225l.66-6.6a.75.75 0 0 1 1.492.149l-.66 6.6A1.748 1.748 0 0 1 10.595 15h-5.19a1.75 1.75 0 0 1-1.741-1.575l-.66-6.6a.75.75 0 1 1 1.492-.15ZM6.5 1.75V3h3V1.75a.25.25 0 0 0-.25-.25h-2.5a.25.25 0 0 0-.25.25Z"></path></svg>Delete on GitHub</a>
      </div>

      ${calloutHtml}

      <div class="section-label">Fact</div>
      <p class="detail-box">${escapeHtml(memory.fact)}</p>

      ${
        memory.reason
          ? `<div class="section-label">Why it matters</div><p class="detail-box">${escapeHtml(memory.reason)}</p>`
          : ""
      }

      ${
        citationItems.length
          ? `<div class="section-label">${isRepo ? "Code citations" : "Citations"}</div>
             <div class="detail-box is-structured"><ul class="citation-list">${citationItems.map((c) => `<li>${escapeHtml(c)}</li>`).join("")}</ul></div>`
          : ""
      }

      ${(() => {
        const activity = (Array.isArray(memory.recentActivity) ? memory.recentActivity : []).filter(
          (ev) => ev.type !== "recalled"
        );
        const labelMap = {
          voted: { text: "Voted", cls: "is-voted" },
          downvoted: { text: "Downvoted", cls: "is-downvoted" },
          stored: { text: "Stored", cls: "" },
        };
        if (!activity.length) {
          return `<div class="section-label">Activity</div>
                  <p class="empty-note">No vote or save activity recorded yet.</p>`;
        }
        const rowsHtml = activity
          .map((ev) => {
            const meta = labelMap[ev.type] || { text: "Observed", cls: "" };
            const sessionDisplay = ev.sessionName || (ev.sessionId ? `Session ${ev.sessionId.slice(0, 8)}` : "Session");
            const repoBadge = ev.repository
              ? `<span class="usage-repo">${escapeHtml(ev.repository)}</span>`
              : "";
            const reasonHtml = ev.reason
              ? `<div class="usage-reason">${escapeHtml(ev.reason)}</div>`
              : "";
            return `<div class="usage-item">
              <div class="usage-item-row">
                <div class="usage-main">
                  <span class="usage-action ${meta.cls}">${meta.text}</span>
                  <span class="usage-where" title="${escapeHtml(ev.sessionId || "")}">${escapeHtml(sessionDisplay)}</span>
                  ${repoBadge}
                </div>
                <span class="usage-value" title="${escapeHtml(ev.ts || "")}">${escapeHtml(formatLocalTime(ev.ts))}</span>
              </div>
              ${reasonHtml}
            </div>`;
          })
          .join("");
        return `<div class="section-label">Activity (${activity.length})</div>
                <div class="detail-box is-structured"><div class="usage-list">${rowsHtml}</div></div>`;
      })()}

      ${
        grads.length
          ? `<div class="section-label">Graduation history</div>
             <div class="detail-box is-structured">
               ${grads
                 .map((g) => {
                   const statusClass =
                     g.status === "applied" || g.status === "merged" || g.status === "shared"
                       ? "pill-green"
                       : g.status === "pending"
                         ? "pill-warn"
                         : "pill-danger";
                   const prLink = g.prUrl
                     ? `<a class="btn-link" href="${escapeHtml(g.prUrl)}" target="_blank" rel="noopener noreferrer">PR ↗</a>`
                     : "";
                   const refreshBtn =
                     g.path === "repository-pr" && g.prUrl && g.status === "pending"
                       ? `<button class="btn btn-xs btn-quiet" type="button" data-refresh-pr="${escapeHtml(g.id)}">Refresh PR</button>`
                       : "";
                   return `
                     <div class="grad-row">
                       <div>
                         <span class="pill ${statusClass}">${escapeHtml(g.status)}</span>
                         <code>${escapeHtml(g.targetRelativePath || g.targetPath || "")}</code>
                       </div>
                       <div class="detail-badges">
                         ${prLink}
                         ${refreshBtn}
                       </div>
                     </div>
                   `;
                 })
                 .join("")}
             </div>`
          : ""
      }
    `;

    $("btn-close-detail")?.addEventListener("click", () => {
      state.selectedId = "";
      render();
    });
    $("btn-dismiss-proposal")?.addEventListener("click", () => dismissProposal(memory.id));
    $("btn-proposal-update-mem")?.addEventListener("click", () =>
      openCopilotLaunchModal({ mode: "update-memory", memory, proposal: openProposal })
    );
    $("btn-detail-share")?.addEventListener("click", () =>
      openShareModal({ source: "memory", memory, proposal: openProposal })
    );
    $("btn-detail-grad-user")?.addEventListener("click", () =>
      openCopilotLaunchModal({ mode: "grad-user", memory, proposal: openProposal })
    );
    $("btn-detail-grad-repo")?.addEventListener("click", () =>
      openCopilotLaunchModal({ mode: "grad-repo", sourceType: "repository-memory", item: memory, proposal: openProposal })
    );
    pane.querySelectorAll("[data-refresh-pr]").forEach((btn) => {
      btn.addEventListener("click", () => refreshPrStatus(btn.dataset.refreshPr));
    });
  }

  function getFilteredEvents() {
    const list = snapshot?.events || [];
    const q = state.search.trim().toLowerCase();
    return list.filter((ev) => {
      if (state.eventKind !== "all" && ev.kind !== state.eventKind) return false;
      if (!q) return true;
      const hay = `${ev.title} ${ev.summary} ${ev.meta} ${ev.kind}`.toLowerCase();
      return hay.includes(q);
    });
  }

  function renderEventsList(items) {
    const container = $("item-list");
    const total = (snapshot?.events || []).length;
    $("events-shown-count").textContent = items.length === total ? `${items.length}` : `${items.length} of ${total}`;

    if (!items.length) {
      container.innerHTML = `
        <div class="empty-state">
          <h3>No matching events</h3>
          <p>Events appear as Copilot saves/votes memories, mines sessions, or graduates guidance.</p>
        </div>
      `;
      return;
    }

    const kindStyles = {
      saved: "is-ev-saved",
      upvoted: "is-ev-upvoted",
      downvoted: "is-ev-downvoted",
      graduated: "is-ev-graduated",
      shared: "is-ev-synced",
      removed: "is-ev-downvoted",
      mined: "is-ev-mined",
      synced: "is-ev-synced",
    };

    container.innerHTML = `<div class="timeline">${items
      .map((ev) => {
        const isWarn = ev.kind === "downvoted" || ev.kind === "removed";
        const badgeCls = kindStyles[ev.kind] || "is-ev-mined";
        const badgeLabel = ev.label || ev.kind;
        const shortSid = ev.sessionId ? ev.sessionId.slice(0, 8) : "";
        const sessionBadge = shortSid
          ? `<span class="event-session-pill" title="Session ${escapeHtml(ev.sessionId)}">${escapeHtml(shortSid)}</span>`
          : "";
        const placeBadge = ev.meta
          ? `<span class="event-repo-pill" title="Scope / repository">${escapeHtml(ev.meta)}</span>`
          : "";
        const assetChip = ev.memoryId
          ? `<div class="event-asset-chips"><button class="event-asset-chip" type="button" data-ev-jump="${escapeHtml(ev.memoryId)}" title="Open memory">${escapeHtml(ev.title)}</button></div>`
          : ev.sharedId
            ? `<div class="event-asset-chips"><button class="event-asset-chip" type="button" data-ev-jump-shared="${escapeHtml(ev.sharedId)}" title="Open shared item">${escapeHtml(ev.title)}</button></div>`
            : "";

        return `
          <div class="event-row${isWarn ? " is-warn" : ""}">
            <div class="event-top">
              <div class="event-top-left">
                <span class="row-kind ${badgeCls}">${escapeHtml(badgeLabel)}</span>
                ${sessionBadge}
                ${placeBadge}
              </div>
              <span class="exp-time" title="${escapeHtml(ev.timestamp || "")}">${escapeHtml(formatLocalTime(ev.timestamp))}</span>
            </div>
            <div class="event-detail">${escapeHtml(ev.summary || ev.title)}</div>
            ${assetChip}
          </div>
        `;
      })
      .join("")}</div>`;

    container.querySelectorAll("[data-ev-jump]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        state.tab = "memories";
        state.scope = "all";
        state.repo = "all";
        state.signal = "all";
        state.search = "";
        $("search-input").value = "";
        state.selectedId = btn.dataset.evJump;
        render();
        scrollSelectedItemIntoView();
      });
    });

    container.querySelectorAll("[data-ev-jump-shared]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        state.tab = "shared";
        state.sharedScope = "all";
        state.sharedRepo = "all";
        state.sharedSignal = "all";
        state.search = "";
        $("search-input").value = "";
        state.selectedId = btn.dataset.evJumpShared;
        render();
        scrollSelectedItemIntoView();
      });
    });
  }

  function scrollSelectedItemIntoView() {
    requestAnimationFrame(() => {
      const selectedEl = $("item-list")?.querySelector(".mem-row.selected");
      if (selectedEl) {
        selectedEl.scrollIntoView({ block: "center", behavior: "smooth" });
      }
    });
  }

  function renderSharedList(items) {
    const container = $("item-list");
    const total = snapshot?.counts?.shared || 0;
    $("shared-shown-count").textContent = snapshot?.shared?.connected
      ? items.length === total
        ? `${items.length} synced`
        : `${items.length} of ${total}`
      : "";

    if (!snapshot.shared?.connected) {
      container.innerHTML = `
        <div class="empty-state">
          <h3>No shared repo connected</h3>
          <p>Connect a private Git repository to sync team instructions and skills directly into Evo-managed paths under <code>~/.copilot/</code>.</p>
          <div class="empty-actions">
            <button id="btn-empty-connect" class="btn btn-primary" type="button">Connect private repo</button>
          </div>
        </div>
      `;
      $("btn-empty-connect")?.addEventListener("click", openRepoModal);
      return;
    }

    if (!items.length) {
      container.innerHTML = `
        <div class="empty-state">
          <h3>No shared guidance items yet</h3>
          <p>Open any memory under <strong>Memories</strong> and click <strong>Share with team</strong> to publish a sanitized instruction or skill.</p>
        </div>
      `;
      return;
    }

    const trophySvg = `<svg class="trophy-icon" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-label="Rank #1"><path d="M5 2.5h6v3.2a3 3 0 0 1-6 0V2.5Z" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.3"/><path d="M5 3.5H3.2a.7.7 0 0 0-.7.7v.8A2 2 0 0 0 4.5 7H5M11 3.5h1.8a.7.7 0 0 1 .7.7v.8a2 2 0 0 1-2 2H11" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/><path d="M8 8.7v2.8M5.8 13.5h4.4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>`;

    const rows = items
      .map((item, idx) => {
        const key = item.id || item.relativePath;
        const selected = key === state.selectedId ? " selected" : "";
        const isRepoScoped = Boolean(item.targetRepo);
        const scopeBadge = isRepoScoped
          ? `<span class="row-kind is-repo" title="Repository-scoped guidance · ${escapeHtml(item.targetRepo)}">Repo</span>`
          : `<span class="row-kind is-user" title="Cross-repo guidance — applies across all repositories">Cross-repo</span>`;
        const isWildcardApplyTo = !item.applyTo || item.applyTo === "**" || item.applyTo === "**/*";
        const originLabel = item.targetRepo || (!isWildcardApplyTo ? item.applyTo : "Cross-repo");
        const conflictPill = item.conflict
          ? `<span class="status-tag"><span class="status-dot is-warn"></span>Conflict</span>`
          : "";
        const score = computeSharedScore(item);
        const up = Number(item.upvotes) || 0;
        const down = Number(item.downvotes) || 0;
        const updatedLabel = item.updatedAt ? formatTimePhrase("Updated", item.updatedAt) : "";
        const authorLabel = item.author ? `by ${item.author}` : "";
        const footParts = [
          `<span class="exp-origin">${escapeHtml(originLabel)}</span>`,
          authorLabel ? `<span class="exp-time" title="Contributed by ${escapeHtml(item.author)}">${escapeHtml(authorLabel)}</span>` : "",
          updatedLabel ? `<span class="exp-time" title="Updated at ${escapeHtml(formatLocalTime(item.updatedAt))}">${escapeHtml(updatedLabel)}</span>` : "",
        ].filter(Boolean);
        const footHtml = footParts.length
          ? `<div class="exp-foot">${footParts.join(`<span aria-hidden="true">·</span>`)}</div>`
          : "";
        const rankCell =
          idx === 0
            ? `<span class="exp-rank is-top" title="Rank #1">${trophySvg}</span>`
            : `<span class="exp-rank" title="Rank #${idx + 1}">${idx + 1}</span>`;
        const hasVotes = up > 0 || down > 0;
        const metricsHtml = hasVotes
          ? `<span class="vote-stat" title="Voted (up): ${up} · Downvoted: ${down}"><span class="vote-up">${up}</span><span class="meta-dot">/</span><span class="${down > 0 ? "vote-down" : "seen-label"}">${down}</span></span>`
          : `<span class="seen-label" title="No local votes yet">—</span>`;

        return `
          <div class="mem-row${selected}" role="button" tabindex="0" data-select-id="${escapeHtml(key)}">
            ${rankCell}
            <div class="mem-row-body">
              <div class="mem-row-top">
                <div class="mem-row-title-group">
                  ${scopeBadge}
                  <span class="exp-title">${escapeHtml(item.title || item.relativePath)}</span>
                  ${conflictPill}
                </div>
              </div>
              <div class="exp-summary">${escapeHtml(item.description || item.body || item.relativePath)}</div>
              ${footHtml}
            </div>
            <div class="mem-row-metrics">
              <span class="exp-score" title="${escapeHtml(score.tooltip)}">${escapeHtml(score.text)}</span>
              ${metricsHtml}
            </div>
          </div>
        `;
      })
      .join("");

    const headHtml = `
      <div class="list-head list-head-memories" aria-hidden="true">
        <span class="list-head-rank">#</span>
        <span class="list-head-main">Shared guidance</span>
        <span class="list-head-num">Score</span>
        <span class="list-head-votes">Voted / Downvoted</span>
      </div>
    `;

    container.innerHTML = `${headHtml}${rows}`;
  }

  function formatInlineMarkdown(text) {
    let html = escapeHtml(text);
    html = html.replace(/`([^`]+)`/g, `<code class="md-inline-code">$1</code>`);
    html = html.replace(/\*\*([^*]+)\*\*/g, `<strong>$1</strong>`);
    return html;
  }

  function renderSharedBodyHtml(item) {
    let raw = String(item.body || "");
    if (!raw && item.content) {
      raw = String(item.content).replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
    }
    const lines = raw.replace(/\r\n/g, "\n").split("\n");
    const cleaned = [];
    let skippedLeadingH1 = false;
    for (const line of lines) {
      const trimmed = line.trim();
      if (!skippedLeadingH1 && !cleaned.length && /^#\s+/.test(trimmed)) {
        skippedLeadingH1 = true;
        continue;
      }
      if (/^>\s*.*evo_vote_shared\s*\(/i.test(trimmed)) {
        continue;
      }
      cleaned.push(line);
    }

    const blocks = [];
    let i = 0;
    while (i < cleaned.length) {
      const line = cleaned[i];
      const trimmed = line.trim();
      if (!trimmed) {
        i += 1;
        continue;
      }
      if (trimmed.startsWith("```")) {
        const codeLines = [];
        i += 1;
        while (i < cleaned.length && !cleaned[i].trim().startsWith("```")) {
          codeLines.push(cleaned[i]);
          i += 1;
        }
        if (i < cleaned.length) i += 1;
        blocks.push({ type: "code", html: `<pre class="md-code">${escapeHtml(codeLines.join("\n"))}</pre>` });
        continue;
      }
      const headingMatch = trimmed.match(/^#{1,6}\s+(.+)$/);
      if (headingMatch) {
        blocks.push({ type: "heading", html: `<div class="md-heading">${formatInlineMarkdown(headingMatch[1].trim())}</div>` });
        i += 1;
        continue;
      }
      if (/^[-*]\s+/.test(trimmed)) {
        const items = [];
        while (i < cleaned.length && /^\s*[-*]\s+/.test(cleaned[i])) {
          items.push(`<li>${formatInlineMarkdown(cleaned[i].replace(/^\s*[-*]\s+/, "").trim())}</li>`);
          i += 1;
        }
        blocks.push({ type: "list", html: `<ul class="md-list">${items.join("")}</ul>` });
        continue;
      }
      if (/^\d+\.\s+/.test(trimmed)) {
        const items = [];
        while (i < cleaned.length && /^\s*\d+\.\s+/.test(cleaned[i])) {
          items.push(`<li>${formatInlineMarkdown(cleaned[i].replace(/^\s*\d+\.\s+/, "").trim())}</li>`);
          i += 1;
        }
        blocks.push({ type: "steps", html: `<ol class="md-steps">${items.join("")}</ol>` });
        continue;
      }
      if (/^>\s?/.test(trimmed)) {
        const quoteLines = [];
        while (i < cleaned.length && /^\s*>\s?/.test(cleaned[i])) {
          quoteLines.push(cleaned[i].replace(/^\s*>\s?/, "").trim());
          i += 1;
        }
        blocks.push({ type: "quote", html: `<blockquote class="md-quote">${formatInlineMarkdown(quoteLines.join(" "))}</blockquote>` });
        continue;
      }
      const paraLines = [];
      while (
        i < cleaned.length &&
        cleaned[i].trim() &&
        !/^(```|#{1,6}\s+|[-*]\s+|\d+\.\s+|>\s?)/.test(cleaned[i].trim())
      ) {
        paraLines.push(cleaned[i].trim());
        i += 1;
      }
      if (paraLines.length) {
        blocks.push({ type: "para", html: `<p class="md-para">${formatInlineMarkdown(paraLines.join(" "))}</p>` });
      } else {
        // Guarantee forward progress even on unexpected block syntax.
        i += 1;
      }
    }

    if (!blocks.length && item.description) {
      blocks.push({ type: "para", html: `<p class="md-para">${formatInlineMarkdown(item.description)}</p>` });
    }

    const firstHeadingIdx = blocks.findIndex((b) => b.type === "heading");
    if (firstHeadingIdx > 0) {
      const leadHtml = blocks.slice(0, firstHeadingIdx).map((b) => b.html).join("");
      const restHtml = blocks.slice(firstHeadingIdx).map((b) => b.html).join("");
      return `<div class="md-lead">${leadHtml}</div>${restHtml}`;
    }
    return blocks.map((b) => b.html).join("");
  }

  function renderSharedDetail(item) {
    const pane = $("detail-content");
    if (!item) {
      pane.innerHTML = "";
      return;
    }

    const prevPrompt = $("shared-copilot-prompt");
    const restorePromptFocus =
      prevPrompt &&
      document.activeElement === prevPrompt &&
      prevPrompt.dataset.relativePath === item.relativePath
        ? {
            selectionStart: prevPrompt.selectionStart,
            selectionEnd: prevPrompt.selectionEnd,
          }
        : null;
    const initialPromptValue = sharedEditPrompts.get(item.relativePath) || "";

    const isRepoScoped = Boolean(item.targetRepo);
    const scopeBadge = isRepoScoped
      ? `<span class="row-kind is-repo">Repo</span>`
      : `<span class="row-kind is-user">Cross-repo</span>`;
    const grads = getGraduationsForShared(item.id || item.relativePath);
    const refs = item.references || [];
    const isReadOnly = Boolean(item.readOnly);
    const score = computeSharedScore(item);
    const up = Number(item.upvotes) || 0;
    const down = Number(item.downvotes) || 0;
    const isWildcardApplyTo = !item.applyTo || item.applyTo === "**" || item.applyTo === "**/*";
    const originLabel = item.targetRepo || (!isWildcardApplyTo ? `applyTo: ${item.applyTo}` : "Cross-repo");
    const lastUsedRel = item.lastUsedAt ? formatRelativeTime(item.lastUsedAt) : "";
    const metaParts = [
      up ? `<span>${up} voted</span>` : "",
      down ? `<span>${down} downvoted</span>` : "",
      `<span>${escapeHtml(originLabel)}</span>`,
      item.author ? `<span>by ${escapeHtml(item.author)}</span>` : "",
      lastUsedRel ? `<span>Last used ${escapeHtml(lastUsedRel)}</span>` : "",
      item.updatedAt ? `<span>${escapeHtml(formatTimePhrase("Updated", item.updatedAt))}</span>` : "",
    ].filter(Boolean);
    const displayId = item.id && item.id !== item.relativePath ? item.id : item.relativePath;
    const contributors = Array.isArray(item.teamContributors) ? item.teamContributors : [];
    const teamVotesSectionHtml = contributors.length
      ? `<div class="section-label">Team votes (${contributors.length})</div>
         <div class="detail-box is-structured"><div class="usage-list">${contributors
           .map((c) => {
             const parts = [];
             if (c.upvotes) parts.push(`${c.upvotes} voted`);
             if (c.downvotes) parts.push(`${c.downvotes} downvoted`);
             if (c.recalls) parts.push(`${c.recalls} used`);
             return `<div class="usage-item">
               <div class="usage-item-row">
                 <div class="usage-main">
                   <span class="usage-where">${escapeHtml(c.user)}</span>
                 </div>
                 <span class="usage-value">${escapeHtml(parts.join(" · "))}</span>
               </div>
             </div>`;
           })
           .join("")}</div></div>`
      : "";
    const activity = (Array.isArray(item.recentActivity) ? item.recentActivity : []).filter((ev) => ev.type !== "recalled");
    const activityLabelMap = {
      voted: { text: "Voted", cls: "is-voted" },
      downvoted: { text: "Downvoted", cls: "is-downvoted" },
    };
    const activitySectionHtml = activity.length
      ? `<div class="section-label">Your recent activity (${activity.length})</div>
         <div class="detail-box is-structured"><div class="usage-list">${activity
           .map((ev) => {
             const meta = activityLabelMap[ev.type] || { text: "Observed", cls: "" };
             const sessionDisplay = ev.sessionName || (ev.sessionId ? `Session ${ev.sessionId.slice(0, 8)}` : "Session");
             const repoBadge = ev.repository ? `<span class="usage-repo">${escapeHtml(ev.repository)}</span>` : "";
             const reasonHtml = ev.reason ? `<div class="usage-reason">${escapeHtml(ev.reason)}</div>` : "";
             return `<div class="usage-item">
               <div class="usage-item-row">
                 <div class="usage-main">
                   <span class="usage-action ${meta.cls}">${meta.text}</span>
                   <span class="usage-where" title="${escapeHtml(ev.sessionId || "")}">${escapeHtml(sessionDisplay)}</span>
                   ${repoBadge}
                 </div>
                 <span class="usage-value" title="${escapeHtml(ev.ts || "")}">${escapeHtml(formatLocalTime(ev.ts))}</span>
               </div>
               ${reasonHtml}
             </div>`;
           })
           .join("")}</div></div>`
      : `<div class="section-label">Your recent activity</div>
         <p class="empty-note">${item.localUpvotes || item.localDownvotes ? `Your totals: ${item.localUpvotes || 0} voted, ${item.localDownvotes || 0} downvoted.` : "No local vote events recorded yet."}</p>`;

    pane.innerHTML = `
      <div class="detail-top${isRepoScoped ? " has-action-bar" : ""}">
        <div class="detail-title-row">
          ${renderScoreRing(score.total, score.tooltip)}
          <div class="detail-head-main">
            <div class="detail-title-heading">
              ${scopeBadge}
              <h2>${escapeHtml(item.title || item.relativePath)}</h2>
              <span class="detail-id-sub" title="${escapeHtml(displayId)}">${escapeHtml(displayId)}</span>
            </div>
            <div class="detail-meta-line">${metaParts.join("")}</div>
          </div>
        </div>
        <div class="detail-top-actions">
          ${!isReadOnly ? `<button id="btn-shared-remove" class="btn-danger-ghost btn-xs" type="button" title="Remove from shared repository">${ICON_TRASH}Remove</button>` : ""}
          <button id="btn-close-detail" class="btn-close" type="button" title="Close details (Esc)" aria-label="Close details">×</button>
        </div>
      </div>

      ${
        isRepoScoped
          ? `<div class="detail-action-bar">
               <div class="detail-action-group">
                 <button id="btn-shared-grad-repo" class="btn btn-primary" type="button" title="Launch a dedicated Copilot session to graduate this guidance into a repository PR">${ICON_GIT_PR}Graduate to repo</button>
                 <span class="action-bar-hint">Open a PR in <code>${escapeHtml(item.targetRepo)}</code></span>
               </div>
             </div>`
          : ""
      }

      ${
        isReadOnly
          ? `<div class="content-card"><div class="content-card-body">${renderSharedBodyHtml(item)}</div></div>`
          : `<div class="content-card">
               <div class="content-card-body">${renderSharedBodyHtml(item)}</div>
               <div class="content-card-footer">
                 <div class="content-card-copilot">
                   <span class="content-card-sparkle" aria-hidden="true">${ICON_SPARKLE}</span>
                   <input id="shared-copilot-prompt" class="content-card-input" type="text" data-relative-path="${escapeHtml(item.relativePath)}" value="${escapeHtml(initialPromptValue)}" placeholder="Suggest an update or hint for Copilot…" aria-label="Suggest an update or hint for Copilot" autocomplete="off" />
                   <button id="btn-shared-edit-copilot" class="content-card-send" type="button" title="Launch a new Copilot session with your hint">Send ↵</button>
                 </div>
               </div>
             </div>`
      }

      ${teamVotesSectionHtml}
      ${activitySectionHtml}

      <div class="section-label">Managed local path</div>
      <p class="detail-box mono-inline">${escapeHtml(item.localPath || "")}</p>

      ${
        refs.length
          ? refs
              .map(
                (ref) => `
                  <div class="section-label">Reference · ${escapeHtml(ref.relativePath)}</div>
                  <pre class="code-block">${escapeHtml(ref.content || "")}</pre>
                `
              )
              .join("")
          : ""
      }

      ${
        grads.length
          ? `<div class="section-label">Repository graduation history</div>
             <div class="detail-box is-structured">
               ${grads
                 .map(
                   (g) => `
                     <div class="grad-row">
                       <div>
                         <span class="pill ${g.status === "merged" ? "pill-green" : "pill-warn"}">${escapeHtml(g.status)}</span>
                         <code>${escapeHtml(g.targetRelativePath || g.targetPath || "")}</code>
                       </div>
                       <div class="detail-badges">
                         ${g.prUrl ? `<a class="btn-link" href="${escapeHtml(g.prUrl)}" target="_blank" rel="noopener noreferrer">PR ↗</a>` : ""}
                         ${
                           g.prUrl && g.status === "pending"
                             ? `<button class="btn btn-xs btn-quiet" type="button" data-refresh-pr="${escapeHtml(g.id)}">Refresh PR</button>`
                             : ""
                         }
                       </div>
                     </div>
                   `
                 )
                 .join("")}
             </div>`
          : ""
      }
    `;

    $("btn-close-detail")?.addEventListener("click", () => {
      state.selectedId = "";
      render();
    });
    const copilotPromptInput = $("shared-copilot-prompt");
    const copilotEditBtn = $("btn-shared-edit-copilot");
    if (copilotPromptInput && copilotEditBtn) {
      if (restorePromptFocus) {
        copilotPromptInput.focus({ preventScroll: true });
        copilotPromptInput.setSelectionRange(restorePromptFocus.selectionStart, restorePromptFocus.selectionEnd);
      }
      copilotPromptInput.addEventListener("input", () => {
        const val = copilotPromptInput.value;
        if (val) sharedEditPrompts.set(item.relativePath, val);
        else sharedEditPrompts.delete(item.relativePath);
      });
      const submitInlineCopilotEdit = async () => {
        const notes = copilotPromptInput.value.trim();
        const prevHtml = copilotEditBtn.innerHTML;
        copilotEditBtn.disabled = true;
        copilotEditBtn.textContent = "Launching…";
        try {
          await launchSharedEdit(item, notes);
          copilotPromptInput.value = "";
          sharedEditPrompts.delete(item.relativePath);
        } catch (err) {
          showToast(err.message, true);
        } finally {
          copilotEditBtn.disabled = false;
          copilotEditBtn.innerHTML = prevHtml;
        }
      };
      copilotEditBtn.addEventListener("click", submitInlineCopilotEdit);
      copilotPromptInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          submitInlineCopilotEdit();
        }
      });
    }
    $("btn-shared-grad-repo")?.addEventListener("click", () =>
      openCopilotLaunchModal({ mode: "grad-repo", sourceType: "shared", item })
    );
    $("btn-shared-remove")?.addEventListener("click", () => openRemoveSharedModal(item));

    pane.querySelectorAll("[data-refresh-pr]").forEach((btn) => {
      btn.addEventListener("click", () => refreshPrStatus(btn.dataset.refreshPr));
    });
  }

  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  }

  function getFilteredLocalAssets() {
    const list = snapshot?.localAssets || [];
    const q = state.search.trim().toLowerCase();
    const filtered = list.filter((asset) => {
      if (state.localKind !== "all" && asset.kind !== state.localKind) return false;
      if (!q) return true;
      const hay = `${asset.title} ${asset.description} ${asset.relativePath} ${asset.applyTo || ""} ${asset.body || ""}`.toLowerCase();
      return hay.includes(q);
    });

    filtered.sort((a, b) => {
      if (state.localSort === "name") {
        return String(a.title || a.relativePath).localeCompare(String(b.title || b.relativePath));
      }
      return String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""));
    });
    return filtered;
  }

  function renderLocalKindBadge(asset) {
    if (asset.kind === "skill") {
      return `<span class="row-kind is-repo" title="Personal skill under ~/.copilot/skills/">Skill</span>`;
    }
    if (asset.artifactType === "always-on-instruction") {
      return `<span class="row-kind is-user" title="Always-on personal instruction (~/.copilot/copilot-instructions.md)">Always-on</span>`;
    }
    return `<span class="row-kind is-user" title="Personal instruction under ~/.copilot/instructions/">Instruction</span>`;
  }

  function renderLocalList(items) {
    const container = $("item-list");
    const total = (snapshot?.localAssets || []).length;
    $("local-shown-count").textContent = items.length === total ? `${items.length}` : `${items.length} of ${total}`;

    if (!items.length) {
      const hasAny = total > 0;
      container.innerHTML = hasAny
        ? `
          <div class="empty-state">
            <h3>No local files match</h3>
            <p>Adjust your search or type filter to see your personal instructions and skills in <code>~/.copilot/</code>.</p>
          </div>
        `
        : `
          <div class="empty-state">
            <h3>No local instructions or skills yet</h3>
            <p>Personal files under <code>~/.copilot/copilot-instructions.md</code>, <code>~/.copilot/instructions/</code>, and <code>~/.copilot/skills/</code> will appear here. Graduate a User memory from <strong>Memories</strong> to create one.</p>
          </div>
        `;
      return;
    }

    const rows = items
      .map((asset) => {
        const key = asset.id || asset.relativePath;
        const selected = key === state.selectedId ? " selected" : "";
        const kindBadge = renderLocalKindBadge(asset);
        const applyToText = asset.applyTo ? `applyTo: ${asset.applyTo}` : "";
        const footParts = [
          `<span class="exp-origin">~/.copilot/${escapeHtml(asset.relativePath)}</span>`,
          applyToText ? `<span class="exp-time">${escapeHtml(applyToText)}</span>` : "",
        ].filter(Boolean);
        const footHtml = `<div class="exp-foot">${footParts.join(`<span aria-hidden="true">·</span>`)}</div>`;
        const updatedLabel = asset.updatedAt ? formatRelativeTime(asset.updatedAt) : "";

        return `
          <div class="mem-row is-local-row${selected}" role="button" tabindex="0" data-select-id="${escapeHtml(key)}">
            <div class="mem-row-body">
              <div class="mem-row-top">
                <div class="mem-row-title-group">
                  ${kindBadge}
                  <span class="exp-title">${escapeHtml(asset.title || asset.relativePath)}</span>
                </div>
              </div>
              <div class="exp-summary">${escapeHtml(asset.description || asset.relativePath)}</div>
              ${footHtml}
            </div>
            <div class="local-row-meta">
              <span title="${escapeHtml(formatLocalTime(asset.updatedAt))}">${escapeHtml(updatedLabel || "—")}</span>
              <span>${escapeHtml(formatBytes(asset.sizeBytes))}</span>
            </div>
          </div>
        `;
      })
      .join("");

    const headHtml = `
      <div class="list-head list-head-local" aria-hidden="true">
        <span class="list-head-main">Local instruction / skill</span>
        <span class="list-head-votes">Updated</span>
      </div>
    `;

    container.innerHTML = `${headHtml}${rows}`;
  }

  function renderLocalDetail(asset) {
    const pane = $("detail-content");
    if (!asset) {
      pane.innerHTML = "";
      return;
    }

    const prevPrompt = $("local-copilot-prompt");
    const restorePromptFocus =
      prevPrompt &&
      document.activeElement === prevPrompt &&
      prevPrompt.dataset.relativePath === asset.relativePath
        ? {
            selectionStart: prevPrompt.selectionStart,
            selectionEnd: prevPrompt.selectionEnd,
          }
        : null;
    const initialPromptValue = localEditPrompts.get(asset.relativePath) || "";
    const kindBadge = renderLocalKindBadge(asset);
    const refs = asset.references || [];
    const metaParts = [
      asset.applyTo ? `<span>applyTo: <code>${escapeHtml(asset.applyTo)}</code></span>` : "",
      `<span>${escapeHtml(formatBytes(asset.sizeBytes))}</span>`,
      asset.updatedAt ? `<span>${escapeHtml(formatTimePhrase("Updated", asset.updatedAt))}</span>` : "",
    ].filter(Boolean);

    pane.innerHTML = `
      <div class="detail-top has-action-bar">
        <div class="detail-title-row">
          <div class="detail-head-main">
            <div class="detail-title-heading">
              ${kindBadge}
              <h2>${escapeHtml(asset.title || asset.relativePath)}</h2>
              <span class="detail-id-sub" title="${escapeHtml(asset.relativePath)}">${escapeHtml(asset.relativePath)}</span>
            </div>
            <div class="detail-meta-line">${metaParts.join("")}</div>
          </div>
        </div>
        <div class="detail-top-actions">
          <button id="btn-local-delete" class="btn-danger-ghost btn-xs" type="button" title="Delete local file">${ICON_TRASH}Delete</button>
          <button id="btn-close-detail" class="btn-close" type="button" title="Close details (Esc)" aria-label="Close details">×</button>
        </div>
      </div>

      <div class="detail-action-bar">
        <div class="detail-action-group">
          <button id="btn-local-share-team" class="btn btn-primary" type="button" title="Publish a sanitized copy to your connected team shared repository">${ICON_PEOPLE}Share with team</button>
        </div>
      </div>

      <div class="content-card">
        <div class="content-card-body">${renderSharedBodyHtml(asset)}</div>
        <div class="content-card-footer">
          <div class="content-card-copilot">
            <span class="content-card-sparkle" aria-hidden="true">${ICON_SPARKLE}</span>
            <input id="local-copilot-prompt" class="content-card-input" type="text" data-relative-path="${escapeHtml(asset.relativePath)}" value="${escapeHtml(initialPromptValue)}" placeholder="Suggest an update or hint for Copilot…" aria-label="Suggest an update or hint for Copilot" autocomplete="off" />
            <button id="btn-local-inline-edit" class="content-card-send" type="button" title="Launch a new Copilot session with your hint">Send ↵</button>
          </div>
        </div>
      </div>

      <div class="section-label">Local file path</div>
      <p class="detail-box mono-inline">${escapeHtml(asset.filePath || `~/.copilot/${asset.relativePath}`)}</p>

      ${
        refs.length
          ? refs
              .map(
                (ref) => `
                  <div class="section-label">Reference · ${escapeHtml(ref.relativePath)}</div>
                  <pre class="code-block">${escapeHtml(ref.content || "")}</pre>
                `
              )
              .join("")
          : ""
      }
    `;

    $("btn-close-detail")?.addEventListener("click", () => {
      state.selectedId = "";
      render();
    });
    $("btn-local-share-team")?.addEventListener("click", () =>
      openShareModal({ source: "local", asset })
    );
    $("btn-local-delete")?.addEventListener("click", () => openDeleteLocalModal(asset));

    const copilotPromptInput = $("local-copilot-prompt");
    const copilotEditBtn = $("btn-local-inline-edit");
    if (copilotPromptInput && copilotEditBtn) {
      if (restorePromptFocus) {
        copilotPromptInput.focus({ preventScroll: true });
        copilotPromptInput.setSelectionRange(restorePromptFocus.selectionStart, restorePromptFocus.selectionEnd);
      }
      copilotPromptInput.addEventListener("input", () => {
        const val = copilotPromptInput.value;
        if (val) localEditPrompts.set(asset.relativePath, val);
        else localEditPrompts.delete(asset.relativePath);
      });
      const submitInlineLocalEdit = async () => {
        const notes = copilotPromptInput.value.trim();
        const prevHtml = copilotEditBtn.innerHTML;
        copilotEditBtn.disabled = true;
        copilotEditBtn.textContent = "Launching…";
        try {
          await launchLocalEdit(asset, notes);
          copilotPromptInput.value = "";
          localEditPrompts.delete(asset.relativePath);
        } catch (err) {
          showToast(err.message, true);
        } finally {
          copilotEditBtn.disabled = false;
          copilotEditBtn.innerHTML = prevHtml;
        }
      };
      copilotEditBtn.addEventListener("click", submitInlineLocalEdit);
      copilotPromptInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          submitInlineLocalEdit();
        }
      });
    }
  }

  function render() {
    if (!snapshot) return;
    renderHeader();
    renderBanner();

    let selectedItem = null;
    let currentItems = [];

    if (state.tab === "memories") {
      currentItems = getFilteredMemories();
      selectedItem = currentItems.find((m) => m.id === state.selectedId) || null;
      if (state.selectedId && !selectedItem) state.selectedId = "";
      renderMemoriesList(currentItems);
      renderMemoryDetail(selectedItem);
    } else if (state.tab === "local") {
      currentItems = getFilteredLocalAssets();
      selectedItem = currentItems.find((a) => (a.id || a.relativePath) === state.selectedId) || null;
      if (state.selectedId && !selectedItem) state.selectedId = "";
      renderLocalList(currentItems);
      renderLocalDetail(selectedItem);
    } else if (state.tab === "events") {
      currentItems = getFilteredEvents();
      state.selectedId = "";
      renderEventsList(currentItems);
      $("detail-content").innerHTML = "";
    } else {
      currentItems = getFilteredShared();
      selectedItem = currentItems.find((i) => (i.id || i.relativePath) === state.selectedId) || null;
      if (state.selectedId && !selectedItem) state.selectedId = "";
      renderSharedList(currentItems);
      renderSharedDetail(selectedItem);
    }

    const hasDetail = Boolean(selectedItem);
    $("content").classList.toggle("single-pane", !hasDetail);
    $("pane-splitter").classList.toggle("hidden", !hasDetail);
    $("detail-pane").classList.toggle("hidden", !hasDetail);

    $("item-list").querySelectorAll("[data-select-id]").forEach((row) => {
      const toggleSelect = () => {
        const id = row.dataset.selectId;
        state.selectedId = state.selectedId === id ? "" : id;
        render();
      };
      row.addEventListener("click", toggleSelect);
      row.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          toggleSelect();
        }
      });
    });
  }

  async function loadSnapshot(applyServerViewState = false, { background = false } = {}) {
    // Background polls skip while hidden, while a modal is open, or while another fetch is in flight
    // so periodic refreshes never pile up or disrupt active dialogs.
    if (background) {
      if (document.hidden || snapshotInFlightCount > 0) return;
      if (document.querySelector(".modal-backdrop:not(.hidden)")) return;
    }
    const requestSeq = ++snapshotRequestSeq;
    snapshotInFlightCount += 1;
    try {
      const stateUrl =
        state.repo && state.repo !== "all" ? `/api/state?repo=${encodeURIComponent(state.repo)}` : "/api/state";
      const nextSnapshot = await apiGet(stateUrl);
      // Discard out-of-order responses so an older poll never overwrites a newer mutation/SSE snapshot.
      if (requestSeq !== snapshotRequestSeq) return;
      if (background && (document.hidden || document.querySelector(".modal-backdrop:not(.hidden)"))) {
        return;
      }
      const nextJson = JSON.stringify(nextSnapshot);
      // Avoid DOM churn and scroll/focus resets when nothing in the snapshot changed.
      if (background && !applyServerViewState && nextJson === lastSnapshotJson) {
        return;
      }
      const prevRepo = snapshot?.shared?.config?.repo || "";
      const prevBranch = snapshot?.shared?.config?.branch || "";
      const prevConnected = Boolean(snapshot?.shared?.connected);
      snapshot = nextSnapshot;
      lastSnapshotJson = nextJson;
      const nextRepo = snapshot?.shared?.config?.repo || "";
      const nextBranch = snapshot?.shared?.config?.branch || "";
      const nextConnected = Boolean(snapshot?.shared?.connected);
      if (prevRepo !== nextRepo || prevBranch !== nextBranch || prevConnected !== nextConnected) {
        sharedEditPrompts.clear();
      }
      if (applyServerViewState && snapshot.viewState) {
        const validTabs = new Set(["memories", "local", "shared", "events"]);
        state.tab = validTabs.has(snapshot.viewState.tab) ? snapshot.viewState.tab : "memories";
        if (snapshot.viewState.scope) state.scope = snapshot.viewState.scope;
        if (snapshot.viewState.repo && snapshot.viewState.repo !== "all") {
          state.repo = snapshot.viewState.repo;
          repoFilterTouched = true;
        }
        state.selectedId = snapshot.viewState.selectedId || "";
      }
      if (!repoFilterTouched && snapshot?.currentRepo) {
        state.repo = snapshot.currentRepo;
      }
      render();
    } finally {
      snapshotInFlightCount = Math.max(0, snapshotInFlightCount - 1);
    }
  }

  // ---- Shared Repo Modal ----
  function renderRepoFilterList(syncScope, cfg) {
    const listEl = $("repo-filter-list");
    if (!listEl) return;
    listEl.classList.toggle("hidden", syncScope !== "my-repos");
    const activeRepos = new Set((snapshot?.repositories || []).map((r) => String(r || "").toLowerCase()));
    const allRepos = Array.from(
      new Set(
        [
          ...(snapshot?.shared?.availableRepos || []),
          ...(snapshot?.repositories || []),
          ...(Array.isArray(cfg?.subscribedRepos) ? cfg.subscribedRepos : []),
          ...(Array.isArray(cfg?.excludedRepos) ? cfg.excludedRepos : []),
        ].filter(Boolean)
      )
    ).sort((a, b) => a.localeCompare(b));
    if (!allRepos.length) {
      listEl.innerHTML = `<span class="help-text">No repository-targeted items or local repositories detected yet.</span>`;
      return;
    }
    const explicitSubscribed = new Set(
      (Array.isArray(cfg?.subscribedRepos) ? cfg.subscribedRepos : []).map((r) => String(r || "").toLowerCase())
    );
    const excludedSet = new Set(
      (Array.isArray(cfg?.excludedRepos) ? cfg.excludedRepos : []).map((r) => String(r || "").toLowerCase())
    );
    listEl.innerHTML = allRepos
      .map((repoSlug) => {
        const lower = repoSlug.toLowerCase();
        const isChecked = (activeRepos.has(lower) || explicitSubscribed.has(lower)) && !excludedSet.has(lower);
        const checked = isChecked ? " checked" : "";
        const activeHint = activeRepos.has(lower) ? ` <span class="muted">(active)</span>` : "";
        return `<label class="checkbox-row repo-filter-item"><input type="checkbox" class="repo-filter-cb" value="${escapeHtml(repoSlug)}"${checked} /><span>${escapeHtml(repoSlug)}${activeHint}</span></label>`;
      })
      .join("");
  }

  function openRepoModal() {
    setModalError("repo-modal-error", "");
    const cfg = snapshot?.shared?.config || {};
    const isConnected = Boolean(snapshot?.shared?.connected);
    $("input-repo-slug").value = cfg.repo || "";
    $("input-repo-create").checked = false;

    const filterSection = $("repo-sync-filter-section");
    const summary = $("repo-connected-summary");
    const disconnectRow = $("repo-disconnect-row");
    const disconnectConfirm = $("repo-disconnect-confirm");
    const createRow = $("repo-create-row");
    const repoInput = $("input-repo-slug");
    const submitBtn = $("btn-repo-connect");
    disconnectConfirm?.classList.add("hidden");

    const syncInputControls = () => {
      const typed = (repoInput?.value || "").trim();
      const repoChanged = !isConnected || (typed !== "" && typed !== (cfg.repo || ""));
      createRow?.classList.toggle("hidden", !repoChanged);
      if (!repoChanged) $("input-repo-create").checked = false;
      if (submitBtn) submitBtn.textContent = repoChanged ? "Connect & Sync" : "Save";
    };

    const scopeEl = $("input-sync-scope");
    if (scopeEl) {
      scopeEl.value = cfg.syncScope === "all" ? "all" : "my-repos";
      renderRepoFilterList(scopeEl.value, cfg);
      scopeEl.onchange = () => renderRepoFilterList(scopeEl.value, cfg);
    }

    if (repoInput) {
      repoInput.oninput = syncInputControls;
    }

    if (isConnected) {
      summary.classList.remove("hidden");
      summary.innerHTML = `<strong>${escapeHtml(cfg.repo)}</strong>${
        cfg.lastSyncCommit ? ` · <code>${escapeHtml(cfg.lastSyncCommit.slice(0, 7))}</code>` : ""
      }${cfg.lastSyncAt ? ` · synced ${escapeHtml(formatShortDate(cfg.lastSyncAt))}` : ""}`;
      filterSection?.classList.remove("hidden");
      disconnectRow.classList.remove("hidden");
      disconnectRow.style.display = "flex";
      const discName = $("disconnect-repo-name");
      if (discName) discName.textContent = cfg.repo || "repository";
      $("input-remove-managed").checked = true;
      $("btn-repo-disconnect").onclick = () => {
        disconnectRow.style.display = "none";
        disconnectConfirm?.classList.remove("hidden");
      };
      $("btn-repo-disconnect-cancel").onclick = () => {
        disconnectConfirm?.classList.add("hidden");
        disconnectRow.style.display = "flex";
      };
      $("btn-repo-disconnect-confirm").onclick = handleDisconnectRepo;
    } else {
      summary.classList.add("hidden");
      filterSection?.classList.add("hidden");
      disconnectRow.classList.add("hidden");
      disconnectRow.style.display = "none";
    }
    syncInputControls();
    openModal("modal-repo");
  }

  async function handleConnectRepo() {
    setModalError("repo-modal-error", "");
    const repo = $("input-repo-slug").value.trim();
    const createPrivate = $("input-repo-create").checked;
    const syncScope = $("input-sync-scope")?.value === "my-repos" ? "my-repos" : "all";
    const activeRepos = new Set((snapshot?.repositories || []).map((r) => String(r || "").toLowerCase()));
    const allCheckboxes = Array.from(document.querySelectorAll(".repo-filter-cb"));
    const subscribedRepos = allCheckboxes
      .filter((el) => el.checked && !activeRepos.has(el.value.toLowerCase()))
      .map((el) => el.value);
    const excludedRepos = allCheckboxes.filter((el) => !el.checked).map((el) => el.value);
    if (!repo) {
      setModalError("repo-modal-error", "Enter an owner/repo or Git URL.");
      return;
    }
    const btn = $("btn-repo-connect");
    const prevLabel = btn.textContent;
    btn.disabled = true;
    btn.textContent = "Saving…";
    try {
      const cfg = snapshot?.shared?.config || {};
      const sameConnected = Boolean(snapshot?.shared?.connected && cfg.repo === repo && !createPrivate);
      if (!sameConnected) {
        await apiPost("/api/shared/connect", { repo, createPrivate });
      }
      await apiPost("/api/shared/preferences", { syncScope, subscribedRepos, excludedRepos });
      closeModal("modal-repo");
      await loadSnapshot();
      showToast(sameConnected ? "Updated sync settings." : `Connected and synced ${repo}.`);
    } catch (err) {
      setModalError("repo-modal-error", err.message);
      showToast(err.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = prevLabel;
    }
  }

  async function handleDisconnectRepo() {
    setModalError("repo-modal-error", "");
    const removeManagedFiles = $("input-remove-managed").checked;
    try {
      await apiPost("/api/shared/disconnect", { removeManagedFiles });
      closeModal("modal-repo");
      await loadSnapshot();
      showToast("Disconnected shared guidance repository.");
    } catch (err) {
      setModalError("repo-modal-error", err.message);
      showToast(err.message, true);
    }
  }

  async function handleSyncNow() {
    const btn = $("btn-sync-now");
    btn.disabled = true;
    try {
      const res = await apiPost("/api/shared/sync");
      await loadSnapshot();
      const s = res.synced || {};
      const total = (s.instructionsAdded || 0) + (s.instructionsUpdated || 0) + (s.skillsAdded || 0) + (s.skillsUpdated || 0);
      showToast(total > 0 ? `Synced ${total} shared update(s).` : "Shared guidance is up to date.");
    } catch (err) {
      showToast(err.message, true);
    } finally {
      btn.disabled = false;
    }
  }

  // ---- Share Modal ----
  async function loadShareDraft(payload) {
    const reqSeq = ++shareDraftRequestSeq;
    setModalError("share-modal-error", "");
    $("btn-share-publish").disabled = true;
    try {
      const res = await apiPost("/api/shared/draft", payload);
      if (reqSeq !== shareDraftRequestSeq) return;
      const draft = res.draft;
      const derivedSlug =
        draft.relativePath
          ?.replace(/^instructions\//, "")
          .replace(/\.instructions\.md$/, "")
          .replace(/^skills\//, "")
          .replace(/\/SKILL\.md$/, "") || "";
      const extraFiles = draft.extraFiles || [];
      const shareTitle = draft.title || derivedSlug || "Shared guidance";
      activeShareDraft = {
        title: shareTitle,
        relativePath: draft.relativePath || "",
        content: draft.content || "",
        extraFiles,
        commitMessage: `copilot-evo: share ${derivedSlug || "guidance"}`,
        blocked: Boolean(draft.hasLeaks),
      };

      const typeLabels = {
        "path-scoped-instruction": "Instruction",
        "always-on-instruction": "Always-on",
        "cross-repo-skill": "Skill",
        "repo-targeted-skill": "Repo skill",
      };
      $("share-summary-title").textContent = shareTitle;
      $("share-summary-badge").textContent = typeLabels[draft.artifactType] || "Guidance";
      $("share-summary-preview").innerHTML = renderSharedBodyHtml({
        content: draft.content || "",
        description: draft.title || "",
      });
      const extraEl = $("share-summary-extra");
      if (extraFiles.length > 0) {
        extraEl.textContent = `+ ${extraFiles.length} reference file${extraFiles.length === 1 ? "" : "s"} included`;
        extraEl.classList.remove("hidden");
      } else {
        extraEl.textContent = "";
        extraEl.classList.add("hidden");
      }

      const connected = Boolean(snapshot?.shared?.connected);
      const box = $("share-safety-box");
      if (!connected) {
        box.className = "safety-box safety-warn";
        box.textContent = "Connect a private shared repository first before sharing.";
      } else if (draft.hasLeaks) {
        box.className = "safety-box safety-danger";
        box.innerHTML = `<strong>Potential secret detected:</strong> ${escapeHtml(
          (draft.leaks || [])
            .map((l) => {
              const detail = l.envKey || (l.type === "env_value_leak" ? "environment secret" : l.value);
              return detail ? `${l.type} (${detail})` : String(l.type || "secret");
            })
            .join(", ")
        )}. Use Refine in Copilot to edit before sharing.`;
      } else if (draft.sanitized || (draft.warnings || []).length > 0) {
        box.className = "safety-box safety-warn";
        const notes = [];
        if (draft.sanitized) notes.push("Sensitive tokens were redacted from this copy.");
        if ((draft.warnings || []).length > 0) notes.push(...draft.warnings);
        box.textContent = notes.join(" ");
      } else {
        box.className = "safety-box hidden";
        box.textContent = "";
      }

      const publishBtn = $("btn-share-publish");
      publishBtn.textContent = "Share";
      publishBtn.disabled = !connected || activeShareDraft.blocked;
    } catch (err) {
      if (reqSeq !== shareDraftRequestSeq) return;
      activeShareDraft = null;
      $("btn-share-publish").disabled = true;
      setModalError("share-modal-error", err.message);
      showToast(err.message, true);
    }
  }

  async function openShareModal(target) {
    setModalError("share-modal-error", "");
    const isLocal = target?.source === "local" && target?.asset;
    activeShareLocalAsset = isLocal ? target.asset : null;
    activeShareMemory = isLocal ? null : target?.memory || target || null;
    activeShareProposal = isLocal ? null : target?.proposal || null;
    activeShareDraft = null;

    // Clear previous draft UI before loading the new draft to avoid publishing stale content.
    $("share-summary-title").textContent = isLocal
      ? activeShareLocalAsset?.title || activeShareLocalAsset?.relativePath || "Local guidance"
      : activeShareMemory?.subject || "Memory";
    $("share-summary-badge").textContent = "";
    $("share-summary-preview").textContent = "Preparing…";
    $("share-summary-extra").textContent = "";
    $("share-summary-extra").classList.add("hidden");
    $("share-safety-box").className = "safety-box hidden";
    $("share-safety-box").textContent = "";
    $("btn-share-publish").disabled = true;
    $("btn-share-publish").textContent = "Share";

    let defaultType = "path-scoped-instruction";
    if (isLocal) {
      const asset = activeShareLocalAsset;
      defaultType =
        asset.kind === "skill"
          ? "cross-repo-skill"
          : asset.applyTo === "**" || asset.artifactType === "always-on-instruction"
            ? "always-on-instruction"
            : "path-scoped-instruction";
    } else if (activeShareMemory?.scope === "repository") {
      defaultType = "repo-targeted-skill";
    }

    const payload = {
      artifactType: defaultType,
      applyTo: isLocal ? activeShareLocalAsset?.applyTo || "" : "",
      targetRepo: isLocal
        ? snapshot?.currentRepo || ""
        : activeShareMemory?.repository || snapshot?.currentRepo || "",
    };
    if (activeShareLocalAsset) {
      payload.localRelativePath = activeShareLocalAsset.relativePath;
    } else if (activeShareMemory) {
      payload.memoryId = activeShareMemory.id;
    }

    const refineBtn = $("btn-share-refine-copilot");
    if (refineBtn) {
      refineBtn.innerHTML = `${ICON_SPARKLE}Refine in Copilot`;
    }

    openModal("modal-share");
    await loadShareDraft(payload);
  }

  function focusSharedItem(relativePath) {
    state.tab = "shared";
    state.sharedScope = "all";
    state.sharedRepo = "all";
    state.sharedSignal = "all";
    state.search = "";
    const searchEl = $("search-input");
    if (searchEl) searchEl.value = "";
    const published = (snapshot?.shared?.items || []).find((i) => i.relativePath === relativePath);
    if (published) {
      state.selectedId = published.id || published.relativePath;
    }
    render();
    scrollSelectedItemIntoView();
  }

  async function publishShareInBackground(job) {
    if (inFlightShares.has(job.relativePath)) {
      showToast(`Already sharing "${job.title}"…`);
      return;
    }
    inFlightShares.add(job.relativePath);
    showToast(`Sharing "${job.title}" with your team…`, { durationMs: 12000 });
    try {
      await apiPost("/api/shared/publish", {
        relativePath: job.relativePath,
        content: job.content,
        extraFiles: job.extraFiles,
        commitMessage: job.commitMessage,
        memoryId: job.memoryId,
        confirm: true,
      });
      await loadSnapshot();
      showToast(`Thanks for sharing "${job.title}"! Your team will benefit from this.`, {
        variant: "success",
        durationMs: 6500,
        actionLabel: "View",
        onAction: () => focusSharedItem(job.relativePath),
      });
    } catch (err) {
      showToast(`Couldn't share "${job.title}": ${err.message}`, {
        variant: "error",
        durationMs: 8000,
        actionLabel: "Retry",
        onAction: () => {
          publishShareInBackground(job);
        },
      });
    } finally {
      inFlightShares.delete(job.relativePath);
    }
  }

  function handleSharePublish() {
    if (!activeShareDraft || activeShareDraft.blocked) return;
    const job = {
      title: activeShareDraft.title,
      relativePath: activeShareDraft.relativePath,
      content: activeShareDraft.content,
      extraFiles: activeShareDraft.extraFiles,
      commitMessage: activeShareDraft.commitMessage,
      memoryId: activeShareMemory?.id || "",
    };
    closeModal("modal-share");
    publishShareInBackground(job);
  }

  // ---- Remove Shared Item Modal ----
  function openRemoveSharedModal(item) {
    setModalError("remove-modal-error", "");
    activeRemoveSharedItem = item;
    $("remove-shared-path").textContent = item.relativePath;
    $("remove-shared-commit").value = `copilot-evo: remove ${item.slug || item.relativePath}`;
    openModal("modal-remove-shared");
  }

  async function handleRemoveSharedConfirm() {
    if (!activeRemoveSharedItem) return;
    setModalError("remove-modal-error", "");
    const btn = $("btn-remove-shared-confirm");
    btn.disabled = true;
    btn.textContent = "Removing…";
    try {
      await apiPost("/api/shared/remove", {
        id: activeRemoveSharedItem.id || activeRemoveSharedItem.relativePath,
        relativePath: activeRemoveSharedItem.relativePath,
        commitMessage: $("remove-shared-commit").value.trim(),
        confirm: true,
      });
      sharedEditPrompts.delete(activeRemoveSharedItem.relativePath);
      closeModal("modal-remove-shared");
      state.selectedId = "";
      await loadSnapshot();
      showToast(`Removed ${activeRemoveSharedItem.relativePath}.`);
    } catch (err) {
      setModalError("remove-modal-error", err.message);
      showToast(err.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = "Confirm & Remove";
    }
  }

  // ---- Delete Local File Modal ----
  function openDeleteLocalModal(asset) {
    setModalError("delete-local-error", "");
    activeDeleteLocalAsset = asset;
    const desc = $("delete-local-desc");
    if (asset.kind === "skill") {
      const skillDir = asset.relativePath.replace(/\/SKILL\.md$/i, "/");
      desc.innerHTML = `This will permanently delete the personal skill folder <strong class="mono-inline">~/.copilot/${escapeHtml(skillDir)}</strong> (including its <code>SKILL.md</code> and any files inside it).`;
    } else {
      desc.innerHTML = `This will permanently delete <strong class="mono-inline">~/.copilot/${escapeHtml(asset.relativePath)}</strong>.`;
    }
    openModal("modal-delete-local");
  }

  async function handleDeleteLocalConfirm() {
    if (!activeDeleteLocalAsset) return;
    setModalError("delete-local-error", "");
    const btn = $("btn-delete-local-confirm");
    btn.disabled = true;
    btn.textContent = "Deleting…";
    try {
      await apiPost("/api/local/delete", {
        relativePath: activeDeleteLocalAsset.relativePath,
        confirm: true,
      });
      localEditPrompts.delete(activeDeleteLocalAsset.relativePath);
      const removedPath = activeDeleteLocalAsset.relativePath;
      activeDeleteLocalAsset = null;
      closeModal("modal-delete-local");
      state.selectedId = "";
      await loadSnapshot();
      showToast(`Deleted ~/.copilot/${removedPath}.`);
    } catch (err) {
      setModalError("delete-local-error", err.message);
      showToast(err.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = "Confirm & Delete";
    }
  }

  // ---- Dedicated session launches (Mining & Repo PR Graduation) ----
  async function launchMine(mode) {
    $("mine-menu").classList.add("hidden");
    $("btn-mine-menu").setAttribute("aria-expanded", "false");
    try {
      await apiPost("/api/mine/launch", {
        mode,
        repo: state.repo !== "all" ? state.repo : "",
      });
      showToast(
        mode === "schedule"
          ? "Sent mining automation setup to Copilot."
          : "Requested dedicated mining session."
      );
    } catch (err) {
      showToast(err.message, true);
    }
  }

  let pendingCopilotLaunch = null;
  const SPARKLE_SVG = `<svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M7.53 1.282a.5.5 0 0 1 .94 0l1.178 3.24a2.5 2.5 0 0 0 1.494 1.494l3.24 1.178a.5.5 0 0 1 0 .94l-3.24 1.178a2.5 2.5 0 0 0-1.494 1.494l-1.178 3.24a.5.5 0 0 1-.94 0l-1.178-3.24a2.5 2.5 0 0 0-1.494-1.494L1.618 8.134a.5.5 0 0 1 0-.94l3.24-1.178a2.5 2.5 0 0 0 1.494-1.494l1.178-3.24Z"></path></svg>`;

  function openCopilotLaunchModal(config) {
    if ((config.mode === "share" || config.mode === "share-local") && !snapshot?.shared?.connected) {
      openRepoModal();
      showToast("Connect a private shared repository first to share with your team.");
      return;
    }
    pendingCopilotLaunch = config;
    setModalError("copilot-launch-error", "");
    const titleEl = $("copilot-launch-title");
    const descEl = $("copilot-launch-desc");
    const ctxEl = $("copilot-launch-context");
    const notesEl = $("copilot-launch-notes");
    const submitBtn = $("btn-copilot-launch-submit");
    notesEl.value = "";

    if (config.mode === "share") {
      const repoLabel =
        snapshot?.shared?.config?.repo || snapshot?.shared?.repo || snapshot?.shared?.repoUrl || "connected team repository";
      titleEl.textContent = "Share with team";
      descEl.textContent =
        "Copilot will start a new session to check for duplicates, refine phrasing for teammates, and confirm before publishing.";
      ctxEl.innerHTML = `<strong>${escapeHtml(config.memory.subject)}</strong> · Team repo: <code>${escapeHtml(repoLabel)}</code>`;
      if (config.proposal?.kind === "graduate") {
        notesEl.value = `Suggested target: ${PROPOSAL_TARGET_LABELS[config.proposal.target] || config.proposal.target} — ${config.proposal.reason}`;
      }
      notesEl.placeholder = 'e.g. "Apply only to TypeScript repos", "Merge into our PR review skill", or leave blank…';
      submitBtn.innerHTML = `${SPARKLE_SVG}Share with team`;
    } else if (config.mode === "edit-shared") {
      const repoLabel =
        snapshot?.shared?.config?.repo || snapshot?.shared?.repo || snapshot?.shared?.repoUrl || "connected team repository";
      titleEl.textContent = "Edit in new Copilot session";
      descEl.textContent =
        "Copilot will start a new session to refine this shared guidance, show a diff preview, and confirm before committing and pushing.";
      ctxEl.innerHTML = `<strong>${escapeHtml(config.item.title || config.item.relativePath)}</strong> · <code>${escapeHtml(config.item.relativePath)}</code> (${escapeHtml(repoLabel)})`;
      notesEl.placeholder = 'e.g. "Tighten the rules for TypeScript", "Add a concrete example", or leave blank…';
      submitBtn.innerHTML = `${SPARKLE_SVG}Edit in Copilot`;
    } else if (config.mode === "share-local") {
      const repoLabel =
        snapshot?.shared?.config?.repo || snapshot?.shared?.repo || snapshot?.shared?.repoUrl || "connected team repository";
      titleEl.textContent = "Share local file with team";
      descEl.textContent =
        "Copilot will start a new session to check for duplicates, sanitize this local guidance for teammates, and confirm before publishing.";
      ctxEl.innerHTML = `<strong>${escapeHtml(config.asset.title || config.asset.relativePath)}</strong> · Team repo: <code>${escapeHtml(repoLabel)}</code>`;
      notesEl.placeholder = 'e.g. "Generalize for all repos", "Publish as a cross-repo skill", or leave blank…';
      submitBtn.innerHTML = `${SPARKLE_SVG}Share with team`;
    } else if (config.mode === "update-memory") {
      titleEl.textContent = "Update memory in Copilot";
      descEl.textContent =
        "Copilot will start a new session to verify the corrected fact and update it via store_memory after your confirmation.";
      ctxEl.innerHTML = `<strong>${escapeHtml(config.memory.subject)}</strong> · ${config.memory.scope === "repository" ? `<code>${escapeHtml(config.memory.repository || "repo")}</code>` : "User memory"}`;
      notesEl.value = config.proposal?.suggestedFact ? `Suggested update: ${config.proposal.suggestedFact}` : "";
      notesEl.placeholder = 'e.g. "Replace with the updated command or behavior", or leave blank…';
      submitBtn.innerHTML = `${SPARKLE_SVG}Update memory`;
    } else if (config.mode === "grad-user") {
      titleEl.textContent = "Graduate to instructions / skills";
      descEl.textContent =
        "Copilot will start a new session to inspect ~/.copilot/, pick the right instruction or skill file, and confirm before writing.";
      ctxEl.innerHTML = `<strong>${escapeHtml(config.memory.subject)}</strong> · Target: <code>~/.copilot/</code>`;
      if (config.proposal?.kind === "graduate") {
        notesEl.value = `Suggested target: ${PROPOSAL_TARGET_LABELS[config.proposal.target] || config.proposal.target} — ${config.proposal.reason}`;
      }
      notesEl.placeholder = 'e.g. "Turn this into a skill", "Merge into my existing rules", or leave blank…';
      submitBtn.innerHTML = `${SPARKLE_SVG}Graduate`;
    } else {
      const repoLabel = config.item.repository || config.item.targetRepo || snapshot?.currentRepo || "target repository";
      titleEl.textContent = "Graduate to repository PR";
      descEl.textContent =
        "Copilot will start a new session in the target repository to inspect .github/, propose the right asset, and confirm before opening a PR.";
      ctxEl.innerHTML = `<strong>${escapeHtml(config.item.title || config.item.subject || "Item")}</strong> · Target: <code>${escapeHtml(repoLabel)}</code>`;
      if (config.proposal?.kind === "graduate") {
        notesEl.value = `Suggested target: ${PROPOSAL_TARGET_LABELS[config.proposal.target] || config.proposal.target} — ${config.proposal.reason}`;
      }
      notesEl.placeholder = 'e.g. "Add as a path-scoped instruction for src/api/**", or leave blank…';
      submitBtn.innerHTML = `${SPARKLE_SVG}Graduate`;
    }

    openModal("modal-copilot-launch");
    notesEl.focus();
  }

  async function handleCopilotLaunchSubmit() {
    if (!pendingCopilotLaunch) return;
    setModalError("copilot-launch-error", "");
    const userNotes = $("copilot-launch-notes").value.trim();
    const submitBtn = $("btn-copilot-launch-submit");
    const prevHtml = submitBtn.innerHTML;
    submitBtn.disabled = true;
    submitBtn.textContent = "Launching…";
    try {
      if (pendingCopilotLaunch.mode === "share") {
        await launchShareWithTeam(pendingCopilotLaunch.memory, userNotes);
      } else if (pendingCopilotLaunch.mode === "edit-shared") {
        await launchSharedEdit(pendingCopilotLaunch.item, userNotes);
      } else if (pendingCopilotLaunch.mode === "share-local") {
        await launchLocalShare(pendingCopilotLaunch.asset, userNotes);
      } else if (pendingCopilotLaunch.mode === "update-memory") {
        await launchMemoryUpdate(pendingCopilotLaunch.memory, userNotes);
      } else if (pendingCopilotLaunch.mode === "grad-user") {
        await launchUserGraduation(pendingCopilotLaunch.memory, userNotes);
      } else {
        await launchRepoGraduation(pendingCopilotLaunch.sourceType, pendingCopilotLaunch.item, userNotes);
      }
      closeModal("modal-copilot-launch");
      pendingCopilotLaunch = null;
    } catch (err) {
      setModalError("copilot-launch-error", err.message);
    } finally {
      submitBtn.disabled = false;
      submitBtn.innerHTML = prevHtml;
    }
  }

  async function launchShareWithTeam(memory, userNotes = "") {
    await apiPost("/api/shared/launch", {
      id: memory.id,
      userNotes,
    });
    showToast("Requested dedicated Copilot session to share with your team.");
  }

  async function launchMemoryUpdate(memory, userNotes = "") {
    await apiPost("/api/memory/update-launch", {
      id: memory.id,
      userNotes,
    });
    showToast("Requested dedicated Copilot session to update this memory.");
  }

  async function dismissProposal(memoryId) {
    try {
      await apiPost("/api/proposals/dismiss", { memoryId });
      await loadSnapshot();
      showToast("Proposal dismissed.");
    } catch (err) {
      showToast(err.message, true);
    }
  }

  async function launchSharedEdit(item, userNotes = "") {
    await apiPost("/api/shared/edit-launch", {
      relativePath: item.relativePath,
      userNotes,
    });
    showToast("Requested dedicated Copilot session to edit shared guidance.");
  }

  async function launchLocalEdit(asset, userNotes = "") {
    await apiPost("/api/local/edit-launch", {
      relativePath: asset.relativePath,
      userNotes,
    });
    showToast("Requested dedicated Copilot session to edit local guidance.");
  }

  async function launchLocalShare(asset, userNotes = "") {
    await apiPost("/api/local/share-launch", {
      relativePath: asset.relativePath,
      userNotes,
    });
    showToast("Requested dedicated Copilot session to share local guidance with your team.");
  }

  async function launchUserGraduation(memory, userNotes = "") {
    await apiPost("/api/graduate/user-launch", {
      id: memory.id,
      userNotes,
    });
    showToast("Requested dedicated Copilot graduation session for ~/.copilot/.");
  }

  async function launchRepoGraduation(sourceType, item, userNotes = "") {
    await apiPost("/api/graduate/repo-launch", {
      sourceType,
      id: sourceType === "shared" ? item.id || item.relativePath : item.id,
      repository: item.repository || item.targetRepo || snapshot?.currentRepo || "",
      userNotes,
    });
    showToast("Requested dedicated repository graduation session in Copilot.");
  }

  async function refreshPrStatus(graduationId) {
    try {
      const res = await apiPost("/api/graduate/refresh-pr", { id: graduationId });
      await loadSnapshot();
      showToast(`PR status: ${res.record?.status || "updated"}.`);
    } catch (err) {
      showToast(err.message, true);
    }
  }

  function wireSplitter() {
    const splitter = $("pane-splitter");
    const content = $("content");
    if (!splitter || !content) return;
    let dragging = false;
    splitter.addEventListener("pointerdown", (e) => {
      dragging = true;
      splitter.classList.add("dragging");
      splitter.setPointerCapture(e.pointerId);
    });
    splitter.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const rect = content.getBoundingClientRect();
      if (!rect.height) return;
      const pct = Math.max(22, Math.min(76, ((e.clientY - rect.top) / rect.height) * 100));
      content.style.setProperty("--split-top", `${pct.toFixed(1)}%`);
    });
    const stopDrag = () => {
      if (!dragging) return;
      dragging = false;
      splitter.classList.remove("dragging");
    };
    splitter.addEventListener("pointerup", stopDrag);
    splitter.addEventListener("pointercancel", stopDrag);
  }

  function wireEvents() {
    $("tab-memories").addEventListener("click", () => {
      state.tab = "memories";
      state.selectedId = "";
      render();
    });
    $("tab-local").addEventListener("click", () => {
      state.tab = "local";
      state.selectedId = "";
      render();
    });
    $("tab-shared").addEventListener("click", () => {
      state.tab = "shared";
      state.selectedId = "";
      render();
    });
    $("tab-events").addEventListener("click", () => {
      state.tab = "events";
      state.selectedId = "";
      render();
    });

    document.querySelectorAll("#events-filters .chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        state.eventKind = chip.dataset.eventKind;
        state.selectedId = "";
        render();
      });
    });

    $("search-input").addEventListener("input", (e) => {
      state.search = e.target.value;
      render();
    });

    document.querySelectorAll("#memories-scope-switch .seg").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.scope = btn.dataset.scope;
        state.selectedId = "";
        render();
      });
    });

    $("repo-filter").addEventListener("change", (e) => {
      repoFilterTouched = true;
      state.repo = e.target.value;
      if (state.repo !== "all" && state.scope === "user") {
        state.scope = "repository";
      }
      render();
      if (state.repo !== "all") loadSnapshot(false, { background: true }).catch(() => {});
    });

    $("memories-sort").addEventListener("change", (e) => {
      state.sort = e.target.value;
      render();
    });

    document.querySelectorAll("#local-kind-switch .seg").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.localKind = btn.dataset.localKind;
        state.selectedId = "";
        render();
      });
    });

    $("local-sort").addEventListener("change", (e) => {
      state.localSort = e.target.value;
      render();
    });

    document.querySelectorAll("#shared-scope-switch .seg").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.sharedScope = btn.dataset.sharedScope;
        if (state.sharedScope === "cross-repo") state.sharedRepo = "all";
        state.selectedId = "";
        render();
      });
    });

    $("shared-repo-filter").addEventListener("change", (e) => {
      state.sharedRepo = e.target.value;
      if (state.sharedRepo !== "all" && state.sharedScope === "cross-repo") {
        state.sharedScope = "repo";
      }
      render();
    });

    $("shared-sort").addEventListener("change", (e) => {
      state.sharedSort = e.target.value;
      render();
    });

    function closeAllTopbarMenus() {
      $("mine-menu").classList.add("hidden");
      $("btn-mine-menu").setAttribute("aria-expanded", "false");
      $("capture-menu").classList.add("hidden");
      $("btn-capture-menu").setAttribute("aria-expanded", "false");
      $("shared-repo-menu").classList.add("hidden");
      $("btn-shared-repo").setAttribute("aria-expanded", "false");
      $("update-menu").classList.add("hidden");
      $("btn-update-menu").setAttribute("aria-expanded", "false");
    }

    // Plugin update menu toggle & actions.
    $("btn-update-menu").addEventListener("click", (e) => {
      e.stopPropagation();
      const wasOpen = !$("update-menu").classList.contains("hidden");
      closeAllTopbarMenus();
      if (!wasOpen) {
        $("update-menu").classList.remove("hidden");
        $("btn-update-menu").setAttribute("aria-expanded", "true");
      }
    });
    $("btn-update-copy-cmd").addEventListener("click", async () => {
      closeAllTopbarMenus();
      const cmd = snapshot?.pluginUpdate?.updateCommand || "copilot plugin update copilot-evo";
      await copyText(cmd, "Copied! Run in your terminal, then reload extensions.");
    });
    $("link-update-release").addEventListener("click", () => {
      closeAllTopbarMenus();
    });
    $("btn-update-dismiss").addEventListener("click", async () => {
      closeAllTopbarMenus();
      const version = snapshot?.pluginUpdate?.latestVersion || "";
      try {
        await apiPost("/api/update/dismiss", { version });
        await loadSnapshot();
      } catch (err) {
        showToast(err.message || "Failed to dismiss update notice.", true);
      }
    });

    // Capture mode menu toggle.
    $("btn-capture-menu").addEventListener("click", (e) => {
      e.stopPropagation();
      const wasOpen = !$("capture-menu").classList.contains("hidden");
      closeAllTopbarMenus();
      if (!wasOpen) {
        $("capture-menu").classList.remove("hidden");
        $("btn-capture-menu").setAttribute("aria-expanded", "true");
      }
    });
    document.querySelectorAll("#capture-menu [data-capture-mode]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const mode = btn.dataset.captureMode;
        closeAllTopbarMenus();
        try {
          const res = await apiPost("/api/capture-config", { mode });
          if (res.ok) {
            const labels = { passive: "Passive", balanced: "Balanced", aggressive: "Aggressive" };
            showToast(`Memory saving set to ${labels[mode] || mode}.`);
            await loadSnapshot();
          } else {
            showToast(res.error || "Failed to update memory saving mode.");
          }
        } catch (err) {
          showToast(err.message || "Failed to update memory saving mode.");
        }
      });
    });

    // Mine menu toggle.
    $("btn-mine-menu").addEventListener("click", (e) => {
      e.stopPropagation();
      const wasOpen = !$("mine-menu").classList.contains("hidden");
      closeAllTopbarMenus();
      if (!wasOpen) {
        $("mine-menu").classList.remove("hidden");
        $("btn-mine-menu").setAttribute("aria-expanded", "true");
      }
    });

    // Shared repo menu toggle (opens connect modal directly when disconnected).
    $("btn-shared-repo").addEventListener("click", (e) => {
      e.stopPropagation();
      if (!snapshot?.shared?.connected) {
        closeAllTopbarMenus();
        openRepoModal();
        return;
      }
      const wasOpen = !$("shared-repo-menu").classList.contains("hidden");
      closeAllTopbarMenus();
      if (!wasOpen) {
        $("shared-repo-menu").classList.remove("hidden");
        $("btn-shared-repo").setAttribute("aria-expanded", "true");
      }
    });
    $("btn-sync-now").addEventListener("click", () => {
      closeAllTopbarMenus();
      handleSyncNow();
    });
    $("btn-manage-shared-repo").addEventListener("click", () => {
      closeAllTopbarMenus();
      openRepoModal();
    });

    document.addEventListener("click", closeAllTopbarMenus);

    $("btn-mine-now").addEventListener("click", () => launchMine("now"));
    $("btn-mine-schedule").addEventListener("click", () => launchMine("schedule"));

    // Modals close buttons.
    document.querySelectorAll("[data-close-modal]").forEach((btn) => {
      btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
    });
    document.querySelectorAll(".modal-backdrop").forEach((backdrop) => {
      backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) backdrop.classList.add("hidden");
      });
    });

    // Escape closes active modal first, then collapses detail drawer.
    window.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      const openModalEl = document.querySelector(".modal-backdrop:not(.hidden)");
      if (openModalEl) {
        openModalEl.classList.add("hidden");
        return;
      }
      if (state.selectedId) {
        state.selectedId = "";
        render();
      }
    });

    $("btn-repo-connect").addEventListener("click", handleConnectRepo);

    $("btn-share-publish").addEventListener("click", handleSharePublish);
    $("btn-share-refine-copilot")?.addEventListener("click", () => {
      closeModal("modal-share");
      if (activeShareLocalAsset) {
        openCopilotLaunchModal({ mode: "share-local", asset: activeShareLocalAsset });
      } else if (activeShareMemory) {
        openCopilotLaunchModal({ mode: "share", memory: activeShareMemory, proposal: activeShareProposal });
      }
    });

    $("btn-remove-shared-confirm").addEventListener("click", handleRemoveSharedConfirm);
    $("btn-delete-local-confirm").addEventListener("click", handleDeleteLocalConfirm);
    $("btn-copilot-launch-submit").addEventListener("click", handleCopilotLaunchSubmit);
    $("copilot-launch-notes").addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        handleCopilotLaunchSubmit();
      }
    });

    wireSplitter();
  }

  function connectEvents() {
    const es = new EventSource("/api/events");
    es.addEventListener("update", () => {
      loadSnapshot().catch(() => {});
    });
  }

  function startAutoRefresh() {
    // Session logs (~/.copilot/session-state/*/events.jsonl) are written by other Copilot sessions
    // outside ~/.copilot/evo/, so poll periodically and refresh when returning to the panel.
    const triggerBackgroundRefresh = () => {
      loadSnapshot(false, { background: true }).catch(() => {});
    };
    window.setInterval(triggerBackgroundRefresh, AUTO_REFRESH_INTERVAL_MS);
    window.addEventListener("focus", triggerBackgroundRefresh);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) triggerBackgroundRefresh();
    });
  }

  async function init() {
    wireEvents();
    try {
      const cfg = await apiGet("/api/config");
      canvasToken = cfg.canvasToken || "";
      await loadSnapshot(true);
      connectEvents();
      startAutoRefresh();
    } catch (err) {
      $("telemetry-line").textContent = `Error loading dashboard: ${err.message}`;
    }
  }

  init();
})();
