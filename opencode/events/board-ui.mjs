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
  padding: max(12px, env(safe-area-inset-top)) 16px 11px;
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
.board-tab.active { border-color: var(--accent); background: var(--accent-soft); color: var(--ink); }
.board-tab .count { font: 500 11px/1 var(--mono); color: var(--ink-3); }
.board-tab.active .count { color: var(--accent); }
.board-tab .dormant { font: 500 10.5px/1 var(--mono); color: var(--ink-3); }

main {
  flex: 1; width: 100%; max-width: 1120px; margin: 0 auto;
  padding: 14px 16px max(28px, env(safe-area-inset-bottom));
}

.board-head {
  display: flex; flex-direction: column; gap: 6px;
  padding-bottom: 12px; border-bottom: 1px solid var(--line); margin-bottom: 12px;
}
.board-title { font: 600 17px/1.3 var(--sans); letter-spacing: -0.015em; margin: 0; }
.board-sub { font: 400 12px/1.4 var(--mono); color: var(--ink-3); word-break: break-all; }

.pulse {
  display: flex; flex-wrap: wrap; gap: 8px 16px; align-items: baseline;
  background: var(--surface); border: 1px solid var(--line); border-radius: 8px;
  padding: 8px 12px; margin-top: 2px;
  font: 400 12px/1.4 var(--mono); color: var(--ink-2);
}
.pulse strong { font-weight: 600; color: var(--ink); }
.pulse-link {
  appearance: none; border: 0; background: transparent; padding: 0; cursor: pointer;
  font: 500 12px/1.4 var(--mono); color: var(--accent); text-align: left; word-break: break-all;
}
.pulse-link:hover { text-decoration: underline; }

.controls {
  display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 12px;
}
.search {
  flex: 1 1 240px; min-width: 0;
  background: var(--surface); color: var(--ink); border: 1px solid var(--line);
  border-radius: 8px; padding: 8px 11px; font: 400 13.5px/1.3 var(--mono); outline: none;
}
.search:focus { border-color: var(--accent); }
@media (max-width: 520px) {
  .search { flex: 1 0 100%; }
}
.btn {
  appearance: none; background: var(--surface); color: var(--ink-2);
  border: 1px solid var(--line); border-radius: 8px; padding: 7px 10px;
  font: 500 12px/1.2 var(--mono); cursor: pointer; white-space: nowrap;
}
.btn:hover { border-color: var(--line-strong); color: var(--ink); }
.btn.on { border-color: var(--accent); color: var(--accent); background: var(--accent-soft); }

