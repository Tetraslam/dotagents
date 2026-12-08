#!/usr/bin/env node
// emit — tiny CLI producer/inspector for the local eventsd MCP event bus.
//
// Usage:
//   emit <topic> [key=value ...] [--json '<obj>'] [--source <name>]
//   emit --recent [topic] [--limit 20]
//   emit --health

import { basename } from "node:path"

const ORIGIN = (process.env.EVENTS_URL || `http://127.0.0.1:${process.env.EVENTS_PORT || 4731}`).replace(/\/+$/, "")

function parseValue(raw) {
  if (raw === "true") return true
  if (raw === "false") return false
  if (raw === "null") return null
  if (/^-?\d+(\.\d+)?$/.test(raw)) return Number(raw)
  if ((raw.startsWith("{") && raw.endsWith("}")) || (raw.startsWith("[") && raw.endsWith("]"))) {
    try { return JSON.parse(raw) } catch {}
  }
  return raw
}

async function main() {
  const argv = process.argv.slice(2)
  if (!argv.length || argv[0] === "-h" || argv[0] === "--help") {
    console.log(`usage:
  emit <topic> [key=value ...] [--json '<obj>'] [--source <name>]
  emit --recent [topic] [--limit 20]
  emit --health`)
    return
  }

  if (argv[0] === "--health") {
    const res = await fetch(`${ORIGIN}/health`)
    console.log(await res.text())
    if (!res.ok) process.exit(1)
    return
  }

  if (argv[0] === "--recent") {
    const params = new URLSearchParams()
    for (let i = 1; i < argv.length; i++) {
      if (argv[i] === "--limit") params.set("limit", argv[++i])
      else if (argv[i] === "--source") params.set("source", argv[++i])
      else if (!argv[i].startsWith("-")) params.set("topic", argv[i])
    }
    const res = await fetch(`${ORIGIN}/events?${params}`)
    const body = await res.json()
    for (const ev of body.events || []) {
      console.log(`${ev.timestamp}  #${ev.seq}  ${ev.topic}  (${ev.source})  ${JSON.stringify(ev.data)}`)
    }
    return
  }

  const topic = argv[0]
  let source = basename(process.cwd())
  let data = {}

  for (let i = 1; i < argv.length; i++) {
    const a = argv[i]
    if (a === "--source") source = argv[++i]
    else if (a === "--json") Object.assign(data, JSON.parse(argv[++i]))
    else if (a.includes("=")) {
      const eq = a.indexOf("=")
      data[a.slice(0, eq)] = parseValue(a.slice(eq + 1))
    } else {
      throw new Error(`Unexpected argument: ${a} (use key=value or --json)`)
    }
  }

  const res = await fetch(`${ORIGIN}/emit`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ topic, source, data }),
  })
  const out = await res.json()
  if (!res.ok) {
    console.error(`emit: ${out.error || res.status}`)
    process.exit(1)
  }
  console.log(`${out.event.id}  #${out.event.seq}  ${out.event.topic}  (delivered to ${out.delivered} stream${out.delivered === 1 ? "" : "s"})`)
}

main().catch((err) => {
  console.error(`emit: ${err.message}`)
  process.exit(1)
})
