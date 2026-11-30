/* Basically Strangers — Guild Leaderboards (open entry)
 * Static front end (GitHub Pages) + Supabase database.
 * Players add scores by name; only the admin manages categories (#/admin).
 */
(() => {
  "use strict";

  const cfg = window.BS_CONFIG;
  const sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);

  const $app = document.getElementById("app");
  const $toast = document.getElementById("toast");

  const state = { categories: [], showArchived: false, categoryId: null, entries: [], adding: false, isAdmin: false, session: null };

  // ------------------------------------------------------------------
  // Helpers
  // ------------------------------------------------------------------
  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const $ = (sel, root = $app) => root.querySelector(sel);
  const $$ = (sel, root = $app) => [...root.querySelectorAll(sel)];
  const catById = (id) => state.categories.find((c) => c.id === id);
  const normName = (s) => String(s || "").trim().replace(/\s+/g, " ");
  const nameKey = (s) => normName(s).toLowerCase();
  const fmtDate = (d) => (d ? new Date(d).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "");
  const fmtDateTime = (d) =>
    d ? new Date(d).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
  const loading = (msg = "Loading…") => `<div class="loading">${esc(msg)}</div>`;
  const route = () => (location.hash.replace(/^#\/?/, "").split(/[?/]/)[0] || "").toLowerCase();

  function toast(msg, bad = false) {
    $toast.textContent = msg;
    $toast.className = "toast show" + (bad ? " bad" : "");
    clearTimeout(toast.t);
    toast.t = setTimeout(() => ($toast.className = "toast"), 3500);
  }

  const UNIT_LABEL = { points: "Points", count: "Count", time: "Time", gold: "Gold" };
  const UNIT_HINT = {
    time: "m:ss or h:mm:ss — e.g. 12:34",
    gold: "Gold — e.g. 120 or 1,500.5",
    count: "Whole number",
    points: "Number",
  };

  function fmtValue(v, unit) {
    v = Number(v);
    if (unit === "time") {
      const h = Math.floor(v / 3600);
      const m = Math.floor((v % 3600) / 60);
      const s = Math.round((v % 60) * 100) / 100;
      const whole = Number.isInteger(s);
      const ss = (whole ? String(s) : s.toFixed(2)).padStart(whole ? 2 : 5, "0");
      return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
    }
    if (unit === "gold") return `${v.toLocaleString(undefined, { maximumFractionDigits: 2 })}g`;
    return v.toLocaleString(undefined, { maximumFractionDigits: 2 });
  }

  function parseValue(raw, unit) {
    const str = String(raw).trim();
    if (!str) return null;
    if (unit === "time") {
      const parts = str.split(":");
      if (parts.length > 3 || parts.some((p) => !/^\d+(\.\d+)?$/.test(p))) return null;
      return parts.reduce((acc, p) => acc * 60 + Number(p), 0);
    }
    const n = Number(str.replace(/,/g, "").replace(/\s*g$/i, ""));
    if (!Number.isFinite(n) || n < 0) return null;
    if (unit === "count" && !Number.isInteger(n)) return null;
    return n;
  }

  const isWorse = (cat, next, prev) => (cat.higher_is_better ? next < prev : next > prev);

  function ranked(entries, cat) {
    const sorted = [...entries].sort((a, b) =>
      cat.higher_is_better ? b.value - a.value || a.created_at.localeCompare(b.created_at)
                           : a.value - b.value || a.created_at.localeCompare(b.created_at));
    let rank = 0, last = null;
    return sorted.map((e, i) => {
      if (last === null || Number(e.value) !== last) { rank = i + 1; last = Number(e.value); }
      return { ...e, rank };
    });
  }

  // ------------------------------------------------------------------
  // Data
  // ------------------------------------------------------------------
  async function loadCategories() {
    const { data, error } = await sb.from("categories").select("*").order("sort_order").order("name");
    if (error) throw error;
    state.categories = data || [];
  }

  async function loadEntries(categoryId) {
    const { data, error } = await sb
      .from("entries")
      .select("id, player_name, name_key, value, created_at")
      .eq("category_id", categoryId)
      .is("superseded_at", null)
      .is("removed_at", null);
    if (error) throw error;
    return data || [];
  }

  // ------------------------------------------------------------------
  // Leaderboard view
  // ------------------------------------------------------------------
  async function viewBoard() {
    const visible = state.categories.filter((c) => c.is_archived === state.showArchived);
    const anyArchived = state.categories.some((c) => c.is_archived);
    if (!visible.some((c) => c.id === state.categoryId)) state.categoryId = visible[0]?.id ?? null;
    const cat = catById(state.categoryId);

    $app.innerHTML = `
      <div class="panel">
        ${anyArchived ? `
          <div class="tabs">
            <button data-arch="false" class="${!state.showArchived ? "active" : ""}">Current</button>
            <button data-arch="true" class="${state.showArchived ? "active" : ""}">Archived</button>
          </div>` : ""}
        ${visible.length
          ? `<div class="chips">${visible.map((c) => `<button data-cat="${c.id}" class="${c.id === state.categoryId ? "active" : ""}">${esc(c.name)}</button>`).join("")}</div>`
          : `<div class="empty">No leaderboards yet. Check back soon!</div>`}
        <div id="board"></div>
      </div>`;

    $$("[data-arch]").forEach((b) => (b.onclick = () => { state.showArchived = b.dataset.arch === "true"; state.adding = false; viewBoard(); }));
    $$("[data-cat]").forEach((b) => (b.onclick = () => { state.categoryId = b.dataset.cat; state.adding = false; viewBoard(); }));
    if (!cat) return;

    $("#board").innerHTML = loading();
    try {
      state.entries = await loadEntries(cat.id);
    } catch (err) {
      $("#board").innerHTML = `<p class="error">${esc(err.message)}</p>`;
      return;
    }
    if (state.categoryId !== cat.id) return; // user switched tabs meanwhile
    renderBoard(cat);
  }

  function renderBoard(cat) {
    const rows = ranked(state.entries, cat);
    $("#board").innerHTML = `
      <div class="board-head">
        <div>
          <h2 style="margin:0">${esc(cat.name)}</h2>
          <div class="muted small">${cat.description ? esc(cat.description) + " · " : ""}${cat.higher_is_better ? "Highest wins" : "Lowest wins"}${cat.is_archived ? " · Archived" : ""}</div>
        </div>
        ${cat.is_archived ? "" : `<button class="btn-primary" id="addBtn">${state.adding ? "Cancel" : "+ Add score"}</button>`}
      </div>
      ${state.adding ? addForm(cat) : ""}
      ${rows.length ? `
        <table class="board">
          <thead><tr><th>#</th><th>Name</th><th style="text-align:right">${UNIT_LABEL[cat.unit]}</th></tr></thead>
          <tbody>
            ${rows.map((r) => `
              <tr class="r${r.rank}">
                <td class="rank">${r.rank}</td>
                <td><button class="linkish" data-hist="${esc(r.name_key)}">${esc(r.player_name)}</button>
                  <div class="muted small">${fmtDate(r.created_at)}</div>
                  <div class="hist" id="hist-${r.id}"></div></td>
                <td class="val">${fmtValue(r.value, cat.unit)}</td>
              </tr>`).join("")}
          </tbody>
        </table>
        <p class="hint">Tap a name to see their score history.</p>`
        : `<div class="empty">No scores yet.${cat.is_archived ? "" : " Be the first!"}</div>`}`;

    $("#addBtn")?.addEventListener("click", () => { state.adding = !state.adding; renderBoard(cat); if (state.adding) $("#nm")?.focus(); });
    $$("[data-hist]").forEach((b) => (b.onclick = () => toggleHistory(cat, b)));
    if (state.adding) bindAddForm(cat);
  }

  function addForm(cat) {
    return `
      <form id="addForm" class="addform" autocomplete="off">
        <label for="nm">Name</label>
        <input id="nm" list="names" maxlength="32" required placeholder="Start typing — existing names will pop up">
        <datalist id="names">${state.entries.map((e) => `<option value="${esc(e.player_name)}">`).join("")}</datalist>
        <div class="hint" id="nmHint">New names get added to the board.</div>
        <label for="val">Score</label>
        <input id="val" inputmode="decimal" required placeholder="${cat.unit === "time" ? "m:ss" : ""}">
        <div class="hint">${UNIT_HINT[cat.unit]}</div>
        <div id="warn"></div>
        <div class="actions"><button class="btn-primary" type="submit" id="save">Save score</button></div>
      </form>`;
  }

  function bindAddForm(cat) {
    const existingFor = (name) => state.entries.find((e) => e.name_key === nameKey(name));
    const updateHint = () => {
      const ex = existingFor($("#nm").value);
      $("#nmHint").innerHTML = ex
        ? `<strong>${esc(ex.player_name)}</strong> is already on this board with <strong>${fmtValue(ex.value, cat.unit)}</strong>. Saving replaces it.`
        : normName($("#nm").value) ? "New name. It'll be added to the board." : "New names get added to the board.";
      $("#warn").innerHTML = "";
    };
    $("#nm").addEventListener("input", updateHint);
    $("#val").addEventListener("input", () => ($("#warn").innerHTML = ""));

    let confirmedWorse = false;
    $("#addForm").onsubmit = async (e) => {
      e.preventDefault();
      const name = normName($("#nm").value);
      if (!name) return toast("Enter a name.", true);
      const value = parseValue($("#val").value, cat.unit);
      if (value === null) return toast(`That score doesn't look right. ${UNIT_HINT[cat.unit]}.`, true);

      const ex = existingFor(name);
      if (ex && isWorse(cat, value, Number(ex.value)) && !confirmedWorse) {
        const word = cat.higher_is_better ? "lower" : (cat.unit === "time" ? "slower" : "higher");
        $("#warn").innerHTML = `
          <div class="warnbox">
            <strong>Double-check this score.</strong>
            ${esc(ex.player_name)}'s current score is <strong>${fmtValue(ex.value, cat.unit)}</strong>.
            ${fmtValue(value, cat.unit)} is ${word}, so saving would replace a better score.
            <div class="actions">
              <button type="button" class="btn-primary" id="yes">Yes, replace it</button>
              <button type="button" id="no">Cancel</button>
            </div>
          </div>`;
        $("#yes").onclick = () => { confirmedWorse = true; $("#addForm").requestSubmit(); };
        $("#no").onclick = () => { $("#warn").innerHTML = ""; $("#val").focus(); };
        return;
      }

      const btn = $("#save");
      btn.disabled = true;
      btn.textContent = "Saving…";
      const { data, error } = await sb.rpc("submit_score", { p_category: cat.id, p_name: name, p_value: value });
      if (error) {
        toast(error.message, true);
        btn.disabled = false;
        btn.textContent = "Save score";
        confirmedWorse = false;
        return;
      }
      const prev = data?.previous;
      toast(prev
        ? `${data.entry.player_name}: ${fmtValue(prev.value, cat.unit)} → ${fmtValue(value, cat.unit)}`
        : `${data.entry.player_name} added with ${fmtValue(value, cat.unit)}`);
      state.adding = false;
      state.entries = await loadEntries(cat.id).catch(() => state.entries);
      renderBoard(cat);
    };
  }

  async function toggleHistory(cat, btn) {
    const row = state.entries.find((e) => e.name_key === btn.dataset.hist);
    const box = document.getElementById(`hist-${row.id}`);
    if (box.innerHTML) { box.innerHTML = ""; return; }
    box.innerHTML = `<span class="muted small">Loading…</span>`;
    const { data, error } = await sb
      .from("entries")
      .select("value, created_at, removed_at")
      .eq("category_id", cat.id)
      .eq("name_key", btn.dataset.hist)
      .order("created_at", { ascending: false })
      .limit(20);
    if (error) { box.innerHTML = `<span class="error small">${esc(error.message)}</span>`; return; }
    box.innerHTML = `<ul class="histlist">${data
      .map((h) => `<li>${fmtValue(h.value, cat.unit)} <span class="muted">· ${fmtDate(h.created_at)}${h.removed_at ? " · removed" : ""}</span></li>`)
      .join("")}</ul>`;
  }

  // ------------------------------------------------------------------
  // Admin view (#/admin)
  // ------------------------------------------------------------------
  async function viewAdmin() {
    const { data: { session } } = await sb.auth.getSession();
    state.session = session;
    if (!session) return adminLogin();
    const { data: isAdmin } = await sb.rpc("is_admin");
    state.isAdmin = !!isAdmin;
    if (!state.isAdmin) {
      $app.innerHTML = `<div class="panel"><h2>Admin</h2><p>This account isn't an admin.</p>
        <button id="out">Sign out</button></div>`;
      $("#out").onclick = async () => { await sb.auth.signOut(); viewAdmin(); };
      return;
    }
    await loadCategories();
    adminPanel();
  }

  function adminLogin() {
    $app.innerHTML = `
      <form class="panel" id="login" style="max-width:420px;margin:2rem auto">
        <h2>Admin sign-in</h2>
        <label for="em">Email</label><input id="em" type="email" autocomplete="username" required>
        <label for="pw">Password</label><input id="pw" type="password" autocomplete="current-password" required>
        <div class="actions"><button class="btn-primary">Sign in</button><a class="btn" href="#/">Back to leaderboards</a></div>
      </form>`;
    $("#login").onsubmit = async (e) => {
      e.preventDefault();
      const { error } = await sb.auth.signInWithPassword({ email: $("#em").value.trim(), password: $("#pw").value });
      if (error) return toast(error.message, true);
      viewAdmin();
    };
  }

  async function adminPanel() {
    const unitOpts = Object.entries(UNIT_LABEL).map(([k, l]) => `<option value="${k}">${l}</option>`).join("");
    $app.innerHTML = `
      <div class="panel">
        <h2>New leaderboard</h2>
        <form id="catForm">
          <label>Name</label><input name="name" maxlength="60" required placeholder="e.g. Gold donated — Winter 2027">
          <div class="row">
            <div><label>Measured in</label><select name="unit">${unitOpts}</select></div>
            <div><label>Winner</label><select name="hib"><option value="true">Highest score wins</option><option value="false">Lowest score wins</option></select></div>
          </div>
          <div class="row">
            <div><label>Description <span class="muted small">(optional)</span></label><input name="description" maxlength="300"></div>
            <div><label>Sort order</label><input name="sort" type="number" value="0"></div>
          </div>
          <div class="actions"><button class="btn-primary">Create leaderboard</button></div>
        </form>
      </div>

      <div class="panel">
        <h2>Leaderboards</h2>
        <p class="muted small">Archiving makes a board read-only and moves it to the Archived tab. Leaderboards can't be deleted, so nothing is ever lost.</p>
        ${state.categories.map((c) => `
          <div class="item">
            <div class="grow"><strong>${esc(c.name)}</strong> ${c.is_archived ? `<span class="badge closed">Archived</span>` : ""}
              <div class="muted small">${UNIT_LABEL[c.unit]} · ${c.higher_is_better ? "highest" : "lowest"} wins · sort ${c.sort_order}${c.description ? " · " + esc(c.description) : ""}</div></div>
            <div class="actions" style="margin:0">
              <button class="btn-small" data-rename="${c.id}">Rename</button>
              <button class="btn-small" data-arch="${c.id}">${c.is_archived ? "Unarchive" : "Archive"}</button>
            </div>
          </div>`).join("") || `<p class="muted small">None yet.</p>`}
      </div>

      <div class="panel">
        <h2>Recent activity</h2>
        <p class="muted small">Every score ever entered is kept. Remove takes a bad entry off the board. Restore puts any past entry back as that name's score.</p>
        <div id="act">${loading()}</div>
      </div>

      <div class="panel">
        <h2>Backup</h2>
        <p class="muted small">Download every entry (including replaced and removed ones) as a spreadsheet file.</p>
        <div class="actions"><button id="csv">Download CSV backup</button><button id="out">Sign out</button><a class="btn" href="#/">View leaderboards</a></div>
      </div>`;

    const afterChange = async (msg) => { toast(msg); await loadCategories(); adminPanel(); };

    $("#catForm").onsubmit = async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      const { error } = await sb.from("categories").insert({
        name: f.get("name").trim(),
        unit: f.get("unit"),
        higher_is_better: f.get("hib") === "true",
        description: f.get("description").trim() || null,
        sort_order: Number(f.get("sort")) || 0,
      });
      if (error) return toast(error.message, true);
      afterChange("Leaderboard created.");
    };
    $$("[data-rename]").forEach((b) => (b.onclick = async () => {
      const c = catById(b.dataset.rename);
      const name = prompt("New name:", c.name);
      if (!name || name.trim() === c.name) return;
      const { error } = await sb.from("categories").update({ name: name.trim() }).eq("id", c.id);
      if (error) return toast(error.message, true);
      afterChange("Renamed.");
    }));
    $$("[data-arch]").forEach((b) => (b.onclick = async () => {
      const c = catById(b.dataset.arch);
      const { error } = await sb.from("categories").update({ is_archived: !c.is_archived }).eq("id", c.id);
      if (error) return toast(error.message, true);
      afterChange(c.is_archived ? "Unarchived." : "Archived.");
    }));
    $("#csv").onclick = exportCsv;
    $("#out").onclick = async () => { await sb.auth.signOut(); location.hash = "#/"; };

    const { data, error } = await sb
      .from("entries")
      .select("*, categories(name, unit)")
      .order("created_at", { ascending: false })
      .limit(100);
    if (!$("#act")) return;
    if (error) return ($("#act").innerHTML = `<p class="error">${esc(error.message)}</p>`);
    $("#act").innerHTML = data.length ? data.map((e) => {
      const status = e.removed_at ? `<span class="badge closed">Removed</span>` : e.superseded_at ? `<span class="badge">Replaced</span>` : `<span class="badge open">On board</span>`;
      const live = !e.removed_at && !e.superseded_at;
      return `
        <div class="item">
          <div class="grow"><strong>${esc(e.player_name)}</strong> · ${fmtValue(e.value, e.categories?.unit)} ${status}
            <div class="muted small">${esc(e.categories?.name)} · ${fmtDateTime(e.created_at)}${e.removed_reason ? " · " + esc(e.removed_reason) : ""}</div></div>
          ${live ? `<button class="btn-small btn-danger" data-remove="${e.id}">Remove</button>` : `<button class="btn-small" data-restore="${e.id}">Restore</button>`}
        </div>`;
    }).join("") : `<div class="empty">No scores yet.</div>`;

    $$("[data-remove]").forEach((b) => (b.onclick = async () => {
      const reason = prompt("Reason (optional):", "");
      if (reason === null) return;
      const { error } = await sb.rpc("admin_remove_entry", { p_entry: b.dataset.remove, p_reason: reason });
      if (error) return toast(error.message, true);
      afterChange("Removed from the board.");
    }));
    $$("[data-restore]").forEach((b) => (b.onclick = async () => {
      const { error } = await sb.rpc("admin_restore_entry", { p_entry: b.dataset.restore });
      if (error) return toast(error.message, true);
      afterChange("Restored.");
    }));
  }

  async function exportCsv() {
    const all = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb
        .from("entries")
        .select("created_at, player_name, value, superseded_at, removed_at, removed_reason, categories(name, unit)")
        .order("created_at")
        .range(from, from + 999);
      if (error) return toast(error.message, true);
      all.push(...data);
      if (data.length < 1000) break;
    }
    const cell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = [["leaderboard", "unit", "name", "value", "entered_at", "status", "replaced_at", "removed_at", "removed_reason"].join(",")];
    for (const e of all) {
      const status = e.removed_at ? "removed" : e.superseded_at ? "replaced" : "on board";
      lines.push([e.categories?.name, e.categories?.unit, e.player_name, e.value, e.created_at, status, e.superseded_at, e.removed_at, e.removed_reason].map(cell).join(","));
    }
    const blob = new Blob([lines.join("\n")], { type: "text/csv" });
    const a = Object.assign(document.createElement("a"), {
      href: URL.createObjectURL(blob),
      download: `basically-strangers-scores-${new Date().toISOString().slice(0, 10)}.csv`,
    });
    a.click();
    URL.revokeObjectURL(a.href);
  }

  // ------------------------------------------------------------------
  // Boot
  // ------------------------------------------------------------------
  async function render() {
    window.scrollTo(0, 0);
    if (route() === "admin") return viewAdmin();
    if (!state.categories.length) {
      $app.innerHTML = loading();
      try { await loadCategories(); } catch (err) { $app.innerHTML = `<p class="error">${esc(err.message)}</p>`; return; }
    }
    viewBoard();
  }

  window.addEventListener("hashchange", () => { state.categories = []; render(); });
  render();
})();
