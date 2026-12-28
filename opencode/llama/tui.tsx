/** @jsxImportSource @opentui/solid */
import { Plugin } from "@opencode/plugin/tui"
import { Llama } from "./rpc"

// TUI command surface for the local llama.cpp router daemon (`llama.service`).
//
//   /llama                 interactive model picker (load, unload, remove, pull, fit, start/stop, update)
//   /llama start           explicitly start llama.service & register the llama provider
//   /llama stop            stop llama.service & hide the llama provider (zero GPU/battery drain)
//   /llama pull <spec>     resolve best quant + auto-pull vision & draft sidecars
//   /llama fit [use-case]  browse llmfit recommendations for this GPU and pull one
//   /llama unload          unload any loaded model to free VRAM
//   /llama update          run `llama update` and restart llama.service

type ModelEntry = {
  id: string
  status: string
  source: string
  contextLength: number
  cudaMiB: number
  hostMiB: number
  modalities: string[]
  hasDraft: boolean
  canRemove: boolean
}

type FitEntry = {
  name: string
  bestQuant: string
  fitLabel: string
  runMode: string
  estimatedTps: number
  memoryRequiredGb: number
  score: number
  category: string
  isMoe: boolean
  params: string
  ggufRepo: string
}

function formatMem(m: ModelEntry): string {
  const parts: string[] = []
  if (m.cudaMiB > 0) parts.push(`${(m.cudaMiB / 1024).toFixed(1)}G VRAM`)
  if (m.hostMiB > 256) parts.push(`+${(m.hostMiB / 1024).toFixed(1)}G RAM`)
  if (m.contextLength > 0) parts.push(`${Math.round(m.contextLength / 1024)}k ctx`)
  if (m.modalities.includes("image")) parts.push("vision")
  if (m.hasDraft) parts.push("draft")
  return parts.join(" · ")
}

function statusCategory(status: string): string {
  if (status === "loaded" || status === "loading" || status === "sleeping") return "Active"
  if (status === "downloading" || status === "incomplete") return "Downloading"
  return "Available"
}

