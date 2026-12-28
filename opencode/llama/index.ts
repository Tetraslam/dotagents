import { Model, Plugin, Provider } from "@opencode/plugin"
import { execFile } from "node:child_process"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { promisify } from "node:util"
import { Llama } from "./rpc"

// Server-side companion for a local llama.cpp router daemon (`llama service`).
// Exposes RPC methods used by tui.tsx (/llama) to list, load, unload, pull
// (always requesting vision + speculative draft sidecars and writing draft
// presets to models.ini), recommend fitting models via llmfit, and update
// llama.cpp in place.

const execFileAsync = promisify(execFile)

type Options = {
  url?: string
  presetPath?: string
  service?: string
}

const DEFAULT_SIDECARS = ["mmproj", "dspark", "dflash", "mtp", "eagle3"] as const
const TRUSTED_OWNERS = ["ggml-org", "unsloth", "bartowski", "lmstudio-community"] as const

// Quality-first order for automatic quant selection when the user omits :QUANT.
const QUANT_PREFERENCE = [
  "Q8_0",
  "UD-Q6_K_XL",
  "Q6_K_L",
  "Q6_K",
  "UD-Q5_K_XL",
  "Q5_K_M",
  "UD-Q4_K_XL",
  "Q4_K_M",
  "IQ4_NL",
  "Q4_0",
  "MXFP4",
  "IQ4_XS",
  "UD-Q3_K_XL",
  "Q3_K_M",
  "UD-Q2_K_XL",
  "Q2_K",
]

function expandHome(path: string): string {
  return path.startsWith("~/") ? join(homedir(), path.slice(2)) : path
}

async function readHfToken(): Promise<string | undefined> {
  if (process.env.HF_TOKEN) return process.env.HF_TOKEN.trim()
  const candidates = [
    process.env.HF_TOKEN_PATH,
    process.env.HF_HOME ? join(process.env.HF_HOME, "token") : undefined,
    join(homedir(), ".cache", "huggingface", "token"),
    join(homedir(), ".huggingface", "token"),
  ].filter((p): p is string => Boolean(p))
  for (const path of candidates) {
    try {
      const token = (await readFile(path, "utf8")).trim()
      if (token) return token
    } catch {}
  }
  return undefined
}

async function hfFetchJson(url: string): Promise<any> {
  const token = await readHfToken()
  const headers: Record<string, string> = { Accept: "application/json" }
  if (token) headers.Authorization = `Bearer ${token}`
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) })
  if (!res.ok) throw new Error(`Hugging Face ${res.status} for ${url}`)
  return res.json()
}

type HardwareBudget = { vramGb: number; ramGb: number }

async function detectHardware(): Promise<HardwareBudget> {
  try {
    const { stdout } = await execFileAsync("llmfit", ["system", "--json"], { timeout: 10_000 })
    const parsed = JSON.parse(stdout)
    const sys = parsed.system ?? parsed
    const vramGb = Number(sys.gpu_vram_gb ?? sys.total_gpu_vram_gb ?? sys.gpus?.[0]?.vram_gb ?? 0)
    const ramGb = Number(sys.total_ram_gb ?? 16)
    if (vramGb > 0 || ramGb > 0) return { vramGb, ramGb }
  } catch {}
  return { vramGb: 12, ramGb: 30 }
}

type TreeEntry = { path?: string; type?: string; size?: number; lfs?: { size?: number } }

function extractQuantTag(filename: string): string | null {
  const base = filename.split("/").pop() ?? filename
  if (!base.toLowerCase().endsWith(".gguf")) return null
  if (/^(mmproj|dspark|dflash|mtp|eagle3)[-_]/i.test(base)) return null
  // Strip shard suffix like -00001-of-00003.gguf and .gguf
  const stripped = base.replace(/-\d{5}-of-\d{5}\.gguf$/i, "").replace(/\.gguf$/i, "")
  const match = stripped.match(/[-_.]((?:UD-)?(?:I?Q\d+(?:_[A-Z0-9]+)*|BF16|F16|F32|MXFP4(?:_MOE)?))$/i)
  return match ? match[1].toUpperCase() : null
}

