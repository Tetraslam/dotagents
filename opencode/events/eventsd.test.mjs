import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { createEventBus, matchTopic, parseCursor, parseSkillFrontmatter } from "./eventsd.mjs"

test("matchTopic handles exact, prefix wildcard, and catch-all", () => {
  assert.equal(matchTopic("printer.done", "printer.done"), true)
  assert.equal(matchTopic("printer.done", "printer.fail"), false)
  assert.equal(matchTopic("printer.*", "printer.layer_fail"), true)
  assert.equal(matchTopic("printer.*", "post.urgent"), false)
  assert.equal(matchTopic("*", "anything.at.all"), true)
  assert.equal(matchTopic(null, "anything"), true)
})

test("parseCursor parses valid cursors and rejects invalid ones", () => {
  assert.equal(parseCursor("c0"), 0)
  assert.equal(parseCursor("c42"), 42)
  assert.equal(parseCursor("bad"), null)
  assert.equal(parseCursor(null), null)
})

async function startBus(opts = {}) {
  const work = mkdtempSync(join(tmpdir(), "eventsd-test-"))
  const bus = createEventBus({ statePath: join(work, "events.jsonl"), heartbeatMs: 100, ...opts })
  await new Promise((r) => bus.server.listen(0, "127.0.0.1", r))
  const { port } = bus.server.address()
  return {
    bus,
    url: `http://127.0.0.1:${port}`,
    cleanup: async () => {
      await bus.close()
      rmSync(work, { recursive: true, force: true })
    },
  }
}