/* Folder tree view */
.folders { display: flex; flex-direction: column; gap: 8px; }
.folder {
  background: var(--surface); border: 1px solid var(--line); border-radius: 10px; overflow: hidden;
}
.folder-head {
  width: 100%; appearance: none; border: 0; background: transparent; color: inherit;
  text-align: left; padding: 11px 13px; cursor: pointer;
  display: flex; flex-direction: column; gap: 4px;
}
.folder-head:hover { background: var(--surface-2); }
.folder-top {
  display: flex; align-items: baseline; justify-content: space-between; gap: 10px;
}
.folder-name {
  font: 600 14px/1.3 var(--mono); color: var(--ink);
  display: flex; align-items: baseline; gap: 8px;
}
.folder-chev { color: var(--ink-3); font-size: 12px; width: 12px; display: inline-block; }
.folder-count { font: 500 11.5px/1 var(--mono); color: var(--accent); }
.folder-meta { font: 400 11.5px/1.3 var(--mono); color: var(--ink-3); }
.folder-preview {
  font: 400 12.5px/1.4 var(--sans); color: var(--ink-2);
  padding-left: 20px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.folder-body {
  border-top: 1px solid var(--line); padding: 8px;
  background: var(--bg); display: flex; flex-direction: column; gap: 7px;
}

/* Cards */
.list { display: flex; flex-direction: column; gap: 8px; }
.card {
  background: var(--surface); border: 1px solid var(--line); border-radius: 9px; overflow: hidden;
}
.card.archived { opacity: 0.62; }
.card-head {
  width: 100%; appearance: none; border: 0; background: transparent; color: inherit;
  text-align: left; padding: 10px 12px; cursor: pointer;
  display: flex; flex-direction: column; gap: 4px;
}
.card-head:hover { background: var(--surface-2); }
.card-top { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; }
.key { font: 600 13px/1.3 var(--mono); color: var(--ink); word-break: break-word; }
.age { flex: 0 0 auto; font: 400 11.5px/1.2 var(--mono); color: var(--ink-3); }
.summary {
  font: 400 12.5px/1.4 var(--sans); color: var(--ink-2);
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
  word-break: break-word;
}
.byline {
  font: 400 11px/1.3 var(--mono); color: var(--ink-3);
  display: flex; flex-wrap: wrap; gap: 8px;
}
.card-body {
  border-top: 1px solid var(--line); background: var(--code-bg); padding: 11px 12px;
}
.body-tools {
  display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;
  margin-bottom: 10px; font: 400 11px/1.3 var(--mono); color: var(--ink-3);
}
.tool-btns { display: flex; gap: 6px; }
.mini-btn {
  appearance: none; background: var(--surface); color: var(--ink-2);
  border: 1px solid var(--line); border-radius: 6px; padding: 3px 8px;
  font: 500 11px/1.2 var(--mono); cursor: pointer;
}
.mini-btn:hover { color: var(--ink); border-color: var(--line-strong); }
.mini-btn.on { border-color: var(--accent); color: var(--accent); }

/* Pretty value renderers */
pre.val {
  margin: 0; font: 400 12px/1.55 var(--mono); color: var(--ink);
  white-space: pre-wrap; word-break: break-word; overflow-x: auto;
}
.kv { display: flex; flex-direction: column; gap: 7px; }
.kv-row {
  display: grid; grid-template-columns: minmax(90px, 140px) minmax(0, 1fr); gap: 6px 12px;
  padding-bottom: 7px; border-bottom: 1px solid var(--line); align-items: baseline;
}
.kv-row:last-child { border-bottom: 0; padding-bottom: 0; }
@media (max-width: 520px) {
  .kv-row { grid-template-columns: minmax(0, 1fr); gap: 2px; }
}
.kv-k { font: 600 11.5px/1.4 var(--mono); color: var(--ink-2); word-break: break-word; }
.kv-v { font: 400 12.5px/1.45 var(--sans); color: var(--ink); word-break: break-word; min-width: 0; }
.kv-v code, .md code {
  font: 400 11.5px/1.4 var(--mono); background: var(--surface-2);
  padding: 1px 4px; border-radius: 4px;
}
.tbl-wrap { overflow-x: auto; max-width: 100%; border: 1px solid var(--line); border-radius: 6px; background: var(--surface); }
table.tbl { border-collapse: collapse; width: 100%; font: 400 11.5px/1.4 var(--mono); }
table.tbl th, table.tbl td {
  text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--line);
  vertical-align: top; word-break: break-word; max-width: 280px;
}
table.tbl th { font-weight: 600; color: var(--ink-2); background: var(--surface-2); position: sticky; top: 0; }
table.tbl tr:last-child td { border-bottom: 0; }

