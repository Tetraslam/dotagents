#!/usr/bin/env node
// eventsd — tiny local MCP Events (2026-07-28 / SEP-3415) event bus for OpenCode V2.
//
// Producers push events via HTTP (`POST /emit`) or the `emit` CLI.
// OpenCode connects at `http://127.0.0.1:4731/mcp` and subscribes via native
// event-triggered automations (`trigger: { type: "event", server: "events", event: "signal", args: { topic: "..." } }`).
//
// Zero runtime dependencies. Node 24+.

import { execFile, spawn } from "node:child_process"
import { createHash, randomUUID } from "node:crypto"
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import { homedir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { renderBoardHtml } from "./board-ui.mjs"

const execFileAsync = promisify(execFile)

const SUBSCRIPTION_ID = "io.modelcontextprotocol/subscriptionId"
const SKILLS_EXTENSION_ID = "io.modelcontextprotocol/skills"
const SKILL_URI = "skill://events/SKILL.md"
const DEFAULT_SKILL_PATH = join(dirname(fileURLToPath(import.meta.url)), "SKILL.md")
const HEARTBEAT_MS = 25_000
const MAX_BODY_BYTES = 256 * 1024
const MAX_RING = 2_000

const EVENT_TYPES = [
  {
    name: "signal",
    description:
      'Local event emitted via POST /emit, the `emit` CLI, or the `events.emit` tool. Filter with `topic` (exact or `*` glob, e.g. "printer.*", "post.urgent") and/or `source`.',
    delivery: ["push"],
    inputSchema: {
      type: "object",
      properties: {
        topic: {
          type: "string",
          description: 'Exact topic or wildcard pattern (e.g. "printer.*", "post.urgent"). Omit to receive all topics.',
        },
        source: {
          type: "string",
          description: "Optional exact producer/source name filter.",
        },
      },
      additionalProperties: false,
    },
    payloadSchema: {
      type: "object",
      properties: {
        topic: { type: "string" },
        source: { type: "string" },
        data: { type: "object" },
      },
      required: ["topic", "data"],
    },
  },
]

const TOOLS = [
  {
    name: "emit",
    description: "Emit a local event onto the bus, immediately waking any matching OpenCode event automation.",
    inputSchema: {
      type: "object",
      properties: {
        topic: { type: "string", description: 'Dot-separated event topic, e.g. "printer.done" or "post.urgent".' },
        data: { type: "object", description: "Arbitrary JSON payload for subscribers." },
        source: { type: "string", description: "Optional producer label (e.g. repo or daemon name)." },
      },
      required: ["topic"],
      additionalProperties: false,
    },
  },
  {
    name: "recent",
    description: "List recent events on the local bus, optionally filtered by topic glob or source.",
    inputSchema: {
      type: "object",
      properties: {
        topic: { type: "string", description: 'Optional exact topic or wildcard (e.g. "printer.*").' },
        source: { type: "string", description: "Optional producer filter." },
        limit: { type: "integer", minimum: 1, maximum: 200, description: "Max events to return (default 20)." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "watch_k8s",
    description:
      "Watch a Kubernetes Job inside eventsd (zero LLM tokens) using streaming `kubectl get job -w` with automatic reconnect. Emits an event on `topic` (default `k8s.job.<name>`) when the job reaches Complete, Failed, NotFound, or deadline. Pair with an event-triggered OpenCode automation (`trigger: { type: 'event', server: 'events', event: 'signal', args: { topic } }`) so your session wakes automatically.",
    inputSchema: {
      type: "object",
      properties: {
        job: { type: "string", description: "Kubernetes Job name." },
        namespace: { type: "string", description: 'Kubernetes namespace (default "jobs").' },
        context: { type: "string", description: "Optional kubectl --context (e.g. \"mistral\")." },
        topic: { type: "string", description: 'Event topic to emit on completion (default "k8s.job.<job>").' },
        deadlineSec: { type: "integer", minimum: 30, maximum: 86400, description: "Max seconds to watch before emitting timeout (default 14400 = 4h)." },
      },
      required: ["job"],
      additionalProperties: false,
    },
  },
  {
    name: "watch_command",
    description:
      "Run a lightweight local check command on a cadence inside eventsd (zero LLM tokens) until a terminal condition hits, then emit an event on `topic`. Ideal for Modal apps, long builds, training runs, or HTTP endpoints without spawning sleep-and-poll agent loops.",
    inputSchema: {
      type: "object",
      properties: {
        topic: { type: "string", description: 'Event topic to emit when done/failed/timed out (e.g. "modal.done").' },
        command: { type: "string", description: "Shell command run via `bash -lc` each tick." },
        intervalSec: { type: "integer", minimum: 5, maximum: 1800, description: "Seconds between checks (default 30)." },
        doneRegex: { type: "string", description: "Regex matched against combined stdout+stderr that marks success. If omitted alongside failRegex, exit code 0 marks success." },
        failRegex: { type: "string", description: "Regex matched against combined stdout+stderr that marks failure." },
        deadlineSec: { type: "integer", minimum: 15, maximum: 86400, description: "Max seconds to watch (default 7200 = 2h)." },
        cwd: { type: "string", description: "Optional working directory for the command." },
      },
      required: ["topic", "command"],
      additionalProperties: false,
    },
  },
  {
    name: "watches",
    description: "List active background watches running inside eventsd.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "unwatch",
    description: "Cancel an active background watch by ID.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", description: "Watch ID returned by watch_k8s, watch_command, or watches." } },
      required: ["id"],
      additionalProperties: false,
    },
  },
]

export function matchTopic(pattern, topic) {
  if (!pattern || pattern === "*" || pattern === "**") return true
  if (!pattern.includes("*")) return pattern === topic
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")
  return new RegExp(`^${escaped}$`).test(topic)
}

export function parseCursor(cursor) {
  if (typeof cursor !== "string") return null
  const m = cursor.match(/^c(\d+)$/)
  return m ? Number(m[1]) : null
}

export function parseSkillFrontmatter(text) {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)
  if (!match) return null
  const out = {}
  for (const line of match[1].split(/\r?\n/)) {
    const m = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/)
    if (!m) continue
    let val = m[2].trim()
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1)
    }
    out[m[1]] = val
  }
  if (!out.name || !out.description) return null
  return out
}

