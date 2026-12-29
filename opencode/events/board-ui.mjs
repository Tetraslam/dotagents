// Mobile-first & desktop read-only live blackboard viewer served by eventsd at /board.
// Zero external dependencies; live updates over SSE (/board/stream).

export function renderBoardHtml() {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>board · live swarm state</title>
<style>
:root {
  --bg: #f6f4ef;
  --surface: #fbfaf7;
  --surface-2: #efece4;
  --ink: #1a1917;
  --ink-2: #57544d;
  --ink-3: #8a857b;
  --line: #dfdbd0;
  --line-strong: #c9c3b5;
  --accent: #c24b1e;
  --accent-soft: rgba(194, 75, 30, 0.1);
  --ok: #236b42;
  --warn: #9a5b13;
  --code-bg: #f1eee7;
  --mono: ui-monospace, "Commit Mono", "SFMono-Regular", Menlo, Consolas, monospace;
  --sans: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #131311;
    --surface: #1a1a17;
    --surface-2: #22221e;
    --ink: #eceae3;
    --ink-2: #a9a59a;
    --ink-3: #757168;
    --line: #292924;
    --line-strong: #3b3b34;
    --accent: #e56a3c;
    --accent-soft: rgba(229, 106, 60, 0.14);
    --ok: #5bc285;
    --warn: #e0a54b;
    --code-bg: #151512;
  }
}
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: var(--bg); color: var(--ink); font-family: var(--sans); -webkit-font-smoothing: antialiased; }
body { min-height: 100dvh; display: flex; flex-direction: column; }

header {
  position: sticky; top: 0; z-index: 20;
  background: var(--bg);
  border-bottom: 1px solid var(--line);
  padding: max(12px, env(safe-area-inset-top)) 16px 12px;
}
.head-row {
  max-width: 1120px; margin: 0 auto;
  display: flex; align-items: baseline; justify-content: space-between; gap: 12px; flex-wrap: wrap;
}
.brand {
  font: 600 15px/1.2 var(--mono); letter-spacing: -0.02em; color: var(--ink);
  display: flex; align-items: baseline; gap: 10px;
}
.brand small { font-weight: 400; color: var(--ink-3); font-size: 12px; }
.meta-right {
  font: 500 12px/1.2 var(--mono); color: var(--ink-2);
  display: flex; align-items: center; gap: 12px;
}
.conn.live { color: var(--ok); }
.conn.reconnecting { color: var(--warn); }

.boards-bar {
  max-width: 1120px; margin: 10px auto 0;
  display: flex; gap: 8px; overflow-x: auto; padding-bottom: 2px;
  scrollbar-width: none;
}
.boards-bar::-webkit-scrollbar { display: none; }
.board-tab {
  flex: 0 0 auto;
  appearance: none; border: 1px solid var(--line); background: var(--surface); color: var(--ink-2);
  border-radius: 8px; padding: 7px 11px; cursor: pointer; text-align: left;
  font: 500 12.5px/1.25 var(--sans);
  display: flex; align-items: baseline; gap: 8px;
  transition: border-color 120ms ease, background 120ms ease, color 120ms ease;
}
.board-tab:hover { border-color: var(--line-strong); color: var(--ink); }
.board-tab.active {
  border-color: var(--accent); background: var(--accent-soft); color: var(--ink);
}
.board-tab .count { font: 500 11px/1 var(--mono); color: var(--ink-3); }
.board-tab.active .count { color: var(--accent); }
.board-tab .dormant { font: 500 10.5px/1 var(--mono); color: var(--ink-3); }

main {
  flex: 1; width: 100%; max-width: 1120px; margin: 0 auto;
  padding: 14px 16px max(28px, env(safe-area-inset-bottom));
}

.board-head {
  display: flex; flex-direction: column; gap: 4px;
  padding-bottom: 12px; border-bottom: 1px solid var(--line); margin-bottom: 12px;
}
.board-title { font: 600 17px/1.3 var(--sans); letter-spacing: -0.015em; margin: 0; }
.board-sub { font: 400 12px/1.4 var(--mono); color: var(--ink-3); word-break: break-all; }

.controls {
  display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 10px;
}
.search {
  flex: 1 1 240px; min-width: 0;
  background: var(--surface); color: var(--ink); border: 1px solid var(--line);
  border-radius: 8px; padding: 8px 11px; font: 400 13.5px/1.3 var(--mono); outline: none;
}
@media (max-width: 520px) {
  .search { flex: 1 0 100%; }
}
.search:focus { border-color: var(--accent); }
.btn {
  appearance: none; background: var(--surface); color: var(--ink-2);
  border: 1px solid var(--line); border-radius: 8px; padding: 7px 11px;
  font: 500 12px/1.2 var(--mono); cursor: pointer; white-space: nowrap;
}
.btn:hover { border-color: var(--line-strong); color: var(--ink); }
.btn.on { border-color: var(--accent); color: var(--accent); background: var(--accent-soft); }