function detectSidecarKinds(entries: TreeEntry[]): string[] {
  const found = new Set<string>()
  for (const entry of entries) {
    const path = (entry.path ?? "").toLowerCase()
    if (!path.endsWith(".gguf")) continue
    const base = path.split("/").pop() ?? path
    if (base.startsWith("dspark-") || base.startsWith("dspark_")) found.add("dspark")
    else if (base.startsWith("dflash-") || base.startsWith("dflash_")) found.add("dflash")
    else if (base.startsWith("mtp-") || base.startsWith("mtp_")) found.add("mtp")
    else if (base.startsWith("eagle3-") || base.startsWith("eagle3_")) found.add("eagle3")
  }
  return [...found]
}

async function inspectRepo(repo: string): Promise<{ quants: Map<string, number>; draftSidecars: string[] }> {
  const entries: TreeEntry[] = await hfFetchJson(`https://huggingface.co/api/models/${repo}/tree/main?recursive=true`)
  const quants = new Map<string, number>()
  for (const entry of entries) {
    if (entry.type !== "file" || !entry.path) continue
    const tag = extractQuantTag(entry.path)
    if (!tag) continue
    const bytes = Number(entry.lfs?.size ?? entry.size ?? 0)
    quants.set(tag, (quants.get(tag) ?? 0) + bytes)
  }
  return { quants, draftSidecars: detectSidecarKinds(entries) }
}

function pickBestQuant(quants: Map<string, number>, hw: HardwareBudget): string | undefined {
  if (quants.size === 0) return undefined
  const vramBudgetBytes = Math.max(2, hw.vramGb - 1.8) * 1024 ** 3
  const hybridBudgetBytes = (hw.vramGb + hw.ramGb * 0.45) * 1024 ** 3

  const ranked = [...quants.entries()].sort(([a], [b]) => {
    const ia = QUANT_PREFERENCE.indexOf(a)
    const ib = QUANT_PREFERENCE.indexOf(b)
    if (ia !== -1 && ib !== -1) return ia - ib
    if (ia !== -1) return -1
    if (ib !== -1) return 1
    return a.localeCompare(b)
  })

  // First try highest quality that fits cleanly in VRAM.
  for (const [tag, bytes] of ranked) {
    if (bytes > 0 && bytes <= vramBudgetBytes) return tag
  }
  // Next allow MoE / hybrid CPU+GPU offload within VRAM + RAM budget, preferring Q4-class.
  const hybridOrder = ["UD-Q4_K_XL", "Q4_K_M", "Q4_0", "IQ4_NL", "MXFP4", "IQ4_XS", "UD-Q3_K_XL", "Q3_K_M", "UD-Q2_K_XL"]
  for (const preferred of hybridOrder) {
    const bytes = quants.get(preferred)
    if (bytes && bytes <= hybridBudgetBytes) return preferred
  }
  for (const [tag, bytes] of ranked) {
    if (bytes > 0 && bytes <= hybridBudgetBytes) return tag
  }
  return ranked[0]?.[0]
}

async function searchBestGgufRepo(query: string): Promise<string> {
  const cleaned = query.replace(/-(bnb-4bit|awq|gptq|int4|fp8|mlx).*$/i, "").trim()
  const searchUrl = `https://huggingface.co/api/models?search=${encodeURIComponent(cleaned)}&filter=gguf&sort=downloads&direction=-1&limit=25`
  const hits: Array<{ id?: string; downloads?: number }> = await hfFetchJson(searchUrl)
  const ranked = hits
    .filter((h): h is { id: string; downloads?: number } => Boolean(h.id && h.id.includes("/")))
    .sort((a, b) => {
      const ownerA = a.id.split("/")[0].toLowerCase()
      const ownerB = b.id.split("/")[0].toLowerCase()
      const rankA = TRUSTED_OWNERS.indexOf(ownerA as any)
      const rankB = TRUSTED_OWNERS.indexOf(ownerB as any)
      const scoreA = rankA === -1 ? 99 : rankA
      const scoreB = rankB === -1 ? 99 : rankB
      if (scoreA !== scoreB) return scoreA - scoreB
      return (b.downloads ?? 0) - (a.downloads ?? 0)
    })
  if (ranked.length === 0) throw new Error(`No GGUF repos found on Hugging Face for "${cleaned}"`)
  return ranked[0].id
}