function loadSkillFile(skillPath) {
  if (!skillPath || !existsSync(skillPath)) return null
  const bytes = readFileSync(skillPath)
  const text = bytes.toString("utf8")
  const frontmatter = parseSkillFrontmatter(text)
  if (!frontmatter) return null
  const digest = `sha256:${createHash("sha256").update(bytes).digest("hex")}`
  return {
    text,
    entry: {
      uri: SKILL_URI,
      frontmatter,
      resources: [{ uri: SKILL_URI, digest, size: bytes.byteLength }],
    },
  }
}

function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolveBody, reject) => {
    const chunks = []
    let total = 0
    req.on("data", (chunk) => {
      total += chunk.length
      if (total > maxBytes) {
        req.destroy()
        reject(new Error("Request body too large"))
        return
      }
      chunks.push(chunk)
    })
    req.on("end", () => {
      if (!chunks.length) return resolveBody({})
      try {
        resolveBody(JSON.parse(Buffer.concat(chunks).toString("utf8")))
      } catch {
        reject(new Error("Invalid JSON body"))
      }
    })
    req.on("error", reject)
  })
}

function renderConsole(token) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>eventsd · trigger</title>
<style>
:root {
  --bg: #141413; --panel: #1d1d1b; --border: #2e2e2a; --text: #ecebe6;
  --muted: #8b8a82; --accent: #e05a2b; --ok: #46b872;
  --mono: ui-monospace, "Commit Mono", "FiraCode Nerd Font", Menlo, monospace;
}
* { box-sizing: border-box; }
html, body {
  margin: 0; height: 100%; background: var(--bg); color: var(--text);
  font: 14px/1.4 Inter, system-ui, sans-serif; display: grid; place-items: center;
}
.chassis {
  width: min(380px, calc(100vw - 32px)); background: var(--panel);
  border: 1px solid var(--border); border-radius: 16px; padding: 24px;
  box-shadow: 0 24px 60px rgba(0,0,0,0.5), inset 0 1px 0 rgba(255,255,255,0.05);
  display: flex; flex-direction: column; gap: 14px;
}
.head {
  display: flex; align-items: center; justify-content: space-between;
  font: 11px/1 var(--mono); letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted);
}
.led-wrap { display: inline-flex; align-items: center; gap: 7px; }
.led { width: 8px; height: 8px; border-radius: 50%; background: #444; transition: background 140ms ease; }
.led.live { background: var(--ok); box-shadow: 0 0 10px rgba(70,184,114,0.65); }
.led.err { background: #e04242; box-shadow: 0 0 10px rgba(224,66,66,0.65); }
input {
  width: 100%; background: #121211; border: 1px solid var(--border); border-radius: 8px;
  padding: 9px 12px; color: var(--text); font: 13px/1.4 var(--mono); outline: none;
}
input:focus { border-color: var(--accent); }
input::placeholder { color: #5b5a54; }
.pad-well { background: #0e0e0d; border: 1px solid #262623; border-radius: 14px; padding: 10px; }
button.trigger {
  width: 100%; height: 88px; border: none; border-radius: 10px;
  background: linear-gradient(180deg, #eb6636 0%, #d44d1f 100%); color: #fff;
  font: 600 15px/1 var(--mono); letter-spacing: 0.04em; text-transform: uppercase; cursor: pointer;
  box-shadow: 0 6px 0 #8c2e0e, 0 10px 24px rgba(224,90,43,0.28), inset 0 1px 0 rgba(255,255,255,0.25);
  transition: transform 70ms ease, box-shadow 70ms ease, filter 120ms ease;
}
button.trigger:hover { filter: brightness(1.06); }
button.trigger:active, button.trigger.pressed {
  transform: translateY(5px);
  box-shadow: 0 1px 0 #8c2e0e, 0 3px 10px rgba(224,90,43,0.2), inset 0 1px 0 rgba(255,255,255,0.18);
}
.log {
  min-height: 44px; background: #121211; border: 1px solid var(--border); border-radius: 8px;
  padding: 10px 12px; font: 11px/1.5 var(--mono); color: var(--muted); white-space: pre-wrap; word-break: break-word;
}
.log.ok { color: #b9e4c9; }
.log.err { color: #f0a1a1; }
</style>
</head>
<body>
<div class="chassis">
  <div class="head">
    <span>eventsd · loopback</span>
    <span class="led-wrap"><span class="led" id="led"></span><span id="status">checking</span></span>
  </div>
  <input id="topic" type="text" value="demo.button" aria-label="Topic">
  <input id="note" type="text" placeholder="optional message to send..." autocomplete="off">
  <div class="pad-well"><button class="trigger" id="btn">Emit Signal</button></div>
  <div class="log" id="log">ready · click or press Enter</div>
</div>
<script>
const TOKEN = ${JSON.stringify(token)};
const led = document.getElementById("led");
const statusEl = document.getElementById("status");
const btn = document.getElementById("btn");
const topicEl = document.getElementById("topic");
const noteEl = document.getElementById("note");
const log = document.getElementById("log");
let clicks = 0;

async function checkHealth() {
  try {
    const r = await fetch("/health");
    const d = await r.json();
    if (d.ok) {
      led.className = "led live";
      statusEl.textContent = d.streams + " stream" + (d.streams === 1 ? "" : "s");
    }
  } catch (e) {
    led.className = "led err";
    statusEl.textContent = "offline";
  }
}

async function fire() {
  btn.disabled = true; btn.classList.add("pressed");
  const t0 = performance.now();
  clicks += 1;
  try {
    const r = await fetch("/emit", {
      method: "POST",
      headers: { "content-type": "application/json", "x-events-token": TOKEN },
      body: JSON.stringify({
        topic: topicEl.value.trim() || "demo.button",
        data: { clicks, note: noteEl.value.trim() || undefined },
      }),
    });
    const d = await r.json();
    const ms = Math.round(performance.now() - t0);
    if (!r.ok) throw new Error(d.error || ("HTTP " + r.status));
    log.className = "log ok";
    log.textContent = "sent " + d.event.id + " (#" + d.event.seq + ") · " + ms + "ms · delivered to " + d.delivered + " stream" + (d.delivered === 1 ? "" : "s");
    noteEl.value = "";
    led.className = "led live";
    statusEl.textContent = "sent #" + clicks;
  } catch (e) {
    log.className = "log err";
    log.textContent = "failed: " + e.message;
  } finally {
    setTimeout(() => { btn.classList.remove("pressed"); btn.disabled = false; }, 120);
  }
}

btn.addEventListener("click", fire);
noteEl.addEventListener("keydown", (e) => { if (e.key === "Enter") fire(); });
checkHealth();
</script>
</body>
</html>`
}

function sendJson(res, status, body, extraHeaders = {}) {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
    ...extraHeaders,
  })
  res.end(payload)
}

function sseLine(msg) {
  return `data: ${JSON.stringify({ jsonrpc: "2.0", ...msg })}\n\n`
}

export function createEventBus(options = {}) {
  const statePath =
    options.statePath ??
    join(process.env.XDG_STATE_HOME || join(homedir(), ".local/state"), "eventsd", "events.jsonl")
  const watchesPath = statePath ? join(dirname(statePath), "watches.json") : null
  const boardsPath = statePath ? join(dirname(statePath), "boards.json") : null
  const skillPath = options.skillPath !== undefined ? options.skillPath : DEFAULT_SKILL_PATH
  const heartbeatMs = options.heartbeatMs ?? HEARTBEAT_MS
  const startedAt = Date.now()

  let seq = 0
  const ring = []
  const streams = new Set()
  const tokens = new Map() // token -> { topic, source, expiresAt }
  const activeWatches = new Map() // id -> { id, kind, topic, startedAt, deadlineAt, meta, spec, cancel }
  const boards = new Map() // rootID -> BoardSnapshot
  const boardStreams = new Set()

  if (boardsPath && existsSync(boardsPath)) {
    try {
      const saved = JSON.parse(readFileSync(boardsPath, "utf8"))
      if (Array.isArray(saved)) {
        for (const b of saved) {
          if (b && typeof b.rootID === "string") boards.set(b.rootID, b)
        }
      }
    } catch {}
  }

  function persistBoards() {
    if (!boardsPath) return
    try {
      mkdirSync(dirname(boardsPath), { recursive: true })
      writeFileSync(boardsPath, JSON.stringify(listBoards(), null, 2) + "\n", "utf8")
    } catch {}
  }

  function listBoards() {
    return Array.from(boards.values()).sort((a, b) => (b.lastActivityAt || 0) - (a.lastActivityAt || 0))
  }

  function broadcastBoard(payload) {
    const line = `data: ${JSON.stringify(payload)}\n\n`
    for (const s of boardStreams) s.write(line)
  }

  function upsertBoardSnapshot(snap) {
    if (!snap || typeof snap.rootID !== "string" || !snap.rootID.trim()) return null
    boards.set(snap.rootID, snap)
    persistBoards()
    broadcastBoard({ type: "update", rootID: snap.rootID, board: snap })
    return snap
  }

  function persistWatches() {
    if (!watchesPath) return
    try {
      mkdirSync(dirname(watchesPath), { recursive: true })
      const list = Array.from(activeWatches.values()).map(({ id, kind, topic, startedAt: s, deadlineAt: d, spec }) => ({
        id,
        kind,
        topic,
        startedAt: s,
        deadlineAt: d,
        spec,
      }))
      writeFileSync(watchesPath, JSON.stringify(list, null, 2) + "\n", "utf8")
    } catch {}
  }

  function classifyK8sJob(obj) {
    if (!obj || typeof obj !== "object") return null
    const st = obj.status || {}
    const conds = Array.isArray(st.conditions) ? st.conditions : []
    for (const c of conds) {
      if (c?.status === "True" && (c.type === "Complete" || c.type === "SuccessCriteriaMet")) {
        return { outcome: "succeeded", reason: c.reason || c.type, message: c.message || "", status: st }
      }
      if (c?.status === "True" && (c.type === "Failed" || c.type === "FailureTarget")) {
        return { outcome: "failed", reason: c.reason || c.type, message: c.message || "", status: st }
      }
    }
    return null
  }

  function startK8sWatch({ job, namespace = "jobs", context, topic, deadlineSec = 14400 }, restored = null) {
    if (typeof job !== "string" || !job.trim()) throw new Error("`job` must be a non-empty string")
    const jobName = job.trim()
    const ns = typeof namespace === "string" && namespace.trim() ? namespace.trim() : "jobs"
    const ctxName = typeof context === "string" && context.trim() ? context.trim() : null
    const evTopic = typeof topic === "string" && topic.trim() ? topic.trim() : `k8s.job.${jobName}`
    const now = Date.now()
    const startedAt = restored?.startedAt ?? now
    const ttlMs = restored ? Math.max(1_000, restored.deadlineAt - now) : Math.max(30, Math.min(86400, Number(deadlineSec) || 14400)) * 1000
    const deadlineAt = restored?.deadlineAt ?? startedAt + ttlMs
    const id = restored?.id ?? `wk8s_${randomUUID().slice(0, 10)}`

    let stopped = false
    let child = null
    let retryTimer = null

    const finish = (outcome, extra = {}) => {
      if (stopped) return
      stopped = true
      clearTimeout(deadlineTimer)
      if (retryTimer) clearTimeout(retryTimer)
      if (child && !child.killed) {
        try { child.kill("SIGTERM") } catch {}
      }
      activeWatches.delete(id)
      persistWatches()
      emit({
        topic: evTopic,
        source: "eventsd.watch_k8s",
        data: {
          watchId: id,
          job: jobName,
          namespace: ns,
          ...(ctxName ? { context: ctxName } : {}),
          outcome,
          elapsedSec: Math.round((Date.now() - startedAt) / 1000),
          ...extra,
        },
      })
    }

    const cancel = (keepPersisted = false) => {
      if (stopped) return false
      stopped = true
      clearTimeout(deadlineTimer)
      if (retryTimer) clearTimeout(retryTimer)
      if (child && !child.killed) {
        try { child.kill("SIGTERM") } catch {}
      }
      activeWatches.delete(id)
      if (!keepPersisted) persistWatches()
      return true
    }

    const deadlineTimer = setTimeout(() => finish("timeout", { message: `Deadline of ${Math.round(ttlMs / 1000)}s reached` }), ttlMs)
    deadlineTimer.unref?.()

    const baseArgs = [...(ctxName ? ["--context", ctxName] : []), "-n", ns, "get", "job", jobName]

    let consecutiveErrors = 0
    const connect = () => {
      if (stopped) return
      // First check current state via one-shot JSON (catches already-finished jobs immediately)
      execFile("kubectl", [...baseArgs, "--request-timeout=15s", "-o", "json"], { maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
        if (stopped) return
        if (err) {
          const msg = (stderr || err.message || "").trim()
          if (/NotFound|not found/i.test(msg)) {
            return finish("not_found", { message: msg.slice(0, 300) })
          }
          consecutiveErrors += 1
          if (consecutiveErrors >= 8) {
            return finish("error", { message: msg.slice(0, 300) })
          }
          const backoff = Math.min(30_000, 2_000 * consecutiveErrors)
          retryTimer = setTimeout(connect, backoff)
          retryTimer.unref?.()
          return
        }
        consecutiveErrors = 0
        try {
          const obj = JSON.parse(stdout)
          const terminal = classifyK8sJob(obj)
          if (terminal) return finish(terminal.outcome, terminal)
          const rv = obj?.metadata?.resourceVersion
          const watchArgs = [...baseArgs, "-w", "--output-watch-events", "-o", "json", ...(rv ? [`--resource-version=${rv}`] : [])]
          child = spawn("kubectl", watchArgs, { stdio: ["ignore", "pipe", "pipe"] })
          let buf = ""
          let errBuf = ""
          const parseStream = () => {
            // kubectl -o json emits pretty-printed JSON objects separated by newlines; track brace depth
            let depth = 0
            let inStr = false
            let esc = false
            let start = -1
            let lastEnd = 0
            for (let i = 0; i < buf.length; i++) {
              const ch = buf[i]
              if (inStr) {
                if (esc) esc = false
                else if (ch === "\\") esc = true
                else if (ch === '"') inStr = false
                continue
              }
              if (ch === '"') { inStr = true; continue }
              if (ch === "{") {
                if (depth === 0) start = i
                depth += 1
              } else if (ch === "}") {
                depth -= 1
                if (depth === 0 && start !== -1) {
                  const chunk = buf.slice(start, i + 1)
                  lastEnd = i + 1
                  start = -1
                  try {
                    const ev = JSON.parse(chunk)
                    if (ev?.type === "DELETED") {
                      finish("deleted", { message: "Job was deleted" })
                      return
                    }
                    const target = ev?.object ?? ev
                    const term = classifyK8sJob(target)
                    if (term) {
                      finish(term.outcome, term)
                      return
                    }
                  } catch {}
                }
              }
            }
            if (lastEnd > 0) buf = buf.slice(lastEnd)
          }
          child.stdout.on("data", (chunk) => {
            buf += chunk.toString("utf8")
            parseStream()
          })
          child.stderr.on("data", (chunk) => {
            errBuf = (errBuf + chunk.toString("utf8")).slice(-1000)
          })
          child.on("close", () => {
            child = null
            if (stopped) return
            // Watch streams naturally time out on apiserver every ~5-10m; reconnect cleanly
            retryTimer = setTimeout(connect, 2_000)
            retryTimer.unref?.()
          })
          child.on("error", () => {
            child = null
            if (stopped) return
            retryTimer = setTimeout(connect, 5_000)
            retryTimer.unref?.()
          })
        } catch (parseErr) {
          retryTimer = setTimeout(connect, 5_000)
          retryTimer.unref?.()
        }
      })
    }

    const entry = {
      id,
      kind: "k8s",
      topic: evTopic,
      startedAt,
      deadlineAt,
      meta: { job: jobName, namespace: ns, ...(ctxName ? { context: ctxName } : {}) },
      spec: { job: jobName, namespace: ns, ...(ctxName ? { context: ctxName } : {}), topic: evTopic, deadlineSec },
      cancel,
    }
    activeWatches.set(id, entry)
    if (!restored) persistWatches()
    connect()
    return { id, kind: "k8s", topic: evTopic, startedAt, deadlineAt, meta: entry.meta }
  }

  function startCommandWatch({ topic, command, intervalSec = 30, doneRegex, failRegex, deadlineSec = 7200, cwd }, restored = null) {
    if (typeof topic !== "string" || !topic.trim()) throw new Error("`topic` must be a non-empty string")
    if (typeof command !== "string" || !command.trim()) throw new Error("`command` must be a non-empty string")
    const evTopic = topic.trim()
    const cmd = command.trim()
    const intervalMs = Math.max(5, Math.min(1800, Number(intervalSec) || 30)) * 1000
    const now = Date.now()
    const startedAt = restored?.startedAt ?? now
    const ttlMs = restored ? Math.max(1_000, restored.deadlineAt - now) : Math.max(15, Math.min(86400, Number(deadlineSec) || 7200)) * 1000
    const deadlineAt = restored?.deadlineAt ?? startedAt + ttlMs
    const doneRe = doneRegex ? new RegExp(doneRegex) : null
    const failRe = failRegex ? new RegExp(failRegex) : null
    const id = restored?.id ?? `wcmd_${randomUUID().slice(0, 10)}`

    let stopped = false
    let tickTimer = null
    let ticks = 0
    let lastOutput = ""

    const finish = (outcome, extra = {}) => {
      if (stopped) return
      stopped = true
      clearTimeout(deadlineTimer)
      if (tickTimer) clearTimeout(tickTimer)
      activeWatches.delete(id)
      persistWatches()
      emit({
        topic: evTopic,
        source: "eventsd.watch_command",
        data: {
          watchId: id,
          outcome,
          ticks,
          elapsedSec: Math.round((Date.now() - startedAt) / 1000),
          output: lastOutput.slice(-1500),
          ...extra,
        },
      })
    }

    const cancel = (keepPersisted = false) => {
      if (stopped) return false
      stopped = true
      clearTimeout(deadlineTimer)
      if (tickTimer) clearTimeout(tickTimer)
      activeWatches.delete(id)
      if (!keepPersisted) persistWatches()
      return true
    }

    const deadlineTimer = setTimeout(() => finish("timeout", { message: `Deadline of ${Math.round(ttlMs / 1000)}s reached` }), ttlMs)
    deadlineTimer.unref?.()

    const tick = async () => {
      if (stopped) return
      ticks += 1
      try {
        const { stdout, stderr } = await execFileAsync("bash", ["-lc", cmd], {
          cwd: cwd || undefined,
          timeout: Math.min(60_000, Math.max(10_000, intervalMs - 1_000)),
          maxBuffer: 2 * 1024 * 1024,
        })
        lastOutput = `${stdout}${stderr ? `\n${stderr}` : ""}`.trim()
        if (failRe && failRe.test(lastOutput)) return finish("failed", { exitCode: 0 })
        if (doneRe) {
          if (doneRe.test(lastOutput)) return finish("succeeded", { exitCode: 0 })
        } else if (!failRe) {
          return finish("succeeded", { exitCode: 0 })
        }
      } catch (err) {
        lastOutput = `${err.stdout || ""}${err.stderr ? `\n${err.stderr}` : "" || err.message || ""}`.trim()
        if (failRe && failRe.test(lastOutput)) return finish("failed", { exitCode: err.code ?? 1 })
        if (doneRe && doneRe.test(lastOutput)) return finish("succeeded", { exitCode: err.code ?? 1 })
      }
      if (!stopped) {
        tickTimer = setTimeout(tick, intervalMs)
        tickTimer.unref?.()
      }
    }

    const entry = {
      id,
      kind: "command",
      topic: evTopic,
      startedAt,
      deadlineAt,
      meta: { command: cmd.slice(0, 120), intervalSec: Math.round(intervalMs / 1000) },
      spec: { topic: evTopic, command: cmd, intervalSec, doneRegex, failRegex, deadlineSec, cwd },
      cancel,
    }
    activeWatches.set(id, entry)
    if (!restored) persistWatches()
    void tick()
    return { id, kind: "command", topic: evTopic, startedAt, deadlineAt, meta: entry.meta }
  }

  function listWatches() {
    return Array.from(activeWatches.values()).map(({ cancel: _c, spec: _s, ...rest }) => rest)
  }

  function cancelWatch(id) {
    const entry = activeWatches.get(id)
    if (!entry) return false
    return entry.cancel(false)
  }

  // Restore any non-expired persisted watches on startup
  if (watchesPath && existsSync(watchesPath)) {
    try {
      const saved = JSON.parse(readFileSync(watchesPath, "utf8"))
      if (Array.isArray(saved)) {
        const now = Date.now()
        for (const w of saved) {
          if (!w || !w.spec || typeof w.deadlineAt !== "number" || w.deadlineAt <= now) continue
          if (w.kind === "k8s") startK8sWatch(w.spec, w)
          else if (w.kind === "command") startCommandWatch(w.spec, w)
        }
        persistWatches()
      }
    } catch {}
  }

  function mintToken({ topic = "*", source = null, ttlMs = 3_600_000 } = {}) {
    const now = Date.now()
    for (const [k, v] of tokens) if (v.expiresAt <= now) tokens.delete(k)
    const tok = `evt_${randomUUID().replace(/-/g, "")}`
    const capTtl = Math.max(1_000, Math.min(24 * 3_600_000, Number(ttlMs) || 3_600_000))
    const entry = {
      topic: typeof topic === "string" && topic.trim() ? topic.trim() : "*",
      source: typeof source === "string" && source.trim() ? source.trim() : null,
      expiresAt: now + capTtl,
    }
    tokens.set(tok, entry)
    return { token: tok, ...entry }
  }

  function checkToken(tok, topic) {
    if (!tok) return null
    const entry = tokens.get(tok)
    if (!entry) return null
    if (entry.expiresAt <= Date.now()) {
      tokens.delete(tok)
      return null
    }
    if (!matchTopic(entry.topic, topic)) return null
    return entry
  }

  if (statePath && existsSync(statePath)) {
    const lines = readFileSync(statePath, "utf8").split("\n").filter(Boolean)
    const kept = lines.slice(-MAX_RING)
    for (const line of kept) {
      try {
        const ev = JSON.parse(line)
        if (typeof ev.seq === "number" && ev.topic) {
          ring.push(ev)
          if (ev.seq > seq) seq = ev.seq
        }
      } catch {}
    }
    if (lines.length > MAX_RING * 2) {
      writeFileSync(statePath, kept.join("\n") + "\n", "utf8")
    }
  }

  function persist(record) {
    if (!statePath) return
    mkdirSync(dirname(statePath), { recursive: true })
    appendFileSync(statePath, JSON.stringify(record) + "\n", "utf8")
  }

  function matchesFilter(record, filter) {
    if (filter.topic && !matchTopic(filter.topic, record.topic)) return false
    if (filter.source && record.source !== filter.source) return false
    return true
  }

  function toMcpEvent(record) {
    return {
      eventId: record.id,
      name: "signal",
      timestamp: record.timestamp,
      data: {
        topic: record.topic,
        source: record.source,
        data: record.data,
      },
      cursor: `c${record.seq}`,
    }
  }

  function emit({ topic, data = {}, source = "local", id }) {
    if (typeof topic !== "string" || !topic.trim()) {
      throw new Error("`topic` must be a non-empty string")
    }
    if (data !== null && (typeof data !== "object" || Array.isArray(data))) {
      throw new Error("`data` must be a JSON object")
    }
    seq += 1
    const record = {
      seq,
      id: typeof id === "string" && id.trim() ? id.trim() : `ev_${randomUUID().slice(0, 12)}`,
      topic: topic.trim(),
      source: typeof source === "string" && source.trim() ? source.trim() : "local",
      timestamp: new Date().toISOString(),
      data: data ?? {},
    }
    ring.push(record)
    if (ring.length > MAX_RING) ring.shift()
    persist(record)

    const mcpEv = toMcpEvent(record)
    let delivered = 0
    for (const s of streams) {
      if (matchesFilter(record, s.filter)) {
        s.send("notifications/events/event", mcpEv)
        delivered += 1
      }
    }
    return { record, delivered }
  }

  function recent({ topic, source, limit = 20 } = {}) {
    const cap = Math.max(1, Math.min(200, Number(limit) || 20))
    const filter = { topic, source }
    const out = []
    for (let i = ring.length - 1; i >= 0 && out.length < cap; i--) {
      if (matchesFilter(ring[i], filter)) out.push(ring[i])
    }
    return out.reverse()
  }

  function openMcpStream(req, res, rpcId, params) {
    const eventName = params?.name
    if (eventName && eventName !== "signal") {
      return sendJson(res, 200, {
        jsonrpc: "2.0",
        id: rpcId,
        error: { code: -32023, message: `Unknown event type: ${eventName}` },
      })
    }

    const rawArgs = params?.arguments ?? params?.args ?? {}
    const filter = {
      topic: typeof rawArgs.topic === "string" && rawArgs.topic.trim() ? rawArgs.topic.trim() : null,
      source: typeof rawArgs.source === "string" && rawArgs.source.trim() ? rawArgs.source.trim() : null,
    }
    const meta = { [SUBSCRIPTION_ID]: rpcId }

    const reqCursor = parseCursor(params?.cursor)
    const oldestSeq = ring.length ? ring[0].seq : seq + 1
    const truncated = reqCursor !== null && reqCursor < oldestSeq - 1
    const maxAgeMs = typeof params?.maxAgeMs === "number" && params.maxAgeMs > 0 ? params.maxAgeMs : null
    const minTs = maxAgeMs ? Date.now() - maxAgeMs : 0

    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    })

    const send = (method, payload) => {
      if (res.writableEnded || res.destroyed) return
      res.write(sseLine({ method, params: { ...payload, _meta: meta } }))
    }

    // 1. Announce active stream with authoritative heartbeat grant
    send("notifications/events/active", {
      cursor: reqCursor !== null ? `c${reqCursor}` : `c${seq}`,
      truncated,
      heartbeatMs,
    })

    // 2. Replay missed events strictly after the client's cursor
    if (reqCursor !== null) {
      for (const record of ring) {
        if (record.seq <= reqCursor) continue
        if (minTs && Date.parse(record.timestamp) < minTs) continue
        if (matchesFilter(record, filter)) {
          send("notifications/events/event", toMcpEvent(record))
        }
      }
    }

    const timer = setInterval(() => {
      send("notifications/events/heartbeat", { cursor: `c${seq}` })
    }, heartbeatMs)
    timer.unref?.()

    const handle = { filter, send, close: () => res.end() }
    streams.add(handle)

    const cleanup = () => {
      clearInterval(timer)
      streams.delete(handle)
    }
    req.on("close", cleanup)
    res.on("close", cleanup)
    res.on("error", cleanup)
  }

  async function handleMcp(req, res) {
    if (req.method !== "POST") {
      res.writeHead(405, { allow: "POST" })
      res.end()
      return
    }

    let msg
    try {
      msg = await readJsonBody(req)
    } catch (err) {
      return sendJson(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: err.message } })
    }

    // Notifications (no id) get 202 Accepted
    if (msg.id === undefined) {
      res.writeHead(202)
      res.end()
      return
    }

    const reply = (result) => sendJson(res, 200, { jsonrpc: "2.0", id: msg.id, result: { resultType: "complete", ...result } })
    const fail = (code, message) => sendJson(res, 200, { jsonrpc: "2.0", id: msg.id, error: { code, message } })

    switch (msg.method) {
      case "server/discover": {
        const hasSkill = Boolean(loadSkillFile(skillPath))
        return reply({
          _meta: { "io.modelcontextprotocol/serverInfo": { name: "events", version: "1.0.0" } },
          supportedVersions: ["2026-07-28"],
          capabilities: {
            tools: {},
            ...(hasSkill ? { resources: {} } : {}),
            extensions: {
              "io.modelcontextprotocol/events": {},
              ...(hasSkill ? { [SKILLS_EXTENSION_ID]: {} } : {}),
            },
          },
        })
      }

      case "initialize": {
        const hasSkill = Boolean(loadSkillFile(skillPath))
        return sendJson(res, 200, {
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            protocolVersion: "2025-06-18",
            serverInfo: { name: "events", version: "1.0.0" },
            capabilities: {
              tools: {},
              ...(hasSkill ? { resources: {}, extensions: { [SKILLS_EXTENSION_ID]: {} } } : {}),
            },
          },
        })
      }

      case "ping":
        return reply({})

      case "tools/list":
        return reply({ tools: TOOLS, ttlMs: 300_000, cacheScope: "private" })

      case "tools/call": {
        const name = msg.params?.name
        const args = msg.params?.arguments ?? {}
        try {
          if (name === "emit") {
            const { record, delivered } = emit(args)
            return reply({
              content: [{ type: "text", text: JSON.stringify({ ...record, delivered }) }],
            })
          }
          if (name === "recent") {
            const items = recent(args)
            return reply({
              content: [{ type: "text", text: JSON.stringify({ seq, events: items }) }],
            })
          }
          if (name === "watch_k8s") {
            const w = startK8sWatch(args)
            return reply({
              content: [{ type: "text", text: JSON.stringify(w) }],
            })
          }
          if (name === "watch_command") {
            const w = startCommandWatch(args)
            return reply({
              content: [{ type: "text", text: JSON.stringify(w) }],
            })
          }
          if (name === "watches") {
            return reply({
              content: [{ type: "text", text: JSON.stringify({ watches: listWatches() }) }],
            })
          }
          if (name === "unwatch") {
            const removed = cancelWatch(String(args.id ?? ""))
            return reply({
              content: [{ type: "text", text: JSON.stringify({ id: args.id, removed }) }],
            })
          }
          return fail(-32601, `Unknown tool: ${name}`)
        } catch (err) {
          return reply({
            isError: true,
            content: [{ type: "text", text: err.message }],
          })
        }
      }

      case "skills/list": {
        const skill = loadSkillFile(skillPath)
        return reply({
          skills: skill ? [skill.entry] : [],
          ttlMs: 300_000,
          cacheScope: "private",
        })
      }

      case "skills/get": {
        const skill = loadSkillFile(skillPath)
        const uri = msg.params?.uri
        if (!skill || uri !== skill.entry.uri) {
          return fail(-32602, `No skill is served at ${uri}`)
        }
        return reply({
          skill: skill.entry,
          ttlMs: 300_000,
          cacheScope: "private",
        })
      }

      case "resources/list": {
        const skill = loadSkillFile(skillPath)
        return reply({
          resources: skill
            ? [
                {
                  uri: skill.entry.uri,
                  name: skill.entry.frontmatter.name,
                  description: skill.entry.frontmatter.description,
                  mimeType: "text/markdown",
                },
              ]
            : [],
          ttlMs: 300_000,
          cacheScope: "private",
        })
      }

      case "resources/templates/list":
        return reply({
          resourceTemplates: [{ uriTemplate: "skill://{+path}", name: SKILLS_EXTENSION_ID }],
          ttlMs: 300_000,
          cacheScope: "private",
        })

      case "resources/read": {
        const skill = loadSkillFile(skillPath)
        const uri = msg.params?.uri
        if (!skill || uri !== skill.entry.uri) {
          return fail(-32002, `Resource not found: ${uri}`)
        }
        return reply({
          contents: [{ uri: skill.entry.uri, mimeType: "text/markdown", text: skill.text }],
          ttlMs: 300_000,
          cacheScope: "private",
        })
      }

      case "events/list":
        return reply({ events: EVENT_TYPES })

      case "events/stream":
        return openMcpStream(req, res, msg.id, msg.params ?? {})

      default:
        return fail(-32601, `Method not found: ${msg.method}`)
    }
  }

  const corsHeaders = (req) => ({
    "access-control-allow-origin": req.headers.origin || "*",
    "access-control-allow-methods": "POST, GET, OPTIONS",
    "access-control-allow-headers": "content-type, x-events-token",
    "access-control-allow-private-network": "true",
    vary: "origin",
  })

  const server = createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1")

    if (url.pathname === "/" && req.method === "GET") {
      const pageTok = mintToken({ topic: "*", source: "eventsd-ui", ttlMs: 12 * 3_600_000 })
      const html = renderConsole(pageTok.token)
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "content-length": Buffer.byteLength(html),
        "cache-control": "no-store",
      })
      res.end(html)
      return
    }

    if (url.pathname === "/mcp") {
      return handleMcp(req, res)
    }

    if (req.method === "OPTIONS" && (url.pathname === "/emit" || url.pathname === "/health")) {
      res.writeHead(204, corsHeaders(req))
      res.end()
      return
    }

    if (url.pathname === "/health" && req.method === "GET") {
      return sendJson(
        res,
        200,
        {
          ok: true,
          seq,
          buffered: ring.length,
          streams: streams.size,
          uptimeMs: Date.now() - startedAt,
        },
        req.headers.origin ? corsHeaders(req) : {},
      )
    }

    if (url.pathname === "/tokens" && req.method === "POST") {
      // Only non-browser loopback callers may mint scoped browser tokens.
      if (req.headers.origin) {
        return sendJson(res, 403, { ok: false, error: "browser origins cannot mint tokens" }, corsHeaders(req))
      }
      try {
        const body = await readJsonBody(req)
        const minted = mintToken(body)
        return sendJson(res, 200, { ok: true, ...minted })
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message })
      }
    }

    if (url.pathname === "/emit" && req.method === "POST") {
      const fromBrowser = Boolean(req.headers.origin)
      const extra = fromBrowser ? corsHeaders(req) : {}
      try {
        const body = await readJsonBody(req)
        if (fromBrowser) {
          const tok = req.headers["x-events-token"]
          const grant = checkToken(typeof tok === "string" ? tok : "", body.topic || "")
          if (!grant) {
            return sendJson(res, 403, { ok: false, error: "missing, expired, or out-of-scope x-events-token" }, extra)
          }
          if (grant.source && !body.source) body.source = grant.source
        }
        const { record, delivered } = emit(body)
        return sendJson(res, 200, { ok: true, event: record, delivered }, extra)
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message }, extra)
      }
    }

    if ((url.pathname === "/board" || url.pathname === "/board/") && req.method === "GET") {
      const html = renderBoardHtml()
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "content-length": Buffer.byteLength(html),
        "cache-control": "no-store",
      })
      res.end(html)
      return
    }

    if (url.pathname === "/board/api" && req.method === "GET") {
      return sendJson(res, 200, { boards: listBoards() }, { "cache-control": "no-store" })
    }

    if (url.pathname === "/board/stream" && req.method === "GET") {
      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
        "x-accel-buffering": "no",
      })
      const handle = {
        write: (line) => {
          if (!res.writableEnded && !res.destroyed) res.write(line)
        },
        close: () => res.end(),
      }
      boardStreams.add(handle)
      handle.write(`data: ${JSON.stringify({ type: "snapshot", boards: listBoards() })}\n\n`)
      const hb = setInterval(() => handle.write(`: heartbeat\n\n`), heartbeatMs)
      hb.unref?.()
      const cleanup = () => {
        clearInterval(hb)
        boardStreams.delete(handle)
      }
      req.on("close", cleanup)
      res.on("close", cleanup)
      res.on("error", cleanup)
      return
    }

    if (url.pathname === "/board/sync" && req.method === "POST") {
      if (req.headers.origin) {
        return sendJson(res, 403, { ok: false, error: "browser origins cannot mutate board mirror" })
      }
      try {
        const body = await readJsonBody(req, 16 * 1024 * 1024)
        if (Array.isArray(body.boards)) {
          for (const b of body.boards) {
            if (b && typeof b.rootID === "string") boards.set(b.rootID, b)
          }
          persistBoards()
          broadcastBoard({ type: "snapshot", boards: listBoards() })
          return sendJson(res, 200, { ok: true, count: boards.size })
        }
        const saved = upsertBoardSnapshot(body)
        if (!saved) return sendJson(res, 400, { ok: false, error: "missing rootID" })
        return sendJson(res, 200, { ok: true, rootID: saved.rootID })
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message })
      }
    }

    if (url.pathname === "/events" && req.method === "GET") {
      const items = recent({
        topic: url.searchParams.get("topic") || undefined,
        source: url.searchParams.get("source") || undefined,
        limit: url.searchParams.get("limit") || 20,
      })
      return sendJson(res, 200, { seq, events: items })
    }

    sendJson(res, 404, { error: "not found" })
  })

  // Keep SSE event streams open indefinitely
  server.requestTimeout = 0
  server.headersTimeout = 0
  server.keepAliveTimeout = 0

  return {
    server,
    emit,
    recent,
    streams: () => streams.size,
    close: () =>
      new Promise((done) => {
        for (const w of activeWatches.values()) w.cancel(true)
        for (const s of streams) s.close()
        streams.clear()
        for (const s of boardStreams) s.close()
        boardStreams.clear()
        server.close(() => done())
      }),
  }
}

const isEntry =
  Boolean(process.argv[1]) &&
  resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])

if (isEntry) {
  const host = process.env.EVENTS_HOST || "127.0.0.1"
  const port = Number(process.env.EVENTS_PORT || 4731)
  const bus = createEventBus()
  bus.server.listen(port, host, () => {
    console.log(`eventsd listening on http://${host}:${port} (MCP at /mcp)`)
  })
  const shutdown = () => bus.close().then(() => process.exit(0))
  process.on("SIGTERM", shutdown)
  process.on("SIGINT", shutdown)
}