.ns-bar {
  display: flex; gap: 6px; overflow-x: auto; padding-bottom: 4px; margin-bottom: 12px;
  scrollbar-width: none;
}
.ns-bar::-webkit-scrollbar { display: none; }
.ns-chip {
  flex: 0 0 auto; appearance: none;
  background: transparent; color: var(--ink-2); border: 1px solid var(--line);
  border-radius: 999px; padding: 4px 10px; font: 500 11.5px/1.2 var(--mono); cursor: pointer;
}
.ns-chip.active { background: var(--ink); color: var(--bg); border-color: var(--ink); }

.list { display: flex; flex-direction: column; gap: 8px; }
.card {
  background: var(--surface); border: 1px solid var(--line); border-radius: 10px;
  overflow: hidden;
}
.card.archived { opacity: 0.65; }
.card-head {
  width: 100%; appearance: none; border: 0; background: transparent; color: inherit;
  text-align: left; padding: 11px 13px; cursor: pointer;
  display: flex; flex-direction: column; gap: 5px;
}
.card-head:hover { background: var(--surface-2); }
.card-top {
  display: flex; align-items: baseline; justify-content: space-between; gap: 10px;
}
.key {
  font: 600 13.5px/1.3 var(--mono); color: var(--ink); word-break: break-word;
}
.age {
  flex: 0 0 auto; font: 400 11.5px/1.2 var(--mono); color: var(--ink-3);
}
.summary {
  font: 400 13px/1.4 var(--sans); color: var(--ink-2);
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
  word-break: break-word;
}
.byline {
  font: 400 11px/1.3 var(--mono); color: var(--ink-3);
  display: flex; flex-wrap: wrap; gap: 8px;
}
.card-body {
  border-top: 1px solid var(--line); background: var(--code-bg);
  padding: 12px 13px;
}
.body-tools {
  display: flex; justify-content: space-between; align-items: center; gap: 8px;
  margin-bottom: 8px; font: 400 11px/1.2 var(--mono); color: var(--ink-3);
}
.copy-btn {
  appearance: none; background: var(--surface); color: var(--ink-2);
  border: 1px solid var(--line); border-radius: 6px; padding: 4px 8px;
  font: 500 11px/1.1 var(--mono); cursor: pointer;
}
.copy-btn:hover { color: var(--ink); border-color: var(--line-strong); }
pre.val {
  margin: 0; font: 400 12px/1.55 var(--mono); color: var(--ink);
  white-space: pre-wrap; word-break: break-word; overflow-x: auto;
}
.empty {
  padding: 40px 16px; text-align: center; color: var(--ink-3);
  font: 400 13.5px/1.5 var(--mono); border: 1px dashed var(--line); border-radius: 10px;
}
</style>
</head>
<body>
<header>
  <div class="head-row">
    <div class="brand">board <small>read-only · live</small></div>
    <div class="meta-right">
      <span id="clock">--:--:--</span>
      <span class="conn reconnecting" id="conn">connecting</span>
    </div>
  </div>
  <div class="boards-bar" id="boards-bar"></div>
</header>
<main id="app">
  <div class="empty">loading boards...</div>
</main>
<script>
const BASE = location.pathname.replace(/\\/+$/, "");
let boards = [];
let activeRoot = new URLSearchParams(location.search).get("root") || "";
let query = "";
let nsFilter = "";
let sortMode = "recent"; // "recent" | "key"
let showArchived = false;
const expanded = new Set();

const boardsBar = document.getElementById("boards-bar");
const appEl = document.getElementById("app");
const connEl = document.getElementById("conn");
const clockEl = document.getElementById("clock");