async function rpc(url, method, params = {}, id = 1) {
  const res = await fetch(`${url}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  })
  assert.equal(res.status, 200)
  return res.json()
}

test("MCP 2026-07-28 discovery, events/list, live push, filtering, heartbeats, and cursor replay", async () => {
  const { url, cleanup } = await startBus({ heartbeatMs: 120 })
  try {
    const disc = await rpc(url, "server/discover")
    assert.deepEqual(disc.result.supportedVersions, ["2026-07-28"])
    assert.ok(disc.result.capabilities.extensions["io.modelcontextprotocol/events"])

    const list = await rpc(url, "events/list")
    assert.equal(list.result.events[0].name, "signal")
    assert.deepEqual(list.result.events[0].delivery, ["push"])

    // Open SSE stream subscribed to printer.*
    const ac = new AbortController()
    const streamRes = await fetch(`${url}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "text/event-stream" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 77,
        method: "events/stream",
        params: { name: "signal", arguments: { topic: "printer.*" } },
      }),
      signal: ac.signal,
    })
    assert.equal(streamRes.status, 200)
    assert.match(streamRes.headers.get("content-type"), /text\/event-stream/)

    const reader = streamRes.body.getReader()
    const decoder = new TextDecoder()
    const received = []
    let buf = ""
    const nextMsg = async () => {
      while (true) {
        const idx = buf.indexOf("\n\n")
        if (idx !== -1) {
          const chunk = buf.slice(0, idx)
          buf = buf.slice(idx + 2)
          const line = chunk.split("\n").find((l) => l.startsWith("data: "))
          if (line) {
            const msg = JSON.parse(line.slice(6))
            received.push(msg)
            return msg
          }
        }
        const { value, done } = await reader.read()
        if (done) throw new Error("Stream ended early")
        buf += decoder.decode(value, { stream: true })
      }
    }

    // 1. Active notification first
    const active = await nextMsg()
    assert.equal(active.method, "notifications/events/active")
    assert.equal(active.params._meta["io.modelcontextprotocol/subscriptionId"], 77)
    assert.equal(active.params.cursor, "c0")

    // 2. Emit non-matching + matching events via HTTP /emit
    const r1 = await fetch(`${url}/emit`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ topic: "post.urgent", source: "postd", data: { from: "alice" } }),
    }).then((r) => r.json())
    assert.equal(r1.delivered, 0)

    const r2 = await fetch(`${url}/emit`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ topic: "printer.done", source: "athanor", data: { job: "glider-1f" } }),
    }).then((r) => r.json())
    assert.equal(r2.delivered, 1)

    let evMsg
    for (let i = 0; i < 5; i++) {
      const m = await nextMsg()
      if (m.method === "notifications/events/event") {
        evMsg = m
        break
      }
    }
    assert.ok(evMsg, "Expected matching event notification")
    assert.equal(evMsg.params.name, "signal")
    assert.equal(evMsg.params.data.topic, "printer.done")
    assert.equal(evMsg.params.data.data.job, "glider-1f")
    assert.equal(evMsg.params.cursor, "c2")

    // 3. Wait for a heartbeat
    const hb = await nextMsg()
    assert.equal(hb.method, "notifications/events/heartbeat")
    ac.abort()

    // 4. Cursor replay from c0 should replay post.urgent when subscribed to post.*
    const ac2 = new AbortController()
    const replayRes = await fetch(`${url}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 88,
        method: "events/stream",
        params: { name: "signal", arguments: { topic: "post.*" }, cursor: "c0" },
      }),
      signal: ac2.signal,
    })
    const rReader = replayRes.body.getReader()
    let rBuf = ""
    const msgs = []
    while (msgs.length < 2) {
      const { value, done } = await rReader.read()
      if (done) break
      rBuf += decoder.decode(value, { stream: true })
      let idx
      while ((idx = rBuf.indexOf("\n\n")) !== -1) {
        const chunk = rBuf.slice(0, idx)
        rBuf = rBuf.slice(idx + 2)
        const line = chunk.split("\n").find((l) => l.startsWith("data: "))
        if (line) msgs.push(JSON.parse(line.slice(6)))
      }
    }
    ac2.abort()
    assert.equal(msgs[0].method, "notifications/events/active")
    assert.equal(msgs[1].method, "notifications/events/event")
    assert.equal(msgs[1].params.data.topic, "post.urgent")
  } finally {
    await cleanup()
  }
})

test("browser-origin /emit requires a valid scoped x-events-token minted locally", async () => {
  const { url, cleanup } = await startBus()
  try {
    // Unauthenticated browser POST is rejected with 403 + CORS header
    const unauth = await fetch(`${url}/emit`, {
      method: "POST",
      headers: { origin: "null", "content-type": "application/json" },
      body: JSON.stringify({ topic: "demo.click", data: {} }),
    })
    assert.equal(unauth.status, 403)
    assert.equal(unauth.headers.get("access-control-allow-origin"), "null")

    // Browser origin cannot mint tokens
    const badMint = await fetch(`${url}/tokens`, {
      method: "POST",
      headers: { origin: "https://evil.example", "content-type": "application/json" },
      body: JSON.stringify({ topic: "*" }),
    })
    assert.equal(badMint.status, 403)

    // Local caller mints token scoped to demo.*
    const minted = await fetch(`${url}/tokens`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ topic: "demo.*", source: "zipline-demo", ttlMs: 60_000 }),
    }).then((r) => r.json())
    assert.ok(minted.token.startsWith("evt_"))

    // Out-of-scope topic rejected even with valid token
    const wrongTopic = await fetch(`${url}/emit`, {
      method: "POST",
      headers: { origin: "null", "content-type": "application/json", "x-events-token": minted.token },
      body: JSON.stringify({ topic: "nerv.trade", data: {} }),
    })
    assert.equal(wrongTopic.status, 403)

    // Matching topic succeeds
    const ok = await fetch(`${url}/emit`, {
      method: "POST",
      headers: { origin: "null", "content-type": "application/json", "x-events-token": minted.token },
      body: JSON.stringify({ topic: "demo.click", data: { count: 1 } }),
    })
    assert.equal(ok.status, 200)
    const body = await ok.json()
    assert.equal(body.event.source, "zipline-demo")
  } finally {
    await cleanup()
  }
})

test("MCP Skills (SEP-2640) advertises, lists, gets, and reads SKILL.md with verified sha256 digest", async () => {
  const { url, cleanup } = await startBus()
  try {
    const disc = await rpc(url, "server/discover")
    assert.ok(disc.result.capabilities.resources)
    assert.ok(disc.result.capabilities.extensions["io.modelcontextprotocol/skills"])

    const list = await rpc(url, "skills/list")
    assert.equal(list.result.skills.length, 1)
    const [skill] = list.result.skills
    assert.equal(skill.uri, "skill://events/SKILL.md")
    assert.equal(skill.frontmatter.name, "events")
    assert.ok(skill.frontmatter.description.length > 0)
    assert.equal(skill.resources.length, 1)
    assert.match(skill.resources[0].digest, /^sha256:[0-9a-f]{64}$/)

    const got = await rpc(url, "skills/get", { uri: skill.uri })
    assert.deepEqual(got.result.skill, skill)

    const resList = await rpc(url, "resources/list")
    assert.equal(resList.result.resources.length, 1)
    assert.equal(resList.result.cacheScope, "private")
    assert.equal(typeof resList.result.ttlMs, "number")

    const tplList = await rpc(url, "resources/templates/list")
    assert.equal(tplList.result.resourceTemplates.length, 1)
    assert.equal(tplList.result.cacheScope, "private")

    const read = await rpc(url, "resources/read", { uri: skill.uri })
    assert.equal(read.result.contents.length, 1)
    assert.equal(read.result.cacheScope, "private")
    assert.equal(typeof read.result.ttlMs, "number")
    const text = read.result.contents[0].text
    const bytes = Buffer.from(text, "utf8")
    assert.equal(bytes.byteLength, skill.resources[0].size)
    assert.equal(`sha256:${createHash("sha256").update(bytes).digest("hex")}`, skill.resources[0].digest)
    assert.deepEqual(parseSkillFrontmatter(text), skill.frontmatter)

    const missing = await rpc(url, "resources/read", { uri: "skill://events/nope.md" })
    assert.equal(missing.error.code, -32002)
  } finally {
    await cleanup()
  }
})

test("watch_command emits terminal event on regex match and supports watches/unwatch", async () => {
  const { url, cleanup } = await startBus()
  try {
    const startRes = await rpc(url, "tools/call", {
      name: "watch_command",
      arguments: {
        topic: "test.watch.done",
        command: "echo 'job_state=COMPLETED'",
        intervalSec: 5,
        doneRegex: "COMPLETED",
        deadlineSec: 30,
      },
    })
    const started = JSON.parse(startRes.result.content[0].text)
    assert.match(started.id, /^wcmd_/)

    // Wait briefly for the first tick to fire and emit
    let evs = []
    for (let i = 0; i < 20; i++) {
      const rec = await rpc(url, "tools/call", { name: "recent", arguments: { topic: "test.watch.done", limit: 5 } })
      evs = JSON.parse(rec.result.content[0].text).events
      if (evs.length > 0) break
      await new Promise((r) => setTimeout(r, 100))
    }
    assert.equal(evs.length, 1)
    assert.equal(evs[0].data.outcome, "succeeded")
    assert.match(evs[0].data.output, /COMPLETED/)

    // Test watches + unwatch on a long-running watch
    const slowRes = await rpc(url, "tools/call", {
      name: "watch_command",
      arguments: {
        topic: "test.watch.never",
        command: "echo still_running",
        intervalSec: 60,
        doneRegex: "NEVER_MATCHES",
        deadlineSec: 120,
      },
    })
    const slow = JSON.parse(slowRes.result.content[0].text)
    const listed = JSON.parse((await rpc(url, "tools/call", { name: "watches", arguments: {} })).result.content[0].text)
    assert.ok(listed.watches.some((w) => w.id === slow.id))

    const cancelled = JSON.parse((await rpc(url, "tools/call", { name: "unwatch", arguments: { id: slow.id } })).result.content[0].text)
    assert.equal(cancelled.removed, true)
  } finally {
    await cleanup()
  }
})

test("persisted watches restore automatically after eventsd restart", async () => {
  const dir = mkdtempSync(join(tmpdir(), "eventsd-persist-"))
  const statePath = join(dir, "events.jsonl")
  const bus1 = createEventBus({ statePath })
  await new Promise((r) => bus1.server.listen(0, "127.0.0.1", r))
  const port1 = bus1.server.address().port
  const url1 = `http://127.0.0.1:${port1}`
  try {
    const started = JSON.parse(
      (
        await rpc(url1, "tools/call", {
          name: "watch_command",
          arguments: {
            topic: "test.survive",
            command: "echo still_waiting",
            intervalSec: 60,
            doneRegex: "NEVER_MATCH",
            deadlineSec: 300,
          },
        })
      ).result.content[0].text,
    )
    await bus1.close()

    // Start a fresh bus against the same statePath and confirm the watch restored
    const bus2 = createEventBus({ statePath })
    await new Promise((r) => bus2.server.listen(0, "127.0.0.1", r))
    const url2 = `http://127.0.0.1:${bus2.server.address().port}`
    try {
      const listed = JSON.parse((await rpc(url2, "tools/call", { name: "watches", arguments: {} })).result.content[0].text)
      assert.ok(listed.watches.some((w) => w.id === started.id && w.topic === "test.survive"))
      await rpc(url2, "tools/call", { name: "unwatch", arguments: { id: started.id } })
    } finally {
      await bus2.close()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("board mirror sync, read-only HTML/API, and origin rejection", async () => {
  const { url, cleanup } = await startBus()
  try {
    const blocked = await fetch(`${url}/board/sync`, {
      method: "POST",
      headers: { origin: "https://evil.example", "content-type": "application/json" },
      body: JSON.stringify({ rootID: "ses_evil", lastActivityAt: Date.now(), dormant: false, activeCount: 1, totalCount: 1, items: [] }),
    })
    assert.equal(blocked.status, 403)

    const ok = await fetch(`${url}/board/sync`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        rootID: "ses_demo",
        title: "Demo Swarm",
        directory: "/home/tetraslam/Programming/demo",
        lastActivityAt: Date.now(),
        dormant: false,
        activeCount: 1,
        totalCount: 1,
        items: [{ key: "squad1/status", value: { status: "green" }, rev: 1, by: "ses_w1", handle: "demo › w1", updatedAt: Date.now() }],
      }),
    })
    assert.equal(ok.status, 200)

    const api = await (await fetch(`${url}/board/api`)).json()
    assert.equal(api.boards.length, 1)
    assert.equal(api.boards[0].rootID, "ses_demo")

    const page = await fetch(`${url}/board`)
    assert.equal(page.status, 200)
    const html = await page.text()
    assert.match(html, /EventSource/)
  } finally {
    await cleanup()
  }
})

