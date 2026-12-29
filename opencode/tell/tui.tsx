/** @jsxImportSource @opentui/solid */
import { Plugin, usePlugin } from "@opencode/plugin/tui"
import { createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js"
import { Tell } from "./rpc"

// The approval half of tell's cosign, and its only prompt. The server part
// emits each cosign over the dotagents.tell RPC and waits for an answer; this
// shows the exact text in full in the TUI viewing the sender session, or its
// root session for a subagent, and answers only on an explicit y or n.
// Escape leaves the request pending; /cosign reopens it.

type Request = {
  id: string
  sessionID: string
  rootID: string
  from: string
  to: string
  handle: string
  title: string
  text: string
  asked: number
}

// Keys pressed this soon after the dialog opens were typed before it was seen.
const ARM_MS = 800

export default Plugin.define({
  id: "dotagents.tell.tui",
  setup(context) {
    const [pending, setPending] = createSignal<Request[]>([])
    const opened = new Set<string>()
    let showing: string | undefined
    const tell: any = (context.client as any).rpc(Tell)
    const add = (request: Request) => {
      if (pending().some((item) => item.id === request.id)) return false
      setPending((list) => [...list, request])
      return true
    }
    const remove = (id: string) => setPending((list) => list.filter((item) => item.id !== id))

    const answer = async (request: Request, approve: boolean) => {
      remove(request.id)
      const result = await tell
        .answer({ id: request.id, approve })
        .then((output: any) => (output?.accepted === false ? { error: "it was already settled" } : output))
        .catch((error: unknown) => ({ error }))
      context.ui.toast.show({
        message: result?.error
          ? `Cosign answer failed: ${String(result.error)}`
          : approve
            ? `Cosign approved: delivered to ${request.title}`
            : "Cosign rejected: nothing delivered",
        variant: result?.error ? "error" : approve ? "success" : "info",
      } as any)
    }

    const Approval = (props: { request: Request; close: () => void }) => {
      const plugin = usePlugin()
      const shown = Date.now()
      const cosign = props.request
      const rows = (plugin.renderer as any).height ?? 40
      const cols = (plugin.renderer as any).width ?? 100
      const estimate = cosign.text
        .split("\n")
        .reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / Math.max(20, Math.floor(cols * 0.4)))), 0)
      const height = Math.max(3, Math.min(estimate + 1, rows - 16))
      const act = (approve: boolean) => (_input?: unknown, event?: unknown) => {
        if (Date.now() - shown < ARM_MS) return event ? false : undefined
        props.close()
        void answer(props.request, approve)
      }
      plugin.keymap.layer(() => ({
        mode: "global",
        priority: 1000,
        commands: [
          { id: "tell.cosign.approve", title: "Approve cosign", bind: "y", run: act(true) },
          { id: "tell.cosign.reject", title: "Reject cosign", bind: "n", run: act(false) },
        ],
        bindings: ["tell.cosign.approve", "tell.cosign.reject"],
      }))
      return (
        <box flexDirection="column" paddingLeft={2} paddingRight={2} paddingTop={1} paddingBottom={1} gap={1}>
          <text fg={plugin.theme.text.base}>
            <b>Cosign: deliver this to "{cosign.title}" as your own message?</b>
          </text>
          <text fg={plugin.theme.text.base} wrapMode="word">
            Relayed by {cosign.from}. Recipient: {cosign.title} ({cosign.handle}, {cosign.to}). It arrives as a user
            prompt, exactly as below:
          </text>
          <scrollbox height={height} focused>
            <text fg={plugin.theme.text.base} wrapMode="word">
              {cosign.text}
            </text>
          </scrollbox>
          <text fg={plugin.theme.text.base}>
            <b>y</b> approve and deliver · <b>n</b> reject · ↑↓ scroll · esc decide later (/cosign)
          </text>
        </box>
      )
    }

    const open = (request: Request) => {
      opened.add(request.id)
      showing = request.id
      context.ui.dialog.set({ size: "large" } as any)
      context.ui.dialog.show(() => <Approval request={request} close={() => context.ui.dialog.clear()} />)
    }

    const here = (request: Request, sessionID: string | undefined) =>
      sessionID === request.sessionID || sessionID === request.rootID

    const viewing = (request: Request) => {
      const route: any = context.ui.router.current()
      return route?.type === "session" && here(request, route.sessionID)
    }

    const stopAsked = tell.events.on("asked", (event: any) => {
      const request = event.data as Request
      if (add(request) && viewing(request)) open(request)
    })
    // Answered elsewhere, timed out, or cancelled: close it here too.
    const stopSettled = tell.events.on("settled", (event: any) => {
      remove(event.data.id)
      if (showing === event.data.id) {
        showing = undefined
        context.ui.dialog.clear()
      }
    })
    // Cosigns asked before this TUI started.
    void tell
      .pending({})
      .then((output: any) => (output?.requests ?? []).forEach((request: Request) => add(request)))
      .catch(() => {})

    // Opens a cosign when the user arrives at the session that asked for it.
    context.ui.slot({
      append: "session.composer.top",
      render: (props: any) => {
        const first = () => pending().find((item) => here(item, props.sessionID) && !opened.has(item.id))
        return (
          <Show when={first()}>
            {(request: any) => {
              onMount(() => open(request()))
              return null
            }}
          </Show>
        )
      },
    } as any)

    // Session panel to inspect full incoming peer tells and triggered automation/eventsd payloads.
    const extractTellOrEvent = (msg: any): { id: string; kind: "tell" | "event"; title: string; body: string; time: number } | null => {
      const meta = msg?.metadata ?? {}
      const text = typeof msg?.text === "string"
        ? msg.text
        : Array.isArray(msg?.parts)
          ? msg.parts.map((p: any) => p?.text ?? "").filter(Boolean).join("\n")
          : ""
      if (!text) return null
      if (meta.tell || text.includes("<message from=")) {
        const match = text.match(/<message\s+from="([^"]+)"[^>]*>\n([\s\S]*?)\n<\/message>/)
        const handle = meta.tell?.handle ?? match?.[1] ?? "peer"
        const body = match?.[2] ?? text
        return {
          id: String(msg.id ?? Math.random()),
          kind: "tell",
          title: `tell ← ${handle}`,
          body: body.trim(),
          time: Number(msg?.time?.created ?? meta.tell?.sentAt ?? 0),
        }
      }
      if (meta.source === "automation" || meta.automation) {
        const name = meta.automation?.name ?? msg.description ?? "Automation"
        return {
          id: String(msg.id ?? Math.random()),
          kind: "event",
          title: `event ← ${name}`,
          body: text.trim(),
          time: Number(msg?.time?.created ?? meta.automation?.dueAt ?? 0),
        }
      }
      return null
    }

    const InboxPanel = (props: { panel: any }) => {
      const plugin = usePlugin()
      const [index, setIndex] = createSignal(0)
      onMount(() => {
        void plugin.data.session.message.sync(props.panel.sessionID).catch(() => {})
      })
      const items = createMemo(() => {
        const list = (plugin.data.session.message.list(props.panel.sessionID) ?? []) as any[]
        return list.map(extractTellOrEvent).filter((x): x is NonNullable<typeof x> => Boolean(x)).reverse()
      })
      const active = createMemo(() => {
        const all = items()
        if (!all.length) return undefined
        const i = Math.max(0, Math.min(index(), all.length - 1))
        return all[i]
      })
      plugin.keymap.layer(() => ({
        commands: [
          {
            id: "tell.inbox.prev",
            bind: "k",
            run: () => setIndex((i) => Math.max(0, i - 1)),
          },
          {
            id: "tell.inbox.next",
            bind: "j",
            run: () => setIndex((i) => Math.min(Math.max(0, items().length - 1), i + 1)),
          },
          {
            id: "tell.inbox.fullscreen",
            bind: "f",
            run: () => props.panel.toggleFullscreen(),
          },
          {
            id: "tell.inbox.close",
            bind: "escape",
            run: () => props.panel.close(),
          },
        ],
      }))
      return (
        <box flexDirection="column" paddingLeft={2} paddingRight={2} paddingTop={1} paddingBottom={1} gap={1}>
          <text fg={plugin.theme.text.base}>
            <b>Incoming Tells & Events ({items().length})</b>
          </text>
          <Show
            when={items().length > 0}
            fallback={<text fg={plugin.theme.text.muted ?? plugin.theme.text.base}>No peer tells or automation events in this session yet.</text>}
          >
            <box flexDirection="column">
              <For each={items().slice(0, 8)}>
                {(item, i) => (
                  <text fg={i() === index() ? plugin.theme.text.accent ?? plugin.theme.text.base : plugin.theme.text.base}>
                    {i() === index() ? "▸ " : "  "}
                    {item.title}
                    {item.time ? ` (${new Date(item.time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })})` : ""}
                  </text>
                )}
              </For>
            </box>
            <Show when={active()}>
              {(sel) => (
                <scrollbox flexGrow={1} focused>
                  <text fg={plugin.theme.text.base} wrapMode="word">
                    {sel().body}
                  </text>
                </scrollbox>
              )}
            </Show>
          </Show>
          <text fg={plugin.theme.text.muted ?? plugin.theme.text.base}>
            j/k select · ↑↓ scroll · f fullscreen · esc close
          </text>
        </box>
      )
    }

    const formatBoardVal = (val: unknown) => {
      if (typeof val === "string") return val
      try {
        return JSON.stringify(val, null, 2)
      } catch {
        return String(val)
      }
    }

    const BoardPanel = (props: { panel: any }) => {
      const plugin = usePlugin()
      const [boards, setBoards] = createSignal<any[]>([])
      const [boardIdx, setBoardIdx] = createSignal(0)
      const [keyIdx, setKeyIdx] = createSignal(0)
      const [showArchived, setShowArchived] = createSignal(false)
      const [sortMode, setSortMode] = createSignal<"recent" | "key">("recent")

      const refresh = async (selectCurrent = false) => {
        try {
          const out = await tell.boards({ sessionID: props.panel.sessionID })
          const list = Array.isArray(out?.boards) ? out.boards : []
          setBoards(list)
          if (selectCurrent && out?.currentRootID) {
            const idx = list.findIndex((b: any) => b.rootID === out.currentRootID)
            if (idx >= 0) setBoardIdx(idx)
          }
        } catch {}
      }

      onMount(() => {
        void refresh(true)
        const stop = tell.events.on("board_changed", () => void refresh(false))
        onCleanup(() => stop())
      })

      const activeBoard = createMemo(() => {
        const list = boards()
        if (!list.length) return undefined
        const i = Math.max(0, Math.min(boardIdx(), list.length - 1))
        return list[i]
      })

      const visibleKeys = createMemo(() => {
        const b = activeBoard()
        if (!b || !Array.isArray(b.items)) return []
        const filtered = b.items.filter((it: any) => showArchived() || !it.archived)
        if (sortMode() === "recent") {
          return filtered.slice().sort((a: any, b2: any) => (b2.updatedAt ?? 0) - (a.updatedAt ?? 0) || a.key.localeCompare(b2.key))
        }
        return filtered.slice().sort((a: any, b2: any) => a.key.localeCompare(b2.key))
      })

      const activeItem = createMemo(() => {
        const list = visibleKeys()
        if (!list.length) return undefined
        const i = Math.max(0, Math.min(keyIdx(), list.length - 1))
        return list[i]
      })

      plugin.keymap.layer(() => ({
        commands: [
          { id: "tell.board.prev", bind: "k", run: () => setKeyIdx((i) => Math.max(0, i - 1)) },
          { id: "tell.board.next", bind: "j", run: () => setKeyIdx((i) => Math.min(Math.max(0, visibleKeys().length - 1), i + 1)) },
          {
            id: "tell.board.switch",
            bind: "t",
            run: () => {
              const n = boards().length
              if (n > 1) {
                setBoardIdx((i) => (i + 1) % n)
                setKeyIdx(0)
              }
            },
          },
          { id: "tell.board.archived", bind: "a", run: () => { setShowArchived((v) => !v); setKeyIdx(0) } },
          { id: "tell.board.sort", bind: "s", run: () => { setSortMode((m) => (m === "recent" ? "key" : "recent")); setKeyIdx(0) } },
          { id: "tell.board.refresh", bind: "r", run: () => void refresh(false) },
          { id: "tell.board.fullscreen", bind: "f", run: () => props.panel.toggleFullscreen() },
          { id: "tell.board.close", bind: "escape", run: () => props.panel.close() },
        ],
      }))

      const windowStart = createMemo(() => Math.max(0, keyIdx() - 4))
      const sliceKeys = createMemo(() => visibleKeys().slice(windowStart(), windowStart() + 10))

      return (
        <box flexDirection="column" paddingLeft={2} paddingRight={2} paddingTop={1} paddingBottom={1} gap={1}>
          <Show
            when={activeBoard()}
            fallback={<text fg={plugin.theme.text.muted ?? plugin.theme.text.base}>No blackboards yet. Call tools.board to start one.</text>}
          >
            {(b) => (
              <>
                <text fg={plugin.theme.text.base}>
                  <b>Board ({boardIdx() + 1}/{boards().length}): {b().title || b().rootID}</b>
                </text>
                <text fg={plugin.theme.text.muted ?? plugin.theme.text.base}>
                  {b().activeCount} active / {b().totalCount} total · sort:{sortMode()}{showArchived() ? " · +archived" : ""}{b().dormant ? " · dormant" : ""}
                </text>
                <box flexDirection="column">
                  <For each={sliceKeys()}>
                    {(item, i) => {
                      const realIdx = () => windowStart() + i()
                      return (
                        <text fg={realIdx() === keyIdx() ? plugin.theme.text.accent ?? plugin.theme.text.base : plugin.theme.text.base}>
                          {realIdx() === keyIdx() ? "▸ " : "  "}
                          {item.key} (r{item.rev}){item.archived ? " [arch]" : ""}
                        </text>
                      )
                    }}
                  </For>
                </box>
                <Show when={activeItem()}>
                  {(sel) => (
                    <scrollbox flexGrow={1} focused>
                      <text fg={plugin.theme.text.muted ?? plugin.theme.text.base}>
                        {sel().handle} · rev {sel().rev}
                      </text>
                      <text fg={plugin.theme.text.base} wrapMode="word">
                        {formatBoardVal(sel().value)}
                      </text>
                    </scrollbox>
                  )}
                </Show>
              </>
            )}
          </Show>
          <text fg={plugin.theme.text.muted ?? plugin.theme.text.base}>
            j/k keys · t switch board · s sort · a archived · ↑↓ scroll · f full · esc close
          </text>
        </box>
      )
    }

    context.ui.slot({
      append: "session.panel",
      render: (panel: any) => (
        <>
          <Show when={panel.name === "dotagents.tell.inbox"}>
            <InboxPanel panel={panel} />
          </Show>
          <Show when={panel.name === "dotagents.tell.board"}>
            <BoardPanel panel={panel} />
          </Show>
        </>
      ),
    } as any)

    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "tell.cosign.review",
          title: "Review pending cosign",
          group: "Tell",
          palette: true,
          slash: { name: "cosign" },
          run: () => {
            const route: any = context.ui.router.current()
            const request = pending().find((item) => here(item, route?.sessionID)) ?? pending()[0]
            if (request) open(request)
            else context.ui.toast.show({ message: "No cosign is waiting." } as any)
          },
        },
        {
          id: "tell.inbox.open",
          title: "Inspect incoming tells & events",
          group: "Tell",
          palette: true,
          slash: { name: "tells", aliases: ["inbox"] },
          run: () => {
            const current = context.ui.panel.current()
            if (current?.name === "dotagents.tell.inbox") context.ui.panel.close()
            else context.ui.panel.open("dotagents.tell.inbox")
          },
        },
        {
          id: "tell.board.open",
          title: "Inspect live session blackboards",
          group: "Tell",
          palette: true,
          slash: { name: "board", aliases: ["boards"] },
          run: () => {
            const current = context.ui.panel.current()
            if (current?.name === "dotagents.tell.board") context.ui.panel.close()
            else context.ui.panel.open("dotagents.tell.board")
          },
        },
      ],
    }))

    return () => {
      // A dialog left open after a reload would have lost its y/n bindings.
      if (showing) context.ui.dialog.clear()
      stopAsked()
      stopSettled()
    }
  },
})