function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}
function relTime(ms) {
  if (!ms) return "";
  const s = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (s < 5) return "now";
  if (s < 60) return s + "s ago";
  const m = Math.floor(s / 60);
  if (m < 60) return m + "m ago";
  const h = Math.floor(m / 60);
  if (h < 48) return h + "h ago";
  return Math.floor(h / 24) + "d ago";
}
function shortName(b) {
  if (b.directory) {
    const dir = b.directory.split("/").filter(Boolean).pop() || b.directory;
    return dir;
  }
  return (b.title || b.rootID).slice(0, 20);
}
function namespaceOf(key) {
  const i = key.indexOf("/");
  if (i > 0) return key.slice(0, i);
  const c = key.indexOf(":");
  if (c > 0) return key.slice(0, c);
  return "(top)";
}
function previewOf(val) {
  if (typeof val === "string") {
    const first = val.split("\\n").map((l) => l.trim()).find(Boolean) || "";
    return first.replace(/^#+\\s*/, "").slice(0, 180);
  }
  if (val && typeof val === "object") {
    const hints = [];
    for (const k of ["status", "verdict", "state", "ok", "summary", "owner", "phase", "score"]) {
      if (k in val && val[k] !== undefined && typeof val[k] !== "object") {
        hints.push(k + "=" + String(val[k]));
      }
    }
    if (hints.length) return hints.join(" · ").slice(0, 180);
    return JSON.stringify(val).slice(0, 180);
  }
  return String(val);
}
function formatValue(val) {
  if (typeof val === "string") return val;
  try { return JSON.stringify(val, null, 2); } catch { return String(val); }
}

function renderBoardsBar() {
  if (!boards.length) {
    boardsBar.innerHTML = "";
    return;
  }
  if (!activeRoot || !boards.some((b) => b.rootID === activeRoot)) {
    activeRoot = boards[0].rootID;
  }
  boardsBar.innerHTML = boards.map((b) => {
    const cls = "board-tab" + (b.rootID === activeRoot ? " active" : "");
    const dormant = b.dormant ? '<span class="dormant">dormant</span>' : "";
    return '<button class="' + cls + '" data-root="' + esc(b.rootID) + '">' +
      '<span>' + esc(shortName(b)) + '</span>' +
      '<span class="count">' + b.activeCount + '</span>' + dormant +
      '</button>';
  }).join("");
  boardsBar.querySelectorAll(".board-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeRoot = btn.dataset.root;
      nsFilter = "";
      render();
    });
  });
}

