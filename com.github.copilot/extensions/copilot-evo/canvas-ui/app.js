(() => {
  const ARTIFACT_LABELS = {
    "path-scoped-instruction": "Path instruction",
    "always-on-instruction": "Always-on rule",
    "cross-repo-skill": "Cross-repo skill",
    "repo-targeted-skill": "Repo skill",
  };

  const ARTIFACT_SHORT = {
    "path-scoped-instruction": { label: "PATH", cls: "is-path" },
    "always-on-instruction": { label: "ALWAYS", cls: "is-always" },
    "cross-repo-skill": { label: "SKILL", cls: "is-skill" },
    "repo-targeted-skill": { label: "REPO SKILL", cls: "is-repo-skill" },
  };

  const SHARE_ICON_SVG = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 10.5V2.8m0 0L5.2 5.6M8 2.8l2.8 2.8M3 10.2v2a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-2" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

  let canvasToken = "";
  let snapshot = null;
  let state = {
    tab: "memories",
    scope: "all",
    repo: "all",
    sort: "recent",
    sharedKind: "all",
    artifactType: "all",
    search: "",
    selectedId: "",
  };

  let activeShareMemory = null;
  let activeShareExtraFiles = [];
  let activeShareBlocked = false;
  let activeUserGradMemory = null;
  let activeEditSharedItem = null;
  let activeRemoveSharedItem = null;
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

  function formatCompactDate(iso) {
    if (!iso) return "";
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return String(iso);
    return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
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

  function showToast(message, isError = false) {
    const el = $("toast");
    el.textContent = message;
    el.classList.toggle("toast-error", Boolean(isError));
    el.classList.remove("hidden");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add("hidden"), 4200);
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

  function getFilteredMemories() {
    const list = snapshot?.observedMemories?.memories || [];
    const q = state.search.trim().toLowerCase();
    const filtered = list.filter((m) => {
      if (state.scope !== "all" && m.scope !== state.scope) return false;
      if (state.repo !== "all" && (m.repository || "") !== state.repo) return false;
      if (!q) return true;
      const citeText = Array.isArray(m.citations) ? m.citations.join(" ") : String(m.citations || "");
      const hay = `${m.subject} ${m.fact} ${m.reason} ${m.repository || ""} ${citeText}`.toLowerCase();
      return hay.includes(q);
    });

    const sorted = [...filtered];
    if (state.sort === "votes") {
      sorted.sort((a, b) => {
        const netA = (a.observedUpvotes || 0) - (a.observedDownvotes || 0);
        const netB = (b.observedUpvotes || 0) - (b.observedDownvotes || 0);
        if (netB !== netA) return netB - netA;
        return String(b.lastSeenAt || "").localeCompare(String(a.lastSeenAt || ""));
      });
    } else if (state.sort === "subject") {
      sorted.sort((a, b) => String(a.subject || "").localeCompare(String(b.subject || "")));
    }
    return sorted;
  }

  function getFilteredShared() {
    const list = snapshot?.shared?.items || [];
    const q = state.search.trim().toLowerCase();
    return list.filter((item) => {
      if (state.sharedKind === "instruction" && item.kind !== "instruction") return false;
      if (state.sharedKind === "skill" && item.kind !== "skill") return false;
      if (state.artifactType !== "all" && item.artifactType !== state.artifactType) return false;
      if (!q) return true;
      const hay = `${item.title} ${item.slug || ""} ${item.relativePath} ${item.description} ${item.applyTo} ${item.targetRepo} ${item.content}`.toLowerCase();
      return hay.includes(q);
    });
  }

  function getGraduationsForMemory(memoryId) {
    return (snapshot?.graduations || []).filter((g) => g.sourceId === memoryId);
  }

  function getGraduationsForShared(relativePath) {
    return (snapshot?.graduations || []).filter((g) => g.sourceId === relativePath);
  }

  function renderHeader() {
    if (!snapshot) return;
    const { counts, shared, currentRepo } = snapshot;
    const parts = [`${counts.memories} memories`, `${counts.shared} shared`];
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

    $("count-memories").textContent = String(counts.memories);
    $("count-shared").textContent = String(counts.shared);
    $("conflict-dot").classList.toggle("hidden", !(counts.conflicts > 0));

    $("btn-sync-now").classList.toggle("hidden", !shared.connected);
    $("shared-repo-label").textContent = shared.connected ? "Shared repo" : "Connect repo";

    const settingsUrl = snapshot.observedMemories?.settingsUrl || "https://github.com/settings/copilot/memory";
    const settingsLink = $("github-settings-link");
    settingsLink.href = settingsUrl;
    settingsLink.classList.toggle("hidden", state.tab !== "memories");
    $("sessions-scanned-label").textContent = `${snapshot.observedMemories?.sessionsScanned || 0} local sessions`;

    $("tab-memories").classList.toggle("active", state.tab === "memories");
    $("tab-memories").setAttribute("aria-selected", String(state.tab === "memories"));
    $("tab-shared").classList.toggle("active", state.tab === "shared");
    $("tab-shared").setAttribute("aria-selected", String(state.tab === "shared"));

    $("memories-scope-switch").classList.toggle("hidden", state.tab !== "memories");
    $("memories-filters").classList.toggle("hidden", state.tab !== "memories");
    $("shared-kind-switch").classList.toggle("hidden", state.tab !== "shared");
    $("shared-filters").classList.toggle("hidden", state.tab !== "shared");
    $("search-input").placeholder =
      state.tab === "memories" ? "Search observed memories by subject, fact, or repo…" : "Search shared instructions and skills…";

    // Sync repo filter options.
    const repoSelect = $("repo-filter");
    const repos = snapshot.observedMemories?.repositories || [];
    const currentValue = state.repo;
    repoSelect.innerHTML = `<option value="all">All repos (${repos.length})</option>${repos
      .map((r) => `<option value="${escapeHtml(r)}">${escapeHtml(r)}</option>`)
      .join("")}`;
    repoSelect.value = repos.includes(currentValue) ? currentValue : "all";
    state.repo = repoSelect.value;
    repoSelect.classList.toggle("is-filtered", state.repo !== "all");

    $("memories-sort").value = state.sort;

    // Sync active controls.
    document.querySelectorAll("#memories-scope-switch .seg").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.scope === state.scope);
    });
    document.querySelectorAll("#shared-kind-switch .seg").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.sharedKind === state.sharedKind);
    });
    document.querySelectorAll("#shared-filters .chip").forEach((chip) => {
      chip.classList.toggle("active", chip.dataset.artifact === state.artifactType);
    });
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
    const total = snapshot?.counts?.memories || 0;
    $("memories-shown-count").textContent =
      items.length === total ? `${items.length} shown` : `${items.length} of ${total}`;

    if (!items.length) {
      container.innerHTML = `
        <div class="empty-state">
          <h3>No observed memories match</h3>
          <p>Adjust your search or filters, or run <strong>Mine</strong> to extract durable memories from recent local Copilot sessions.</p>
        </div>
      `;
      return;
    }

    const header = `
      <div class="exp-header" role="row">
        <span>Scope</span>
        <span>Memory</span>
        <span class="col-num">Votes</span>
        <span class="col-action" title="Share sanitized copy to team">Share</span>
      </div>
    `;

    const rows = items
      .map((m) => {
        const selected = m.id === state.selectedId ? " selected" : "";
        const isRepo = m.scope === "repository";
        const kindBadge = isRepo
          ? `<span class="row-kind is-repo">Repo</span>`
          : `<span class="row-kind is-user">User</span>`;
        const repoTag = m.repository
          ? `<span class="exp-repo" title="${escapeHtml(m.repository)}">${escapeHtml(m.repository)}</span>`
          : "";
        const grads = getGraduationsForMemory(m.id);
        const gradPill = grads.some((g) => g.status === "merged" || g.status === "applied")
          ? `<span class="pill pill-green">Graduated</span>`
          : grads.some((g) => g.status === "pending")
            ? `<span class="pill pill-warn">PR pending</span>`
            : "";
        const up = m.observedUpvotes || 0;
        const down = m.observedDownvotes || 0;
        const hasVotes = up > 0 || down > 0;
        const votesText = hasVotes
          ? `${up > 0 ? `+${up}` : ""}${up > 0 && down > 0 ? "/" : ""}${down > 0 ? `-${down}` : ""}`
          : "—";
        const dateText = formatCompactDate(m.lastSeenAt || m.firstSeenAt);

        return `
          <div class="exp-row${selected}" role="button" tabindex="0" data-select-id="${escapeHtml(m.id)}">
            ${kindBadge}
            <div class="exp-main">
              <div class="exp-title-line">
                <span class="exp-title">${escapeHtml(m.subject)}</span>
                ${repoTag}
                ${gradPill}
                <span class="exp-date">${escapeHtml(dateText)}</span>
              </div>
              <div class="exp-summary">${escapeHtml(m.fact)}</div>
            </div>
            <span class="exp-votes${hasVotes ? "" : " is-zero"}" title="Locally observed vote_memory calls (+${up} / -${down})">${escapeHtml(votesText)}</span>
            <div class="col-action">
              <button class="row-share-icon" type="button" data-quick-share="${escapeHtml(m.id)}" title="Share sanitized copy to team">${SHARE_ICON_SVG}</button>
            </div>
          </div>
        `;
      })
      .join("");

    container.innerHTML = header + rows;
  }

  function renderMemoryDetail(memory) {
    const pane = $("detail-content");
    if (!memory) {
      pane.innerHTML = "";
      return;
    }

    const settingsUrl = snapshot.observedMemories?.settingsUrl || "https://github.com/settings/copilot/memory";
    const isRepo = memory.scope === "repository";
    const up = memory.observedUpvotes || 0;
    const down = memory.observedDownvotes || 0;
    const grads = getGraduationsForMemory(memory.id);
    const sharedConnected = Boolean(snapshot.shared?.connected);
    const citationItems = Array.isArray(memory.citations)
      ? memory.citations.filter(Boolean)
      : String(memory.citations || "")
          .split(/\r?\n|;\s*/)
          .map((s) => s.trim())
          .filter(Boolean);

    pane.innerHTML = `
      <div class="detail-top">
        <div>
          <h2>${escapeHtml(memory.subject)}</h2>
          <div class="detail-badges">
            <span class="pill ${isRepo ? "pill-purple" : "pill-blue"}">${isRepo ? "Repository scope" : "User scope"}</span>
            ${memory.repository ? `<span class="pill">${escapeHtml(memory.repository)}</span>` : ""}
            <span class="pill" title="Locally observed vote_memory calls">Local votes: +${up} / -${down}</span>
            <span class="pill">Observed ${escapeHtml(formatShortDate(memory.lastSeenAt || memory.firstSeenAt))}</span>
          </div>
        </div>
        <button id="btn-close-detail" class="btn-close" type="button" title="Close details (Esc)" aria-label="Close details">×</button>
      </div>

      <div class="detail-actions">
        <button id="btn-detail-share" class="btn btn-primary" type="button" title="${sharedConnected ? "Copy and sanitize to your team's private shared repo" : "Connect a shared repo first to publish"}">
          Share with team
        </button>
        ${
          isRepo
            ? `<button id="btn-detail-grad-repo" class="btn" type="button">Graduate to repo PR</button>`
            : `<button id="btn-detail-grad-user" class="btn" type="button">Graduate to ~/.copilot/</button>`
        }
        <a class="btn-link" href="${escapeHtml(settingsUrl)}" target="_blank" rel="noopener noreferrer">
          Manage / Delete on GitHub ↗
        </a>
      </div>

      <div class="section-label">Fact</div>
      <p class="detail-box">${escapeHtml(memory.fact)}</p>

      ${
        memory.reason
          ? `<div class="section-label">Why it matters</div><p class="detail-box">${escapeHtml(memory.reason)}</p>`
          : ""
      }

      ${
        citationItems.length
          ? `<div class="section-label">Citations</div>
             <div class="detail-box"><ul class="citation-list">${citationItems.map((c) => `<li>${escapeHtml(c)}</li>`).join("")}</ul></div>`
          : ""
      }

      ${
        grads.length
          ? `<div class="section-label">Graduation history</div>
             <div class="detail-box">
               ${grads
                 .map((g) => {
                   const statusClass =
                     g.status === "applied" || g.status === "merged"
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
    $("btn-detail-share")?.addEventListener("click", () => openShareModal(memory));
    $("btn-detail-grad-user")?.addEventListener("click", () => openUserGradModal(memory));
    $("btn-detail-grad-repo")?.addEventListener("click", () => launchRepoGraduation("repository-memory", memory));
    pane.querySelectorAll("[data-refresh-pr]").forEach((btn) => {
      btn.addEventListener("click", () => refreshPrStatus(btn.dataset.refreshPr));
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
          <p>Switch to <strong>Memories</strong> and click the share icon on any memory to publish a sanitized instruction or skill.</p>
        </div>
      `;
      return;
    }

    const header = `
      <div class="exp-header is-shared" role="row">
        <span>Type</span>
        <span>Shared guidance</span>
        <span class="col-num">Target</span>
      </div>
    `;

    const rows = items
      .map((item) => {
        const selected = item.relativePath === state.selectedId ? " selected" : "";
        const badge = ARTIFACT_SHORT[item.artifactType] || { label: "ITEM", cls: "is-path" };
        const target = item.targetRepo || item.applyTo || "Global";
        const conflictPill = item.conflict ? `<span class="pill pill-warn">Conflict</span>` : "";
        return `
          <div class="exp-row is-shared${selected}" role="button" tabindex="0" data-select-id="${escapeHtml(item.relativePath)}">
            <span class="row-kind ${badge.cls}">${escapeHtml(badge.label)}</span>
            <div class="exp-main">
              <div class="exp-title-line">
                <span class="exp-title">${escapeHtml(item.title || item.relativePath)}</span>
                <span class="exp-repo" title="${escapeHtml(item.relativePath)}">${escapeHtml(item.relativePath)}</span>
                ${conflictPill}
              </div>
              <div class="exp-summary">${escapeHtml(item.description || item.body || item.relativePath)}</div>
            </div>
            <span class="exp-target" title="${escapeHtml(target)}">${escapeHtml(target)}</span>
          </div>
        `;
      })
      .join("");

    container.innerHTML = header + rows;
  }

  function renderSharedDetail(item) {
    const pane = $("detail-content");
    if (!item) {
      pane.innerHTML = "";
      return;
    }

    const typeLabel = ARTIFACT_LABELS[item.artifactType] || item.artifactType;
    const grads = getGraduationsForShared(item.relativePath);
    const refs = item.references || [];

    pane.innerHTML = `
      <div class="detail-top">
        <div>
          <h2>${escapeHtml(item.title || item.relativePath)}</h2>
          <div class="detail-badges">
            <span class="pill pill-blue">${escapeHtml(typeLabel)}</span>
            ${item.applyTo ? `<span class="pill">applyTo: ${escapeHtml(item.applyTo)}</span>` : ""}
            ${item.targetRepo ? `<span class="pill">targetRepo: ${escapeHtml(item.targetRepo)}</span>` : ""}
            <span class="pill">${escapeHtml(item.relativePath)}</span>
          </div>
        </div>
        <button id="btn-close-detail" class="btn-close" type="button" title="Close details (Esc)" aria-label="Close details">×</button>
      </div>

      <div class="detail-actions">
        <button id="btn-shared-edit" class="btn btn-primary" type="button">Edit</button>
        <button id="btn-shared-grad-repo" class="btn" type="button">Graduate to repo PR</button>
        <button id="btn-shared-remove" class="btn btn-danger-quiet" type="button">Remove</button>
      </div>

      <div class="section-label">Managed local path</div>
      <p class="detail-box mono-inline">${escapeHtml(item.localPath || "")}</p>

      <div class="section-label">Content</div>
      <pre class="code-block">${escapeHtml(item.content || "")}</pre>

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
             <div class="detail-box">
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
    $("btn-shared-edit")?.addEventListener("click", () => openEditSharedModal(item));
    $("btn-shared-grad-repo")?.addEventListener("click", () => launchRepoGraduation("shared", item));
    $("btn-shared-remove")?.addEventListener("click", () => openRemoveSharedModal(item));
    pane.querySelectorAll("[data-refresh-pr]").forEach((btn) => {
      btn.addEventListener("click", () => refreshPrStatus(btn.dataset.refreshPr));
    });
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
    } else {
      currentItems = getFilteredShared();
      selectedItem = currentItems.find((i) => i.relativePath === state.selectedId) || null;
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

    $("item-list").querySelectorAll("[data-quick-share]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const mem = currentItems.find((m) => m.id === btn.dataset.quickShare);
        if (mem) openShareModal(mem);
      });
    });
  }

  async function loadSnapshot(applyServerViewState = false) {
    snapshot = await apiGet("/api/state");
    if (applyServerViewState && snapshot.viewState) {
      state.tab = snapshot.viewState.tab === "shared" ? "shared" : "memories";
      if (snapshot.viewState.scope) state.scope = snapshot.viewState.scope;
      if (snapshot.viewState.repo) state.repo = snapshot.viewState.repo;
      state.selectedId = snapshot.viewState.selectedId || "";
    }
    render();
  }

  // ---- Shared Repo Modal ----
  function openRepoModal() {
    setModalError("repo-modal-error", "");
    const cfg = snapshot?.shared?.config || {};
    $("input-repo-slug").value = cfg.repo || "";
    $("input-repo-create").checked = false;
    const summary = $("repo-connected-summary");
    const disconnectRow = $("repo-disconnect-row");
    if (snapshot?.shared?.connected) {
      summary.classList.remove("hidden");
      summary.innerHTML = `Connected to <strong>${escapeHtml(cfg.repo)}</strong>${
        cfg.lastSyncCommit ? ` · commit <code>${escapeHtml(cfg.lastSyncCommit.slice(0, 8))}</code>` : ""
      }${cfg.lastSyncAt ? ` · synced ${escapeHtml(formatShortDate(cfg.lastSyncAt))}` : ""}`;
      disconnectRow.classList.remove("hidden");
    } else {
      summary.classList.add("hidden");
      disconnectRow.classList.add("hidden");
    }
    openModal("modal-repo");
  }

  async function handleConnectRepo() {
    setModalError("repo-modal-error", "");
    const repo = $("input-repo-slug").value.trim();
    const createPrivate = $("input-repo-create").checked;
    if (!repo) {
      setModalError("repo-modal-error", "Enter an owner/repo or Git URL.");
      return;
    }
    const btn = $("btn-repo-connect");
    btn.disabled = true;
    btn.textContent = "Connecting…";
    try {
      await apiPost("/api/shared/connect", { repo, createPrivate });
      closeModal("modal-repo");
      await loadSnapshot();
      showToast(`Connected and synced ${repo}.`);
    } catch (err) {
      setModalError("repo-modal-error", err.message);
      showToast(err.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = "Connect & Sync";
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
  function syncShareFieldVisibility() {
    const type = $("share-artifact-type").value;
    $("share-applyto-field").classList.toggle("hidden", type !== "path-scoped-instruction");
    $("share-targetrepo-field").classList.toggle("hidden", type !== "repo-targeted-skill");
  }

  async function refreshShareDraft() {
    if (!activeShareMemory) return;
    syncShareFieldVisibility();
    try {
      const res = await apiPost("/api/shared/draft", {
        memoryId: activeShareMemory.id,
        artifactType: $("share-artifact-type").value,
        slug: $("share-slug").value.trim(),
        applyTo: $("share-applyto").value.trim(),
        targetRepo: $("share-targetrepo").value.trim(),
      });
      const draft = res.draft;
      const derivedSlug =
        draft.relativePath
          ?.replace(/^instructions\//, "")
          .replace(/\.instructions\.md$/, "")
          .replace(/^skills\//, "")
          .replace(/\/SKILL\.md$/, "") || "";
      if (!$("share-slug").value.trim()) $("share-slug").value = derivedSlug;
      if (draft.applyTo && !$("share-applyto").value.trim()) $("share-applyto").value = draft.applyTo;
      $("share-target-path").textContent = draft.relativePath || "";
      $("share-content").value = draft.content || "";
      $("share-commit-msg").value = `copilot-evo: share ${derivedSlug || "guidance"}`;
      activeShareExtraFiles = draft.extraFiles || [];
      activeShareBlocked = Boolean(draft.hasLeaks);

      const box = $("share-safety-box");
      if (draft.hasLeaks) {
        box.className = "safety-box safety-danger";
        box.innerHTML = `<strong>Publish blocked — potential leak detected:</strong> ${escapeHtml(
          (draft.leaks || []).map((l) => `${l.kind} (${l.sample})`).join(", ")
        )}. Edit the text below to remove sensitive data.`;
      } else if (draft.sanitized || (draft.warnings || []).length > 0) {
        box.className = "safety-box safety-warn";
        const notes = [];
        if (draft.sanitized) notes.push("Sensitive tokens were redacted from this copy.");
        if ((draft.warnings || []).length > 0) notes.push(...draft.warnings);
        box.textContent = notes.join(" ");
      } else {
        box.className = "safety-box safety-ok";
        box.textContent = "No sensitive tokens or leaks detected in this copy.";
      }

      const extras = $("share-extra-files");
      if (activeShareExtraFiles.length > 0) {
        extras.classList.remove("hidden");
        extras.innerHTML = activeShareExtraFiles
          .map(
            (f) => `
              <div>
                <div class="mono-path">+ ${escapeHtml(f.relativePath)}</div>
                <pre class="code-block">${escapeHtml(f.content)}</pre>
              </div>
            `
          )
          .join("");
      } else {
        extras.classList.add("hidden");
        extras.innerHTML = "";
      }

      const connected = Boolean(snapshot?.shared?.connected);
      $("btn-share-publish").disabled = !connected || activeShareBlocked;
      if (!connected) {
        box.className = "safety-box safety-warn";
        box.textContent = "Connect a private shared repository first before publishing.";
      }
    } catch (err) {
      showToast(err.message, true);
    }
  }

  async function openShareModal(memory) {
    setModalError("share-modal-error", "");
    activeShareMemory = memory;
    const defaultType =
      memory.scope === "repository" ? "repo-targeted-skill" : "path-scoped-instruction";
    $("share-artifact-type").value = defaultType;
    $("share-slug").value = "";
    $("share-applyto").value = "";
    $("share-targetrepo").value = memory.repository || snapshot?.currentRepo || "";
    openModal("modal-share");
    await refreshShareDraft();
  }

  async function handleSharePublish() {
    setModalError("share-modal-error", "");
    const relativePath = $("share-target-path").textContent.trim();
    const content = $("share-content").value;
    const commitMessage = $("share-commit-msg").value.trim();
    const btn = $("btn-share-publish");
    btn.disabled = true;
    btn.textContent = "Publishing…";
    try {
      await apiPost("/api/shared/publish", {
        relativePath,
        content,
        extraFiles: activeShareExtraFiles,
        commitMessage,
        confirm: true,
      });
      closeModal("modal-share");
      state.tab = "shared";
      state.selectedId = relativePath;
      await loadSnapshot();
      showToast(`Published ${relativePath} to shared repo.`);
    } catch (err) {
      setModalError("share-modal-error", err.message);
      showToast(err.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = "Confirm & Publish to Shared Repo";
    }
  }

  // ---- Local User Graduation Modal (Path 4a) ----
  function syncUserGradFields() {
    const type = $("ugrad-target-type").value;
    $("ugrad-slug-field").classList.toggle("hidden", type === "copilot-instructions");
    $("ugrad-applyto-field").classList.toggle("hidden", type !== "instructions-file");
  }

  async function refreshUserGradPlan() {
    if (!activeUserGradMemory) return;
    syncUserGradFields();
    setModalError("ugrad-modal-error", "");
    try {
      const plan = await apiPost("/api/graduate/user-plan", {
        memoryId: activeUserGradMemory.id,
        targetType: $("ugrad-target-type").value,
        slug: $("ugrad-slug").value.trim(),
        applyTo: $("ugrad-applyto").value.trim(),
      });
      $("ugrad-target-path").textContent = plan.targetRelativePath || "";
      $("ugrad-content").value = plan.proposedContent || "";

      const box = $("ugrad-warnings-box");
      if ((plan.conflicts || []).length > 0) {
        box.className = "safety-box safety-danger";
        box.textContent = plan.conflicts.join(" ");
        $("btn-ugrad-apply").disabled = true;
      } else if ((plan.potentialDuplicates || []).length > 0) {
        box.className = "safety-box safety-warn";
        box.textContent = `Similar local guidance found: ${plan.potentialDuplicates
          .map((d) => `${d.relativePath} (${Math.round((d.overlap || 0) * 100)}% overlap)`)
          .join("; ")}. Consider merging before writing.`;
        $("btn-ugrad-apply").disabled = false;
      } else {
        box.className = "safety-box safety-ok";
        box.textContent = `Ready to ${plan.writeMode || "write"} ~/.copilot/${plan.targetRelativePath}. ${plan.effectNote || ""}`;
        $("btn-ugrad-apply").disabled = false;
      }
    } catch (err) {
      setModalError("ugrad-modal-error", err.message);
      showToast(err.message, true);
    }
  }

  async function openUserGradModal(memory) {
    setModalError("ugrad-modal-error", "");
    activeUserGradMemory = memory;
    $("ugrad-target-type").value = "copilot-instructions";
    $("ugrad-slug").value = "";
    $("ugrad-applyto").value = "**/*";
    openModal("modal-user-grad");
    await refreshUserGradPlan();
  }

  async function handleUserGradApply() {
    if (!activeUserGradMemory) return;
    setModalError("ugrad-modal-error", "");
    const btn = $("btn-ugrad-apply");
    btn.disabled = true;
    btn.textContent = "Writing…";
    try {
      const res = await apiPost("/api/graduate/user-apply", {
        memoryId: activeUserGradMemory.id,
        targetType: $("ugrad-target-type").value,
        slug: $("ugrad-slug").value.trim(),
        applyTo: $("ugrad-applyto").value.trim(),
        content: $("ugrad-content").value,
        confirm: true,
      });
      closeModal("modal-user-grad");
      await loadSnapshot();
      showToast(`Graduated locally to ~/.copilot/${res.targetRelativePath}.`);
    } catch (err) {
      setModalError("ugrad-modal-error", err.message);
      showToast(err.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = "Confirm & Write to ~/.copilot/";
    }
  }

  // ---- Edit / Remove Shared Item Modals ----
  function openEditSharedModal(item) {
    setModalError("edit-modal-error", "");
    activeEditSharedItem = item;
    $("edit-shared-path").textContent = item.relativePath;
    $("edit-shared-content").value = item.content || "";
    $("edit-shared-commit").value = `copilot-evo: update ${item.slug || item.relativePath}`;
    openModal("modal-edit-shared");
  }

  async function handleEditSharedSave() {
    if (!activeEditSharedItem) return;
    setModalError("edit-modal-error", "");
    const btn = $("btn-edit-shared-save");
    btn.disabled = true;
    btn.textContent = "Pushing…";
    try {
      await apiPost("/api/shared/update", {
        relativePath: activeEditSharedItem.relativePath,
        content: $("edit-shared-content").value,
        commitMessage: $("edit-shared-commit").value.trim(),
        confirm: true,
      });
      closeModal("modal-edit-shared");
      await loadSnapshot();
      showToast(`Updated and pushed ${activeEditSharedItem.relativePath}.`);
    } catch (err) {
      setModalError("edit-modal-error", err.message);
      showToast(err.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = "Confirm, Commit & Push";
    }
  }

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
        relativePath: activeRemoveSharedItem.relativePath,
        commitMessage: $("remove-shared-commit").value.trim(),
        confirm: true,
      });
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

  // ---- Dedicated session launches (Mining & Repo PR Graduation) ----
  async function launchMine(mode, days = 7) {
    $("mine-menu").classList.add("hidden");
    $("btn-mine-menu").setAttribute("aria-expanded", "false");
    try {
      await apiPost("/api/mine/launch", {
        mode,
        days,
        repo: state.repo !== "all" ? state.repo : "",
      });
      showToast(
        mode === "schedule"
          ? "Sent mining automation setup to Copilot."
          : `Requested dedicated mining session (last ${days} days).`
      );
    } catch (err) {
      showToast(err.message, true);
    }
  }

  async function launchRepoGraduation(sourceType, item) {
    try {
      await apiPost("/api/graduate/repo-launch", {
        sourceType,
        id: sourceType === "shared" ? item.relativePath : item.id,
        repository: item.repository || item.targetRepo || snapshot?.currentRepo || "",
      });
      showToast("Requested dedicated repository graduation session in Copilot.");
    } catch (err) {
      showToast(err.message, true);
    }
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
    $("tab-shared").addEventListener("click", () => {
      state.tab = "shared";
      state.selectedId = "";
      render();
    });

    $("search-input").addEventListener("input", (e) => {
      state.search = e.target.value;
      render();
    });

    document.querySelectorAll("#memories-scope-switch .seg").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.scope = btn.dataset.scope;
        render();
      });
    });

    $("repo-filter").addEventListener("change", (e) => {
      state.repo = e.target.value;
      render();
    });

    $("memories-sort").addEventListener("change", (e) => {
      state.sort = e.target.value;
      render();
    });

    document.querySelectorAll("#shared-kind-switch .seg").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.sharedKind = btn.dataset.sharedKind;
        state.artifactType = "all";
        render();
      });
    });

    document.querySelectorAll("#shared-filters .chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        state.artifactType = chip.dataset.artifact;
        if (state.artifactType !== "all") state.sharedKind = "all";
        render();
      });
    });

    // Mine menu toggle.
    $("btn-mine-menu").addEventListener("click", (e) => {
      e.stopPropagation();
      const menu = $("mine-menu");
      const open = menu.classList.toggle("hidden") === false;
      $("btn-mine-menu").setAttribute("aria-expanded", String(open));
    });
    document.addEventListener("click", () => {
      $("mine-menu").classList.add("hidden");
      $("btn-mine-menu").setAttribute("aria-expanded", "false");
    });

    $("btn-mine-7d").addEventListener("click", () => launchMine("now", 7));
    $("btn-mine-30d").addEventListener("click", () => launchMine("now", 30));
    $("btn-mine-schedule").addEventListener("click", () => launchMine("schedule"));

    $("btn-shared-repo").addEventListener("click", openRepoModal);
    $("btn-sync-now").addEventListener("click", handleSyncNow);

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
    $("btn-repo-disconnect").addEventListener("click", handleDisconnectRepo);

    $("share-artifact-type").addEventListener("change", refreshShareDraft);
    $("btn-share-refresh").addEventListener("click", refreshShareDraft);
    $("btn-share-publish").addEventListener("click", handleSharePublish);

    $("ugrad-target-type").addEventListener("change", refreshUserGradPlan);
    $("btn-ugrad-refresh").addEventListener("click", refreshUserGradPlan);
    $("btn-ugrad-apply").addEventListener("click", handleUserGradApply);

    $("btn-edit-shared-save").addEventListener("click", handleEditSharedSave);
    $("btn-remove-shared-confirm").addEventListener("click", handleRemoveSharedConfirm);

    wireSplitter();
  }

  function connectEvents() {
    const es = new EventSource("/api/events");
    es.addEventListener("update", () => {
      loadSnapshot().catch(() => {});
    });
  }

  async function init() {
    wireEvents();
    try {
      const cfg = await apiGet("/api/config");
      canvasToken = cfg.canvasToken || "";
      await loadSnapshot(true);
      connectEvents();
    } catch (err) {
      $("telemetry-line").textContent = `Error loading dashboard: ${err.message}`;
    }
  }

  init();
})();