export default Plugin.define({
  id: "dotagents.llama.tui",
  setup(context) {
    const llama: any = (context.client as any).rpc(Llama)

    const refreshCatalog = async () => {
      const loc = context.location ?? context.data.location.default()
      if (!loc) return
      context.data.location.provider.invalidate(loc)
      context.data.location.model.invalidate(loc)
      await Promise.all([
        context.data.location.provider.sync(loc).catch(() => {}),
        context.data.location.model.sync(loc).catch(() => {}),
      ])
    }

    void refreshCatalog()

    const stopEvents = llama.events.on("pull_event", (event: any) => {
      const data = event.data as { model: string; state: string; message: string }
      if (data.state === "finished") void refreshCatalog()
      context.ui.toast.show({
        title: "llama.cpp",
        message: data.message,
        variant: data.state === "finished" ? "success" : "error",
        duration: 5000,
      } as any)
    })

    const runPull = async (spec: string) => {
      context.ui.toast.show({
        title: "llama.cpp",
        message: `Resolving ${spec}…`,
        variant: "info",
        duration: 2500,
      } as any)
      const res = await llama.pull({ spec })
      context.ui.toast.show({
        title: "llama.cpp",
        message: res.message,
        variant: res.ok ? "success" : "error",
        duration: 5000,
      } as any)
    }

    const openFitPicker = async (useCase?: string) => {
      context.ui.toast.show({
        title: "llmfit",
        message: `Scoring models for this GPU${useCase ? ` (${useCase})` : ""}…`,
        variant: "info",
        duration: 2000,
      } as any)
      const res = await llama.fit({ ...(useCase ? { useCase } : {}), limit: 15 })
      if (!res.ok) {
        context.ui.toast.show({
          title: "llmfit failed",
          message: res.error ?? "Could not run llmfit",
          variant: "error",
        } as any)
        return
      }
      const items = res.models as FitEntry[]
      if (items.length === 0) {
        context.ui.toast.show({ title: "llmfit", message: "No fitting models returned", variant: "info" } as any)
        return
      }
      const chosen = await context.ui.dialog.select({
        title: `llmfit recommendations${useCase ? ` (${useCase})` : ""} — enter to pull`,
        options: items.map((m) => {
          const shortName = m.name.includes("/") ? m.name.split("/")[1] : m.name
          const spec = m.ggufRepo ? `${m.ggufRepo}:${m.bestQuant}` : shortName
          return {
            title: `${shortName} (${m.bestQuant})`,
            value: spec,
            category: `${m.fitLabel} · ${m.runMode}`,
            description: `${m.params}${m.isMoe ? " MoE" : ""} · ${m.memoryRequiredGb.toFixed(1)}G · ~${Math.round(m.estimatedTps)} tok/s · score ${m.score.toFixed(0)}`,
          }
        }),
      })
      if (typeof chosen === "string" && chosen) {
        await runPull(chosen)
      }
    }

    const openManager = async () => {
      const res = await llama.list({ reload: true })
      if (!res.reachable) {
        const startNow = await context.ui.dialog.confirm({
          title: "llama.service is stopped",
          message: `Local LLM router (${res.url}) is off to save battery/VRAM. Start llama.service now?`,
          label: { confirm: "Start llama.service", cancel: "Keep off" },
        })
        if (!startNow) return
        const started = await llama.start({})
        await refreshCatalog()
        context.ui.toast.show({
          title: "llama.cpp",
          message: started.message,
          variant: started.ok ? "success" : "error",
          duration: 5000,
        } as any)
        if (!started.ok) return
        await openManager()
        return
      }
      void refreshCatalog()

      const models = (res.models as ModelEntry[]).toSorted((a, b) => {
        const order = (s: string) => (s === "loaded" || s === "loading" || s === "sleeping" ? 0 : s === "downloading" ? 1 : 2)
        return order(a.status) - order(b.status) || a.id.localeCompare(b.id)
      })

      const options: Array<{ title: string; value: string; description?: string; category?: string }> = models.map((m) => ({
        title: `${m.status === "loaded" ? "● " : m.status === "sleeping" ? "◐ " : m.status === "loading" || m.status === "downloading" ? "◌ " : "○ "}${m.id}`,
        value: `model:${m.id}`,
        category: statusCategory(m.status),
        description: `${m.status} · ${formatMem(m)}`,
      }))

      options.push(
        {
          title: "Pull model from Hugging Face…",
          value: "action:pull",
          category: "Actions",
          description: "Auto-picks quant for your GPU + pulls vision & draft sidecars",
        },
        {
          title: "Recommend models for this GPU (llmfit)…",
          value: "action:fit",
          category: "Actions",
          description: "Rank models by VRAM, bandwidth, and use case",
        },
        {
          title: "Unload all models (free VRAM)",
          value: "action:unload-all",
          category: "Actions",
        },
        {
          title: "Stop llama.service (off / save battery)",
          value: "action:stop-service",
          category: "Actions",
          description: "Stop the daemon and remove the llama provider until /llama start",
        },
        {
          title: "Update llama.cpp (`llama update`)",
          value: "action:update",
          category: "Actions",
          description: "Pull latest upstream binary and restart llama.service",
        },
      )

      const byId = new Map(models.map((m) => [m.id, m]))
      const picked = await context.ui.dialog.select({
        title: `Local models (${res.url})`,
        options,
        actions: [
          {
            bind: "ctrl+s",
            title: "Use in session",
            onTrigger: async (val) => {
              if (typeof val !== "string" || !val.startsWith("model:")) return
              const id = val.slice(6)
              const route: any = context.ui.router.current()
              if (route?.type !== "session" || !route.sessionID) {
                context.ui.toast.show({
                  title: "llama.cpp",
                  message: "Open a session first (or pick it in /models)",
                  variant: "info",
                } as any)
                return
              }
              const entry = byId.get(id)
              if (entry && entry.status === "unloaded") {
                await llama.load({ model: id })
              }
              await refreshCatalog()
              try {
                await (context.client as any).session.switchModel({
                  sessionID: route.sessionID,
                  model: { providerID: "llama", id },
                })
                context.ui.dialog.clear()
                context.ui.toast.show({
                  title: "llama.cpp",
                  message: `Switched session to llama/${id}`,
                  variant: "success",
                } as any)
              } catch (err: any) {
                context.ui.toast.show({
                  title: "llama.cpp",
                  message: `Switch failed: ${err?.message ?? String(err)} (try /reload then /models)`,
                  variant: "error",
                } as any)
              }
            },
          },
          {
            bind: "ctrl+u",
            title: "Unload",
            onTrigger: async (val) => {
              if (typeof val !== "string" || !val.startsWith("model:")) return
              const id = val.slice(6)
              const out = await llama.unload({ model: id })
              context.ui.toast.show({
                title: "llama.cpp",
                message: out.message,
                variant: out.ok ? "success" : "error",
              } as any)
              context.ui.dialog.clear()
            },
          },
          {
            bind: "ctrl+d",
            title: "Delete",
            onTrigger: async (val) => {
              if (typeof val !== "string" || !val.startsWith("model:")) return
              const id = val.slice(6)
              const entry = byId.get(id)
              if (!entry?.canRemove) {
                context.ui.toast.show({
                  title: "llama.cpp",
                  message: `${id} is in models-dir (remove the file manually from ~/.local/share/llama/models)`,
                  variant: "info",
                } as any)
                return
              }
              context.ui.dialog.clear()
              const ok = await context.ui.dialog.confirm({
                title: "Delete cached model?",
                message: `Remove ${id} from Hugging Face cache?`,
                label: { confirm: "Delete", cancel: "Keep" },
              })
              if (!ok) return
              const out = await llama.remove({ model: id })
              if (out.ok) refreshCatalog()
              context.ui.toast.show({
                title: "llama.cpp",
                message: out.message,
                variant: out.ok ? "success" : "error",
              } as any)
            },
          },
        ],
      })

      if (typeof picked !== "string") return

      if (picked.startsWith("model:")) {
        const id = picked.slice(6)
        const entry = byId.get(id)
        if (entry && (entry.status === "loaded" || entry.status === "loading" || entry.status === "sleeping")) {
          const out = await llama.unload({ model: id })
          context.ui.toast.show({ title: "llama.cpp", message: out.message, variant: out.ok ? "success" : "error" } as any)
        } else {
          const out = await llama.load({ model: id })
          refreshCatalog()
          context.ui.toast.show({ title: "llama.cpp", message: out.message, variant: out.ok ? "success" : "error" } as any)
        }
        return
      }

      if (picked === "action:pull") {
        const spec = await context.ui.dialog.prompt({
          title: "Pull local model (name or owner/repo[:QUANT])",
          placeholder: "e.g. qwen3.5-9b or ggml-org/gemma-4-e4b-it-GGUF:Q4_0",
        })
        if (typeof spec === "string" && spec.trim()) await runPull(spec.trim())
        return
      }

      if (picked === "action:fit") {
        const useCase = await context.ui.dialog.select({
          title: "Choose use case for llmfit",
          options: [
            { title: "All / General", value: "" },
            { title: "Coding", value: "coding" },
            { title: "Reasoning", value: "reasoning" },
            { title: "Chat", value: "chat" },
            { title: "Multimodal", value: "multimodal" },
          ],
        })
        if (typeof useCase === "string") await openFitPicker(useCase || undefined)
        return
      }

      if (picked === "action:unload-all") {
        const out = await llama.unload({})
        context.ui.toast.show({ title: "llama.cpp", message: out.message, variant: out.ok ? "success" : "error" } as any)
        return
      }

      if (picked === "action:stop-service") {
        const out = await llama.stop({})
        await refreshCatalog()
        context.ui.toast.show({ title: "llama.cpp", message: out.message, variant: out.ok ? "success" : "error" } as any)
        return
      }

      if (picked === "action:update") {
        context.ui.toast.show({ title: "llama.cpp", message: "Running llama update…", variant: "info", duration: 3000 } as any)
        const out = await llama.update({})
        context.ui.toast.show({ title: "llama.cpp", message: out.message, variant: out.ok ? "success" : "error", duration: 5000 } as any)
      }
    }

    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "dotagents.llama.manage",
          title: "Manage local llama.cpp models",
          group: "Local LLM",
          palette: true,
          slash: { name: "llama", aliases: ["local"], arguments: true },
          run: async (rawInput?: unknown) => {
            const input = typeof rawInput === "string" ? rawInput.trim() : ""
            if (!input) {
              await openManager()
              return
            }
            const [cmd, ...rest] = input.split(/\s+/)
            const arg = rest.join(" ").trim()
            if (cmd === "pull" || cmd === "add" || cmd === "download") {
              if (!arg) {
                const spec = await context.ui.dialog.prompt({
                  title: "Pull local model (name or owner/repo[:QUANT])",
                  placeholder: "e.g. ggml-org/gemma-4-e4b-it-GGUF:Q4_0",
                })
                if (typeof spec === "string" && spec.trim()) await runPull(spec.trim())
                return
              }
              await runPull(arg)
              return
            }
            if (cmd === "fit" || cmd === "recommend") {
              await openFitPicker(arg || undefined)
              return
            }
            if (cmd === "start") {
              const out = await llama.start({})
              await refreshCatalog()
              context.ui.toast.show({ title: "llama.cpp", message: out.message, variant: out.ok ? "success" : "error" } as any)
              return
            }
            if (cmd === "stop") {
              const out = await llama.stop({})
              await refreshCatalog()
              context.ui.toast.show({ title: "llama.cpp", message: out.message, variant: out.ok ? "success" : "error" } as any)
              return
            }
            if (cmd === "unload") {
              const out = await llama.unload(arg ? { model: arg } : {})
              context.ui.toast.show({ title: "llama.cpp", message: out.message, variant: out.ok ? "success" : "error" } as any)
              return
            }
            if (cmd === "update" || cmd === "upgrade") {
              context.ui.toast.show({ title: "llama.cpp", message: "Running llama update…", variant: "info" } as any)
              const out = await llama.update({})
              context.ui.toast.show({ title: "llama.cpp", message: out.message, variant: out.ok ? "success" : "error" } as any)
              return
            }
            // Treat anything else (e.g. `/llama owner/repo`) as a direct pull if it contains `/`, else open manager.
            if (input.includes("/")) {
              await runPull(input)
              return
            }
            await openManager()
          },
        },
      ],
    }))

    return () => {
      stopEvents()
    }
  },
})
