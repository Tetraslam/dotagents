---
name: events
description: Emit and subscribe to local machine events on the `events` MCP event bus (`eventsd`) to wake OpenCode sessions or automations instantly without polling crons. Use when wiring daemons, hardware (printer/arms), mail (`postd`), trading (`nerv`), or long-running scripts to notify or trigger an agent.
---

# events

One local MCP Events (SEP-3415) daemon (`eventsd`, `http://127.0.0.1:4731`) that bridges any script or daemon into OpenCode V2's native event-triggered automations.

## Emitting events (any script, daemon, or agent)

From a shell or daemon:

```sh
emit printer.done job=glider-1f minutes=47
emit post.urgent --source postd --json '{"from":"alfazeta","subject":"Flip-dot quote"}'
emit --recent "printer.*"
```

Over HTTP directly (`127.0.0.1:4731`):

```sh
curl -s -X POST http://127.0.0.1:4731/emit \
  -H 'content-type: application/json' \
  -d '{"topic":"printer.layer_fail","source":"athanor","data":{"layer":7}}'
```

Or from an agent via Code Mode: `tools.events.emit({ topic, source, data })` and `tools.events.recent({ topic, limit })`.

## Subscribing in OpenCode (zero polling)

Use OpenCode's native `automation.create` tool with `trigger: { type: "event", server: "events", event: "signal", args: { topic } }`:

```js
await tools.automation.create({
  name: "Watch U1 printer",
  trigger: { type: "event", server: "events", event: "signal", args: { topic: "printer.*" } },
  action: {
    type: "prompt",
    prompt: "A printer event fired. Inspect the event payload and check the camera if needed.",
  },
})
```

- `args.topic` supports exact names (`"post.urgent"`) or `*` wildcards (`"printer.*"`, omitted = all events).
- `args.source` optionally filters by producer name.
- Use `action.type = "code"` when you want a zero-token filter in Code Mode that only wakes the session (`return { send: { prompt } }`) if a condition holds.
- Topic naming convention: `<domain>.<event>` (e.g. `post.urgent`, `printer.done`, `printer.fail`, `nerv.fill`, `inbox.capture`, `build.done`).