async function resolveSpec(spec: string): Promise<{ model: string; repo: string; draftSidecars: string[] }> {
  const trimmed = spec.trim()
  if (!trimmed) throw new Error("Model name or Hugging Face repo is required")

  let repo = trimmed
  let explicitQuant: string | undefined

  if (trimmed.includes("/")) {
    const colon = trimmed.indexOf(":")
    if (colon !== -1) {
      repo = trimmed.slice(0, colon)
      explicitQuant = trimmed.slice(colon + 1)
    }
  } else {
    repo = await searchBestGgufRepo(trimmed)
  }

  let draftSidecars: string[] = []
  let quant = explicitQuant
  try {
    let info = await inspectRepo(repo)
    // If the user passed a base safetensors repo (no .gguf files inside), find its best GGUF conversion.
    if (info.quants.size === 0 && trimmed.includes("/")) {
      const fallbackRepo = await searchBestGgufRepo(repo.split("/")[1] ?? repo)
      repo = fallbackRepo
      info = await inspectRepo(repo)
    }
    draftSidecars = info.draftSidecars
    if (!quant) {
      const hw = await detectHardware()
      quant = pickBestQuant(info.quants, hw)
    }
  } catch {
    // Fall back to letting llama.cpp pick its default quant if tree inspection fails.
  }

  const model = quant ? `${repo}:${quant}` : repo
  return { model, repo, draftSidecars }
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

async function upsertDraftPreset(presetPath: string, modelId: string, draftRepo: string): Promise<void> {
  let content = ""
  try {
    content = await readFile(presetPath, "utf8")
  } catch {
    await mkdir(dirname(presetPath), { recursive: true })
    content = "version = 1\n"
  }

  const header = `[${modelId}]`
  const block = `${header}\nhf-repo = ${modelId}\nhf-repo-draft = ${draftRepo}\n`
  const sectionRe = new RegExp(`(^|\\n)${escapeRegExp(header)}\\n[\\s\\S]*?(?=\\n\\[[^\\]]+\\]|$)`)

  if (sectionRe.test(content)) {
    const existing = content.match(sectionRe)?.[0] ?? ""
    if (/^\s*hf-repo-draft\s*=/m.test(existing)) return
    const updated = existing.trimEnd() + `\nhf-repo-draft = ${draftRepo}\n`
    content = content.replace(sectionRe, updated)
  } else {
    content = content.trimEnd() + `\n\n${block}`
  }
  await writeFile(presetPath, content.endsWith("\n") ? content : content + "\n", "utf8")
}

async function removePresetSection(presetPath: string, modelId: string): Promise<void> {
  let content = ""
  try {
    content = await readFile(presetPath, "utf8")
  } catch {
    return
  }
  const header = `[${modelId}]`
  const sectionRe = new RegExp(`\\n*${escapeRegExp(header)}\\n[\\s\\S]*?(?=\\n\\[[^\\]]+\\]|$)`)
  if (!sectionRe.test(content)) return
  const next = content.replace(sectionRe, "").trimEnd() + "\n"
  await writeFile(presetPath, next, "utf8")
}

function summarizeMemory(entry: any): { cudaMiB: number; hostMiB: number } {
  const mem = entry.memory?.effective ?? entry.memory?.max ?? entry.memory?.min
  const devices: any[] = Array.isArray(mem?.devices) ? mem.devices : []
  let cudaBytes = 0
  let hostBytes = 0
  for (const dev of devices) {
    const used = Number(dev.model ?? 0) + Number(dev.context ?? 0) + Number(dev.compute ?? 0)
    if (dev.kind === "device") cudaBytes += used
    else hostBytes += used
  }
  return {
    cudaMiB: Math.round(cudaBytes / 1048576),
    hostMiB: Math.round(hostBytes / 1048576),
  }
}

export default Plugin.define({
  id: "dotagents.llama",
  async setup(ctx) {
    const options = (ctx.options ?? {}) as Options
    const baseUrl = (options.url ?? process.env.LLAMA_BASE_URL ?? "http://127.0.0.1:9931").replace(/\/+$/, "")
    const presetPath = expandHome(options.presetPath ?? "~/.config/llama/models.ini")
    const service = options.service ?? "llama.service"
    const activePulls = new Set<string>()
    let sseAbort: AbortController | undefined
    const providerID = Provider.ID.make("llama")
    let liveModels: Array<Awaited<ReturnType<typeof fetchModels>>[number]> = []

    const syncProvider = async (reload = false) => {
      try {
        // Strictly read-only HTTP probe: never starts llama.service on its own.
        const url = reload ? `${baseUrl}/models?reload=1` : `${baseUrl}/models`
        const res = await fetch(url, { signal: AbortSignal.timeout(1_000) })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const body: any = await res.json()
        const rows: any[] = Array.isArray(body?.data) ? body.data : []
        liveModels = rows.map((entry) => {
          const mem = summarizeMemory(entry)
          const args: string[] = Array.isArray(entry.status?.args) ? entry.status.args : []
          const presetStr = String(entry.status?.preset ?? "")
          const hasDraft =
            args.some((a) => a.includes("draft") || a === "-md" || a === "-hfd") ||
            /hf-repo-draft|model-draft|spec-type/.test(presetStr)
          return {
            id: String(entry.id ?? ""),
            status: String(entry.status?.value ?? "unknown"),
            source: String(entry.source ?? "unknown"),
            contextLength: Number(entry.context_length ?? 0),
            cudaMiB: mem.cudaMiB,
            hostMiB: mem.hostMiB,
            modalities: Array.isArray(entry.architecture?.input_modalities)
              ? entry.architecture.input_modalities.map(String)
              : ["text"],
            hasDraft,
            canRemove: Boolean(entry.can_remove),
          }
        })
      } catch {
        liveModels = []
      }
      await ctx.provider.reload().catch(() => {})
    }

    await ctx.provider.transform((editor) => {
      if (liveModels.length === 0) return
      const models = liveModels
        .filter((m) => Boolean(m.id))
        .map((m) => {
          const base = Model.Info.default(providerID, Model.ID.make(m.id))
          return {
            ...base,
            name: m.id,
            capabilities: {
              ...base.capabilities,
              tools: true,
              input: m.modalities.includes("image") ? (["text", "image"] as const) : (["text"] as const),
              output: ["text"] as const,
            },
            limit: {
              ...base.limit,
              context: m.contextLength > 0 ? m.contextLength : base.limit.context,
            },
          }
        })
      editor.add({
        info: {
          ...Provider.Info.empty(providerID),
          name: "Local (llama.cpp)",
          activation: "enabled",
          package: "@opencode/ai/providers/openai-compatible",
          settings: {
            baseURL: `${baseUrl}/v1`,
            apiKey: "no-key",
            headerTimeout: 600_000,
            chunkTimeout: 300_000,
          },
        } as any,
        models: models as any,
      })
    })

    // Probe once at startup; if llama.service is stopped, liveModels stays empty and nothing polls.
    await syncProvider(false)

    const fetchModels = async (reload = false) => {
      const url = reload ? `${baseUrl}/models?reload=1` : `${baseUrl}/models`
      const res = await fetch(url, { signal: AbortSignal.timeout(5_000) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const body: any = await res.json()
      const rows: any[] = Array.isArray(body?.data) ? body.data : []
      return rows.map((entry) => {
        const mem = summarizeMemory(entry)
        const args: string[] = Array.isArray(entry.status?.args) ? entry.status.args : []
        const presetStr = String(entry.status?.preset ?? "")
        const hasDraft =
          args.some((a) => a.includes("draft") || a === "-md" || a === "-hfd") ||
          /hf-repo-draft|model-draft|spec-type/.test(presetStr)
        return {
          id: String(entry.id ?? ""),
          status: String(entry.status?.value ?? "unknown"),
          source: String(entry.source ?? "unknown"),
          contextLength: Number(entry.context_length ?? 0),
          cudaMiB: mem.cudaMiB,
          hostMiB: mem.hostMiB,
          modalities: Array.isArray(entry.architecture?.input_modalities)
            ? entry.architecture.input_modalities.map(String)
            : ["text"],
          hasDraft,
          canRemove: Boolean(entry.can_remove),
        }
      })
    }

    const rpc = await ctx.rpc.register(Llama, {
      list: async (input: any) => {
        try {
          const models = await fetchModels(Boolean(input?.reload))
          liveModels = models
          await ctx.provider.reload().catch(() => {})
          return { reachable: true, url: baseUrl, models }
        } catch (err: any) {
          if (liveModels.length > 0) {
            liveModels = []
            await ctx.provider.reload().catch(() => {})
          }
          return {
            reachable: false,
            url: baseUrl,
            models: [],
            error: err?.message ?? String(err),
          }
        }
      },

      start: async () => {
        try {
          await execFileAsync("systemctl", ["--user", "start", service], { timeout: 15_000 })
          // Wait briefly for the router to bind its port
          for (let i = 0; i < 15; i++) {
            await syncProvider(false)
            if (liveModels.length > 0) {
              return { ok: true, message: `Started ${service} (${liveModels.length} models available in /models)` }
            }
            await new Promise((r) => setTimeout(r, 400))
          }
          return { ok: true, message: `Started ${service} (still warming up; run /llama to check)` }
        } catch (err: any) {
          return { ok: false, message: err?.message ?? String(err) }
        }
      },

      stop: async () => {
        try {
          sseAbort?.abort()
          sseAbort = undefined
          await execFileAsync("systemctl", ["--user", "stop", service], { timeout: 15_000 })
          liveModels = []
          await ctx.provider.reload().catch(() => {})
          return { ok: true, message: `Stopped ${service} and removed llama provider (GPU/battery idle)` }
        } catch (err: any) {
          return { ok: false, message: err?.message ?? String(err) }
        }
      },

      load: async (input: any) => {
        const model = String(input.model)
        try {
          const res = await fetch(`${baseUrl}/models/load`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ model }),
            signal: AbortSignal.timeout(15_000),
          })
          const body: any = await res.json().catch(() => ({}))
          if (!res.ok) {
            return { ok: false, message: body?.error?.message ?? `Load failed (${res.status})` }
          }
          return { ok: true, message: `Loading ${model}` }
        } catch (err: any) {
          return { ok: false, message: err?.message ?? String(err) }
        }
      },

      unload: async (input: any) => {
        try {
          const target = input?.model ? [String(input.model)] : []
          if (target.length === 0) {
            const all = await fetchModels(false)
            for (const item of all) {
              if (item.status === "loaded" || item.status === "loading" || item.status === "sleeping") {
                target.push(item.id)
              }
            }
          }
          if (target.length === 0) {
            return { ok: true, unloaded: [], message: "No models currently loaded" }
          }
          const unloaded: string[] = []
          for (const id of target) {
            const res = await fetch(`${baseUrl}/models/unload`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ model: id }),
              signal: AbortSignal.timeout(15_000),
            })
            if (res.ok) unloaded.push(id)
          }
          return {
            ok: unloaded.length > 0,
            unloaded,
            message: unloaded.length > 0 ? `Unloaded ${unloaded.join(", ")}` : "Failed to unload model",
          }
        } catch (err: any) {
          return { ok: false, unloaded: [], message: err?.message ?? String(err) }
        }
      },

      pull: async (input: any) => {
        try {
          const resolved = await resolveSpec(String(input.spec))
          const res = await fetch(`${baseUrl}/models`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              model: resolved.model,
              sidecars: [...DEFAULT_SIDECARS],
            }),
            signal: AbortSignal.timeout(30_000),
          })
          const body: any = await res.json().catch(() => ({}))
          if (!res.ok) {
            return {
              ok: false,
              model: resolved.model,
              draftSidecars: resolved.draftSidecars,
              message: body?.error?.message ?? `Download rejected (${res.status})`,
            }
          }

          if (resolved.draftSidecars.length > 0) {
            await upsertDraftPreset(presetPath, resolved.model, resolved.repo).catch(() => {})
          }

          activePulls.add(resolved.model)
          ensureSseWatcher()

          const draftNote =
            resolved.draftSidecars.length > 0
              ? ` (+ ${resolved.draftSidecars.join("/")} draft sidecar)`
              : ""
          return {
            ok: true,
            model: resolved.model,
            draftSidecars: resolved.draftSidecars,
            message: `Downloading ${resolved.model}${draftNote}`,
          }
        } catch (err: any) {
          return {
            ok: false,
            model: String(input.spec ?? ""),
            draftSidecars: [],
            message: err?.message ?? String(err),
          }
        }
      },

      remove: async (input: any) => {
        const model = String(input.model)
        try {
          const res = await fetch(`${baseUrl}/models`, {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ model }),
            signal: AbortSignal.timeout(15_000),
          })
          const body: any = await res.json().catch(() => ({}))
          if (!res.ok) {
            return { ok: false, message: body?.error?.message ?? `Remove failed (${res.status})` }
          }
          await removePresetSection(presetPath, model).catch(() => {})
          await fetchModels(true).catch(() => {})
          return { ok: true, message: `Removed ${model}` }
        } catch (err: any) {
          return { ok: false, message: err?.message ?? String(err) }
        }
      },

      fit: async (input: any) => {
        const limit = Number(input?.limit ?? 12)
        const args = ["recommend", "--json", "--force-runtime", "llamacpp", "--limit", "150"]
        if (input?.useCase) args.push("--use-case", String(input.useCase))
        const majorLabs = new Set([
          "qwen",
          "google",
          "deepseek-ai",
          "mistralai",
          "openai",
          "meta-llama",
          "liquidai",
          "zai-org",
          "nvidia",
          "moonshotai",
          "minimaxai",
          "allenai",
          "microsoft",
          "ibm-granite",
          "nousresearch",
          "unsloth",
          "ggml-org",
          "xiaomi",
          "stepfun-ai",
          "thinkingmachines",
        ])
        try {
          const { stdout } = await execFileAsync("llmfit", args, { timeout: 20_000 })
          const parsed = JSON.parse(stdout)
          const rows: any[] = Array.isArray(parsed?.models) ? parsed.models : []
          const filtered = rows.filter((m) => {
            const fmt = String(m.format ?? "").toLowerCase()
            const name = String(m.name ?? "")
            if (fmt && fmt !== "gguf") return false
            if (/-(bnb-4bit|awq|gptq|mlx|fp8|exl2)/i.test(name)) return false
            return true
          })
          filtered.sort((a, b) => {
            const aMajor = majorLabs.has(String(a.provider ?? "").toLowerCase()) ? 1 : 0
            const bMajor = majorLabs.has(String(b.provider ?? "").toLowerCase()) ? 1 : 0
            const aHasGguf = Array.isArray(a.gguf_sources) && a.gguf_sources.length > 0 ? 1 : 0
            const bHasGguf = Array.isArray(b.gguf_sources) && b.gguf_sources.length > 0 ? 1 : 0
            const scoreA = Number(a.score ?? 0) + aMajor * 12 + aHasGguf * 4
            const scoreB = Number(b.score ?? 0) + bMajor * 12 + bHasGguf * 4
            return scoreB - scoreA
          })
          const models = filtered.slice(0, limit).map((m) => {
            const sources: any[] = Array.isArray(m.gguf_sources) ? m.gguf_sources : []
            const ggufRepo =
              typeof sources[0] === "string"
                ? sources[0]
                : String(sources[0]?.repo ?? sources[0]?.id ?? "")
            return {
              name: String(m.name ?? ""),
              bestQuant: String(m.best_quant ?? m.quantization ?? "Q4_K_M"),
              fitLabel: String(m.fit_label ?? m.fit_level ?? ""),
              runMode: String(m.run_mode_label ?? m.run_mode ?? ""),
              estimatedTps: Number(m.estimated_tps ?? 0),
              memoryRequiredGb: Number(m.memory_required_gb ?? 0),
              score: Number(m.score ?? 0),
              category: String(m.category ?? ""),
              isMoe: Boolean(m.is_moe),
              params: String(m.parameter_count ?? ""),
              ggufRepo,
            }
          })
          return { ok: true, models }
        } catch (err: any) {
          return { ok: false, models: [], error: err?.message ?? String(err) }
        }
      },

      update: async () => {
        try {
          const before = await execFileAsync("llama", ["--version"], { timeout: 5_000 })
            .then((r) => r.stdout.split("\n")[0]?.trim() ?? "")
            .catch(() => "")
          await execFileAsync("llama", ["update"], { timeout: 180_000 })
          await execFileAsync("systemctl", ["--user", "restart", service], { timeout: 15_000 }).catch(() => {})
          const after = await execFileAsync("llama", ["--version"], { timeout: 5_000 })
            .then((r) => r.stdout.split("\n")[0]?.trim() ?? "")
            .catch(() => "")
          const msg = before && after && before !== after ? `Updated llama: ${before} → ${after}` : `llama up to date (${after || before})`
          return { ok: true, message: msg }
        } catch (err: any) {
          return { ok: false, message: err?.message ?? String(err) }
        }
      },
    } as any)

    function ensureSseWatcher() {
      if (sseAbort) return
      sseAbort = new AbortController()
      const signal = sseAbort.signal
      void (async () => {
        try {
          const res = await fetch(`${baseUrl}/models/sse`, { signal })
          if (!res.ok || !res.body) return
          const reader = res.body.getReader()
          const decoder = new TextDecoder()
          let buf = ""
          while (!signal.aborted && activePulls.size > 0) {
            const { value, done } = await reader.read()
            if (done) break
            buf += decoder.decode(value, { stream: true })
            let idx: number
            while ((idx = buf.indexOf("\n\n")) !== -1) {
              const chunk = buf.slice(0, idx)
              buf = buf.slice(idx + 2)
              const line = chunk.split("\n").find((l) => l.startsWith("data:"))
              if (!line) continue
              let ev: any
              try {
                ev = JSON.parse(line.slice(5).trim())
              } catch {
                continue
              }
              const model = String(ev.model ?? "")
              const kind = String(ev.event ?? ev.data?.result ?? "")
              if (kind === "download_finished" || ev.data?.status === "downloaded") {
                activePulls.delete(model)
                await fetchModels(true).catch(() => {})
                await rpc.events
                  .emit("pull_event", { model, state: "finished", message: `Downloaded ${model} — ready in /models` })
                  .catch(() => {})
              } else if (kind === "download_failed" || ev.data?.status === "download_failed") {
                activePulls.delete(model)
                const stopped = ev.data?.stopped === true
                await rpc.events
                  .emit("pull_event", {
                    model,
                    state: "failed",
                    message: stopped ? `Cancelled download of ${model}` : `Download failed for ${model}`,
                  })
                  .catch(() => {})
              }
            }
          }
        } catch {
          // Watcher exits quietly on abort or disconnect.
        } finally {
          sseAbort = undefined
        }
      })()
    }

    return () => {
      sseAbort?.abort()
      sseAbort = undefined
    }
  },
})