.md { font: 400 13.5px/1.55 var(--sans); color: var(--ink); }
.md h1, .md h2, .md h3 { margin: 12px 0 6px; line-height: 1.3; letter-spacing: -0.01em; }
.md h1:first-child, .md h2:first-child, .md h3:first-child { margin-top: 0; }
.md h1 { font-size: 16px; }
.md h2 { font-size: 14.5px; }
.md h3 { font-size: 13.5px; color: var(--ink-2); }
.md p { margin: 0 0 8px; }
.md ul { margin: 0 0 8px; padding-left: 18px; }
.md li { margin: 2px 0; }
.md pre {
  margin: 6px 0 10px; padding: 9px 10px; border-radius: 6px;
  background: var(--surface); border: 1px solid var(--line);
  font: 400 11.5px/1.5 var(--mono); overflow-x: auto; white-space: pre-wrap; word-break: break-word;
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
let viewMode = "tree";     // "tree" | "stream"
let sortMode = "recent";   // "recent" | "key"
let showArchived = false;
const openFolders = new Set();
const expanded = new Set();
const rawCards = new Set();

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
  if (b.directory) return b.directory.split("/").filter(Boolean).pop() || b.directory;
  return (b.title || b.rootID).slice(0, 20);
}
function shortHandle(h) {
  if (!h) return "";
  const sub = h.match(/subagent "([^"]+)"/);
  if (sub) return sub[1];
  return h.split("/").pop() || h;
}
function namespaceOf(key) {
  const i = key.indexOf("/");
  if (i > 0) return key.slice(0, i);
  const c = key.indexOf(":");
  if (c > 0) return key.slice(0, c);
  return "(top)";
}
function previewOf(val) {
  if (val === null || val === undefined) return "null";
  if (typeof val === "string") {
    const first = val.split("\\n").map((l) => l.trim()).find(Boolean) || "";
    return first.replace(/^#+\\s*/, "").slice(0, 150);
  }
  if (Array.isArray(val)) {
    const n = val.length;
    if (n === 0) return "empty list (0 items)";
    const sample = val[0] && typeof val[0] === "object"
      ? (val[0].name || val[0].title || val[0].id || Object.keys(val[0]).slice(0, 3).join(", "))
      : String(val[0]).slice(0, 60);
    return n + " item" + (n === 1 ? "" : "s") + (sample ? " · " + sample : "");
  }
  if (typeof val === "object") {
    const hints = [];
    for (const k of ["status", "verdict", "state", "ok", "count", "score", "owner", "phase", "summary"]) {
      if (k in val && val[k] !== undefined && (typeof val[k] !== "object" || val[k] === null)) {
        hints.push(k + ": " + String(val[k]));
      }
    }
    if (Array.isArray(val.rows)) hints.push(val.rows.length + " rows");
    if (Array.isArray(val.items)) hints.push(val.items.length + " items");
    if (Array.isArray(val.files)) hints.push(val.files.length + " files");
    if (hints.length) return hints.join(" · ").slice(0, 160);
    const keys = Object.keys(val);
    return keys.length + " field" + (keys.length === 1 ? "" : "s") + ": " + keys.slice(0, 5).join(", ");
  }
  return String(val);
}
function formatRaw(val) {
  if (typeof val === "string") return val;
  try { return JSON.stringify(val, null, 2); } catch { return String(val); }
}

function inlineMd(s) {
  return esc(s)
    .replace(/\`([^\`]+)\`/g, "<code>$1</code>")
    .replace(/\\*\\*([^*]+)\\*\\*/g, "<strong>$1</strong>");
}
function renderMarkdown(text) {
  const lines = String(text).split("\\n");
  let out = [];
  let inCode = false;
  let codeBuf = [];
  let inList = false;
  const closeList = () => { if (inList) { out.push("</ul>"); inList = false; } };
  for (const raw of lines) {
    if (raw.trim().startsWith("\`\`\`")) {
      closeList();
      if (inCode) {
        out.push("<pre>" + esc(codeBuf.join("\\n")) + "</pre>");
        codeBuf = []; inCode = false;
      } else {
        inCode = true;
      }
      continue;
    }
    if (inCode) { codeBuf.push(raw); continue; }
    const line = raw.trim();
    if (!line) { closeList(); continue; }
    if (line.startsWith("### ")) { closeList(); out.push("<h3>" + inlineMd(line.slice(4)) + "</h3>"); continue; }
    if (line.startsWith("## ")) { closeList(); out.push("<h2>" + inlineMd(line.slice(3)) + "</h2>"); continue; }
    if (line.startsWith("# ")) { closeList(); out.push("<h1>" + inlineMd(line.slice(2)) + "</h1>"); continue; }
    if (/^[-*]\\s+/.test(line)) {
      if (!inList) { out.push("<ul>"); inList = true; }
      out.push("<li>" + inlineMd(line.replace(/^[-*]\\s+/, "")) + "</li>");
      continue;
    }
    closeList();
    out.push("<p>" + inlineMd(line) + "</p>");
  }
  if (inCode) out.push("<pre>" + esc(codeBuf.join("\\n")) + "</pre>");
  closeList();
  return '<div class="md">' + out.join("") + "</div>";
}

function renderTable(arr) {
  if (!arr.length) return '<span class="kv-v">[]</span>';
  const maxRows = 40;
  const shown = arr.slice(0, maxRows);
  const more = arr.length > maxRows ? '<div class="folder-meta" style="padding:6px 8px">… +' + (arr.length - maxRows) + ' more rows (switch to raw to view all)</div>' : "";
  if (Array.isArray(shown[0])) {
    const cols = Math.max(...shown.map((r) => (Array.isArray(r) ? r.length : 1)));
    const rowsHtml = shown.map((r) => {
      const cells = Array.isArray(r) ? r : [r];
      return "<tr>" + Array.from({ length: cols }, (_, i) => "<td>" + esc(cells[i] === undefined ? "" : typeof cells[i] === "object" ? JSON.stringify(cells[i]) : String(cells[i])) + "</td>").join("") + "</tr>";
    }).join("");
    return '<div class="tbl-wrap"><table class="tbl"><tbody>' + rowsHtml + "</tbody></table>" + more + "</div>";
  }
  if (shown[0] && typeof shown[0] === "object") {
    const keys = [];
    for (const r of shown.slice(0, 10)) {
      if (r && typeof r === "object") for (const k of Object.keys(r)) if (!keys.includes(k) && keys.length < 8) keys.push(k);
    }
    const th = "<tr>" + keys.map((k) => "<th>" + esc(k) + "</th>").join("") + "</tr>";
    const tb = shown.map((r) => "<tr>" + keys.map((k) => {
      const v = r?.[k];
      return "<td>" + esc(v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v)) + "</td>";
    }).join("") + "</tr>").join("");
    return '<div class="tbl-wrap"><table class="tbl"><thead>' + th + "</thead><tbody>" + tb + "</tbody></table>" + more + "</div>";
  }
  return '<pre class="val">' + esc(shown.map((x) => "• " + String(x)).join("\\n")) + (more ? "\\n…" : "") + "</pre>";
}

function renderPrettyValue(val) {
  if (typeof val === "string") {
    if (/(^|\\n)(#{1,3} |- |\\* |\`\`\`)/m.test(val)) return renderMarkdown(val);
    return '<pre class="val">' + esc(val) + "</pre>";
  }
  if (Array.isArray(val)) return renderTable(val);
  if (val && typeof val === "object") {
    const entries = Object.entries(val);
    if (!entries.length) return '<pre class="val">{}</pre>';
    return '<div class="kv">' + entries.map(([k, v]) => {
      let body;
      if (v === null || v === undefined || typeof v !== "object") {
        const s = String(v);
        body = s.includes("\\n") ? '<pre class="val">' + esc(s) + "</pre>" : esc(s);
      } else if (Array.isArray(v)) {
        body = renderTable(v);
      } else {
        body = '<pre class="val">' + esc(JSON.stringify(v, null, 2)) + "</pre>";
      }
      return '<div class="kv-row"><div class="kv-k">' + esc(k) + '</div><div class="kv-v">' + body + "</div></div>";
    }).join("") + "</div>";
  }
  return '<pre class="val">' + esc(String(val)) + "</pre>";
}

function renderCard(board, it) {
  const uid = board.rootID + "::" + it.key;
  const isOpen = expanded.has(uid);
  const isRaw = rawCards.has(uid);
  const body = isOpen
    ? '<div class="card-body">' +
        '<div class="body-tools">' +
          '<span>rev ' + it.rev + ' · ' + esc(shortHandle(it.handle || it.by)) + (it.archived ? " · archived" + (it.archiveNote ? ": " + esc(it.archiveNote) : "") : "") + '</span>' +
          '<div class="tool-btns">' +
            '<button class="mini-btn' + (isRaw ? " on" : "") + '" data-raw="' + esc(uid) + '">' + (isRaw ? "raw" : "pretty") + '</button>' +
            '<button class="mini-btn" data-copy="' + esc(uid) + '">copy</button>' +
          '</div>' +
        '</div>' +
        (isRaw ? '<pre class="val">' + esc(formatRaw(it.value)) + '</pre>' : renderPrettyValue(it.value)) +
      '</div>'
    : "";
  return '<article class="card' + (it.archived ? " archived" : "") + '" id="card-' + esc(uid.replace(/[^a-zA-Z0-9_-]/g, "_")) + '">' +
    '<button class="card-head" data-uid="' + esc(uid) + '">' +
      '<div class="card-top"><span class="key">' + esc(it.key) + '</span><span class="age">' + relTime(it.updatedAt) + '</span></div>' +
      '<div class="summary">' + esc(previewOf(it.value)) + '</div>' +
      '<div class="byline"><span>rev ' + it.rev + '</span><span>' + esc(shortHandle(it.handle || it.by)) + '</span>' + (it.archived ? '<span>archived</span>' : '') + '</div>' +
    '</button>' + body +
  '</article>';
}

function renderBoardsBar() {
  if (!boards.length) { boardsBar.innerHTML = ""; return; }
  if (!activeRoot || !boards.some((b) => b.rootID === activeRoot)) activeRoot = boards[0].rootID;
  boardsBar.innerHTML = boards.map((b) => {
    const cls = "board-tab" + (b.rootID === activeRoot ? " active" : "");
    const dormant = b.dormant ? '<span class="dormant">dormant</span>' : "";
    return '<button class="' + cls + '" data-root="' + esc(b.rootID) + '">' +
      '<span>' + esc(shortName(b)) + '</span>' +
      '<span class="count">' + b.activeCount + '</span>' + dormant +
      '</button>';
  }).join("");
  boardsBar.querySelectorAll(".board-tab").forEach((btn) => {
    btn.addEventListener("click", () => { activeRoot = btn.dataset.root; render(); });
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
  const now = Date.now();
  const recent5m = allItems.filter((it) => it.updatedAt && now - it.updatedAt <= 5 * 60 * 1000);
  const activeAgents5m = new Set(recent5m.map((it) => it.by).filter(Boolean)).size;
  const latestItem = allItems.reduce((best, it) => (!best || (it.updatedAt || 0) > (best.updatedAt || 0) ? it : best), null);
  const rateText = recent5m.length === 0 ? "idle (0 in 5m)" : (recent5m.length / 5).toFixed(1).replace(/\\.0$/, "") + " writes/min";

  const q = query.trim().toLowerCase();
  let items = visibleBase.filter((it) => {
    if (!q) return true;
    const hay = (it.key + " " + (it.handle || "") + " " + previewOf(it.value)).toLowerCase();
    return hay.includes(q);
  });
  const sortItems = (arr) => sortMode === "recent"
    ? arr.slice().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0) || a.key.localeCompare(b.key))
    : arr.slice().sort((a, b) => a.key.localeCompare(b.key));

  const headHtml =
    '<div class="board-head">' +
      '<h1 class="board-title">' + esc(board.title || board.rootID) + '</h1>' +
      '<div class="board-sub">' +
        esc(board.directory ? board.directory.replace(/^\\/home\\/[^/]+/, "~") + " · " : "") +
        board.activeCount + " active / " + board.totalCount + " total" +
      '</div>' +
      '<div class="pulse">' +
        '<span><strong>' + esc(rateText) + '</strong></span>' +
        '<span><strong>' + activeAgents5m + '</strong> active agent' + (activeAgents5m === 1 ? '' : 's') + ' (5m)</span>' +
        (latestItem ? '<span>latest: <button class="pulse-link" data-jump="' + esc(board.rootID + "::" + latestItem.key) + '">' + esc(latestItem.key) + ' (' + relTime(latestItem.updatedAt) + ')</button></span>' : '') +
      '</div>' +
    '</div>';

  const controlsHtml =
    '<div class="controls">' +
      '<input id="q" class="search" type="search" placeholder="filter keys, authors, values..." value="' + esc(query) + '">' +
      '<button id="view-btn" class="btn on">' + (viewMode === "tree" ? "view: tree" : "view: stream") + '</button>' +
      '<button id="sort-btn" class="btn">' + (sortMode === "recent" ? "sort: recent" : "sort: key") + '</button>' +
      '<button id="arch-btn" class="btn' + (showArchived ? " on" : "") + '">archived</button>' +
    '</div>';

  let contentHtml = "";
  if (!items.length) {
    contentHtml = '<div class="empty">no matching keys.</div>';
  } else if (viewMode === "stream") {
    contentHtml = '<div class="list">' + sortItems(items).map((it) => renderCard(board, it)).join("") + "</div>";
  } else {
    const groups = new Map();
    for (const it of items) {
      const ns = namespaceOf(it.key);
      if (!groups.has(ns)) groups.set(ns, []);
      groups.get(ns).push(it);
    }
    const sortedGroups = Array.from(groups.entries()).map(([ns, arr]) => {
      const ordered = sortItems(arr);
      const newest = arr.reduce((m, x) => Math.max(m, x.updatedAt || 0), 0);
      const latestInGroup = arr.reduce((b, x) => (!b || (x.updatedAt || 0) > (b.updatedAt || 0) ? x : b), null);
      return { ns, items: ordered, newest, latestInGroup };
    }).sort((a, b) => sortMode === "recent" ? (b.newest - a.newest || a.ns.localeCompare(b.ns)) : a.ns.localeCompare(b.ns));

    contentHtml = '<div class="folders">' + sortedGroups.map((g) => {
      const fid = board.rootID + "::ns::" + g.ns;
      const isOpen = Boolean(q) || openFolders.has(fid);
      const preview = g.latestInGroup ? (g.latestInGroup.key + " — " + previewOf(g.latestInGroup.value)) : "";
      const body = isOpen
        ? '<div class="folder-body">' + g.items.map((it) => renderCard(board, it)).join("") + '</div>'
        : "";
      return '<section class="folder">' +
        '<button class="folder-head" data-folder="' + esc(fid) + '">' +
          '<div class="folder-top">' +
            '<span class="folder-name"><span class="folder-chev">' + (isOpen ? "▾" : "▸") + '</span>' + esc(g.ns === "(top)" ? "(top-level)" : g.ns + "/") + ' <span class="folder-count">' + g.items.length + '</span></span>' +
            '<span class="folder-meta">' + relTime(g.newest) + '</span>' +
          '</div>' +
          (!isOpen ? '<div class="folder-preview">' + esc(preview) + '</div>' : '') +
        '</button>' + body +
      '</section>';
    }).join("") + '</div>';
  }

  const focusedSearch = document.activeElement && document.activeElement.id === "q";
  const selStart = focusedSearch ? document.activeElement.selectionStart : null;
  appEl.innerHTML = headHtml + controlsHtml + contentHtml;

  const qEl = document.getElementById("q");
  if (focusedSearch && qEl) {
    qEl.focus();
    if (selStart !== null) qEl.setSelectionRange(selStart, selStart);
  }
  qEl?.addEventListener("input", (e) => { query = e.target.value; render(); });
  document.getElementById("view-btn")?.addEventListener("click", () => {
    viewMode = viewMode === "tree" ? "stream" : "tree";
    render();
  });
  document.getElementById("sort-btn")?.addEventListener("click", () => {
    sortMode = sortMode === "recent" ? "key" : "recent";
    render();
  });
  document.getElementById("arch-btn")?.addEventListener("click", () => {
    showArchived = !showArchived;
    render();
  });
  appEl.querySelectorAll(".pulse-link").forEach((btn) => {
    btn.addEventListener("click", () => {
      const uid = btn.dataset.jump;
      const key = uid.slice(board.rootID.length + 2);
      openFolders.add(board.rootID + "::ns::" + namespaceOf(key));
      expanded.add(uid);
      render();
      const target = document.getElementById("card-" + uid.replace(/[^a-zA-Z0-9_-]/g, "_"));
      target?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  });
  appEl.querySelectorAll(".folder-head").forEach((h) => {
    h.addEventListener("click", () => {
      const fid = h.dataset.folder;
      if (openFolders.has(fid)) openFolders.delete(fid); else openFolders.add(fid);
      render();
    });
  });
  appEl.querySelectorAll(".card-head").forEach((h) => {
    h.addEventListener("click", () => {
      const uid = h.dataset.uid;
      if (expanded.has(uid)) expanded.delete(uid); else expanded.add(uid);
      render();
    });
  });
  appEl.querySelectorAll("[data-raw]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const uid = btn.dataset.raw;
      if (rawCards.has(uid)) rawCards.delete(uid); else rawCards.add(uid);
      render();
    });
  });
  appEl.querySelectorAll("[data-copy]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const uid = btn.dataset.copy;
      const key = uid.slice(board.rootID.length + 2);
      const it = allItems.find((x) => x.key === key);
      if (!it) return;
      try {
        await navigator.clipboard.writeText(formatRaw(it.value));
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