function render() {
  renderBoardsBar();
  const board = boards.find((b) => b.rootID === activeRoot);
  if (!board) {
    appEl.innerHTML = '<div class="empty">no active blackboards yet. once a session calls tools.board, keys stream here live.</div>';
    return;
  }

  const allItems = Array.isArray(board.items) ? board.items : [];
  const visibleBase = allItems.filter((it) => showArchived || !it.archived);
  const nsCounts = new Map();
  for (const it of visibleBase) {
    const ns = namespaceOf(it.key);
    nsCounts.set(ns, (nsCounts.get(ns) || 0) + 1);
  }
  const namespaces = Array.from(nsCounts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

  const q = query.trim().toLowerCase();
  let items = visibleBase.filter((it) => {
    if (nsFilter && namespaceOf(it.key) !== nsFilter) return false;
    if (!q) return true;
    const hay = (it.key + " " + (it.handle || "") + " " + previewOf(it.value)).toLowerCase();
    return hay.includes(q);
  });
  if (sortMode === "recent") {
    items = items.slice().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0) || a.key.localeCompare(b.key));
  } else {
    items = items.slice().sort((a, b) => a.key.localeCompare(b.key));
  }

  const headHtml =
    '<div class="board-head">' +
      '<h1 class="board-title">' + esc(board.title || board.rootID) + '</h1>' +
      '<div class="board-sub">' +
        esc(board.directory ? board.directory.replace(/^\\/home\\/[^/]+/, "~") + " · " : "") +
        esc(board.rootID) + " · " + board.activeCount + " active / " + board.totalCount + " total · updated " + relTime(board.lastActivityAt) +
      '</div>' +
    '</div>';

  const controlsHtml =
    '<div class="controls">' +
      '<input id="q" class="search" type="search" placeholder="filter keys, authors, values..." value="' + esc(query) + '">' +
      '<button id="sort-btn" class="btn">' + (sortMode === "recent" ? "sort: recent" : "sort: key") + '</button>' +
      '<button id="arch-btn" class="btn' + (showArchived ? " on" : "") + '">archived</button>' +
    '</div>';

  const nsHtml = namespaces.length > 1
    ? '<div class="ns-bar">' +
        '<button class="ns-chip' + (!nsFilter ? " active" : "") + '" data-ns="">all (' + visibleBase.length + ')</button>' +
        namespaces.map(([ns, cnt]) =>
          '<button class="ns-chip' + (nsFilter === ns ? " active" : "") + '" data-ns="' + esc(ns) + '">' + esc(ns) + ' (' + cnt + ')</button>'
        ).join("") +
      '</div>'
    : "";

  const listHtml = items.length
    ? '<div class="list">' + items.map((it) => {
        const uid = board.rootID + "::" + it.key;
        const isOpen = expanded.has(uid);
        const body = isOpen
          ? '<div class="card-body">' +
              '<div class="body-tools">' +
                '<span>rev ' + it.rev + ' · ' + esc(it.by || "") + (it.archived ? " · archived" + (it.archiveNote ? ": " + esc(it.archiveNote) : "") : "") + '</span>' +
                '<button class="copy-btn" data-copy="' + esc(uid) + '">copy</button>' +
              '</div>' +
              '<pre class="val">' + esc(formatValue(it.value)) + '</pre>' +
            '</div>'
          : "";
        return '<article class="card' + (it.archived ? " archived" : "") + '">' +
          '<button class="card-head" data-uid="' + esc(uid) + '">' +
            '<div class="card-top"><span class="key">' + esc(it.key) + '</span><span class="age">' + relTime(it.updatedAt) + '</span></div>' +
            '<div class="summary">' + esc(previewOf(it.value)) + '</div>' +
            '<div class="byline"><span>rev ' + it.rev + '</span><span>' + esc(it.handle || it.by || "") + '</span>' + (it.archived ? '<span>archived</span>' : '') + '</div>' +
          '</button>' + body +
        '</article>';
      }).join("") + '</div>'
    : '<div class="empty">no matching keys.</div>';

  const focusedSearch = document.activeElement && document.activeElement.id === "q";
  const selStart = focusedSearch ? document.activeElement.selectionStart : null;
  appEl.innerHTML = headHtml + controlsHtml + nsHtml + listHtml;

  const qEl = document.getElementById("q");
  if (focusedSearch && qEl) {
    qEl.focus();
    if (selStart !== null) qEl.setSelectionRange(selStart, selStart);
  }
  qEl?.addEventListener("input", (e) => { query = e.target.value; render(); });
  document.getElementById("sort-btn")?.addEventListener("click", () => {
    sortMode = sortMode === "recent" ? "key" : "recent";
    render();
  });
  document.getElementById("arch-btn")?.addEventListener("click", () => {
    showArchived = !showArchived;
    render();
  });
  appEl.querySelectorAll(".ns-chip").forEach((c) => {
    c.addEventListener("click", () => { nsFilter = c.dataset.ns; render(); });
  });
  appEl.querySelectorAll(".card-head").forEach((h) => {
    h.addEventListener("click", () => {
      const uid = h.dataset.uid;
      if (expanded.has(uid)) expanded.delete(uid); else expanded.add(uid);
      render();
    });
  });
  appEl.querySelectorAll(".copy-btn").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const uid = btn.dataset.copy;
      const key = uid.slice(board.rootID.length + 2);
      const it = allItems.find((x) => x.key === key);
      if (!it) return;
      try {
        await navigator.clipboard.writeText(formatValue(it.value));
        btn.textContent = "copied";
        setTimeout(() => { btn.textContent = "copy"; }, 1200);
      } catch {}
    });
  });
}

function upsertBoard(b) {
  const idx = boards.findIndex((x) => x.rootID === b.rootID);
  if (idx === -1) boards.push(b); else boards[idx] = b;
  boards.sort((a, b2) => (b2.lastActivityAt || 0) - (a.lastActivityAt || 0));
}

async function fetchInitial() {
  try {
    const r = await fetch(BASE + "/api", { cache: "no-store" });
    const d = await r.json();
    boards = Array.isArray(d.boards) ? d.boards : [];
    render();
  } catch {}
}

function connectStream() {
  connEl.textContent = "connecting";
  connEl.className = "conn reconnecting";
  const es = new EventSource(BASE + "/stream");
  es.onopen = () => {
    connEl.textContent = "live";
    connEl.className = "conn live";
  };
  es.onmessage = (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      if (msg.type === "snapshot" && Array.isArray(msg.boards)) {
        boards = msg.boards;
        render();
      } else if (msg.type === "update" && msg.board) {
        upsertBoard(msg.board);
        render();
      }
    } catch {}
  };
  es.onerror = () => {
    connEl.textContent = "reconnecting";
    connEl.className = "conn reconnecting";
  };
}

setInterval(() => {
  clockEl.textContent = new Date().toLocaleTimeString([], { hour12: false });
}, 1000);
clockEl.textContent = new Date().toLocaleTimeString([], { hour12: false });

fetchInitial();
connectStream();
</script>
</body>
</html>`
}
