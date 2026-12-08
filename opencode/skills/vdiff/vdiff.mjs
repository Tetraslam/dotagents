#!/usr/bin/env node
// vdiff — extensible visual comparison & capture CLI.
// Compare images, videos, directories, or multi-scene JSON specs in one
// self-contained optical comparator HTML page (local or published to Zipline).
//
// Zero runtime dependencies. Node 24+.

import { execFileSync, spawn } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { basename, dirname, extname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { renderViewer } from "./viewer.mjs"

const MEDIA_MIME = {
  ".png": { mime: "image/png", kind: "image" },
  ".jpg": { mime: "image/jpeg", kind: "image" },
  ".jpeg": { mime: "image/jpeg", kind: "image" },
  ".webp": { mime: "image/webp", kind: "image" },
  ".gif": { mime: "image/gif", kind: "image" },
  ".svg": { mime: "image/svg+xml", kind: "image" },
  ".mp4": { mime: "video/mp4", kind: "video" },
  ".webm": { mime: "video/webm", kind: "video" },
}

const VALID_MODES = new Set(["swipe", "blink", "side", "diff"])

const USAGE = `vdiff — visual comparison & capture CLI

Compare:
  vdiff [opts] <before> <after>                     compare two files or two directories
  vdiff [opts] label1=file1 label2=file2 [...]      compare 2..N labeled variants
  vdiff [opts] --spec <file.json | ->               build from a multi-scene JSON spec

Capture (pluggable helpers):
  vdiff snap window <out.png> [--class <re> | --title <re> | --active]
  vdiff snap screen <out.png> [--output <name>]
  vdiff snap web <url> <out.png> [--viewport 1440x900] [--dark] [--wait 400] [--full]
  vdiff snap frames <video> <out.png> [--count 6] [--width 480]

Compare options:
  --title <text>        page title
  --subtitle <text>     optional subtitle
  --mode <m>            initial mode: swipe | blink | side | diff (default: swipe)
  --pin <spec>          add callout pin: [scene:]x,y:label[:note] (x,y in 0..1)
  --max-width <px>      downscale images wider than <px> before embedding (via magick)
  -o, --out <file>      output HTML path (default: /tmp/opencode/vdiff-<slug>.html)
  --publish [name]      upload standalone page to Zipline (/a/<name>) and print URL
  --open                open the HTML file or published URL
  --json                print machine-readable JSON result
`

export function mediaInfo(filePath) {
  const ext = extname(filePath).toLowerCase()
  return MEDIA_MIME[ext] ?? null
}

export function slugify(text) {
  return (
    String(text || "vdiff")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "vdiff"
  )
}

export function parsePin(raw) {
  // Format: [scene:]x,y:label[:note]
  const m = raw.match(/^(?:([^:,]+):)?([0-9]*\.?[0-9]+),([0-9]*\.?[0-9]+):([^:]+)(?::([\s\S]*))?$/)
  if (!m) throw new Error(`Invalid --pin format "${raw}". Expected [scene:]x,y:label[:note] with x,y in 0..1`)
  const x = Number(m[2])
  const y = Number(m[3])
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) {
    throw new Error(`Pin coordinates out of 0..1 range in "${raw}"`)
  }
  return { scene: m[1] || null, x, y, label: m[4].trim(), note: (m[5] || "").trim() }
}

export function parseLabeledArg(arg) {
  const eq = arg.indexOf("=")
  if (eq <= 0) return null
  const label = arg.slice(0, eq)
  const target = arg.slice(eq + 1)
  if (!target || label.includes("/")) return null
  return { label, path: target }
}

function encodeMedia(filePath, maxWidth) {
  const abs = resolve(filePath)
  if (!existsSync(abs)) throw new Error(`File not found: ${filePath}`)
  const info = mediaInfo(abs)
  if (!info) throw new Error(`Unsupported media type: ${filePath}`)

  let bytes = readFileSync(abs)
  let mime = info.mime

  if (maxWidth && info.kind === "image" && mime !== "image/svg+xml" && mime !== "image/gif") {
    const work = mkdtempSync(join(tmpdir(), "vdiff-scale-"))
    try {
      const scaled = join(work, "out" + extname(abs))
      execFileSync("magick", [abs, "-resize", `${maxWidth}x>`, scaled], { stdio: "pipe" })
      bytes = readFileSync(scaled)
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  }

  return {
    kind: info.kind,
    mime,
    bytes: bytes.length,
    src: `data:${mime};base64,${bytes.toString("base64")}`,
  }
}

export function buildSpecFromArgs(opts) {
  const { positionals, specPath, title, subtitle, mode, pins, maxWidth, cwd } = opts
  const baseDir = cwd || process.cwd()

  if (mode && !VALID_MODES.has(mode)) {
    throw new Error(`Unknown --mode "${mode}". Use one of: swipe, blink, side, diff`)
  }

  let spec
  if (specPath) {
    const raw = specPath === "-" ? readFileSync(0, "utf8") : readFileSync(resolve(baseDir, specPath), "utf8")
    const parsed = JSON.parse(raw)
    const specBase = specPath === "-" ? baseDir : dirname(resolve(baseDir, specPath))
    const rawScenes = Array.isArray(parsed.scenes) ? parsed.scenes : []
    if (!rawScenes.length) throw new Error("Spec must contain a non-empty `scenes` array")

    spec = {
      title: title || parsed.title || "vdiff",
      subtitle: subtitle ?? parsed.subtitle ?? "",
      mode: mode || parsed.mode || "swipe",
      scenes: rawScenes.map((sc, i) => {
        const variants = (sc.variants || []).map((v) => {
          const p = v.path ? resolve(specBase, v.path) : null
          const enc = v.src ? { kind: v.kind || "image", src: v.src, bytes: v.src.length } : encodeMedia(p, maxWidth)
          return { label: v.label || basename(p || "variant"), kind: enc.kind, src: enc.src }
        })
        if (variants.length < 2) throw new Error(`Scene "${sc.name || i}" needs at least 2 variants`)
        return {
          name: sc.name || `scene-${i + 1}`,
          note: sc.note || "",
          variants,
          pins: Array.isArray(sc.pins) ? sc.pins : [],
        }
      }),
    }
  } else {
    if (positionals.length < 2) {
      throw new Error("Provide at least two files/directories, labeled variants (a=foo.png b=bar.png), or --spec")
    }

    const labeled = positionals.map(parseLabeledArg)
    const allLabeled = labeled.every(Boolean)
    const entries = allLabeled
      ? labeled.map((x) => ({ label: x.label, path: resolve(baseDir, x.path) }))
      : positionals.map((p, i) => ({
          label: positionals.length === 2 ? (i === 0 ? "before" : "after") : basename(p, extname(p)),
          path: resolve(baseDir, p),
        }))

    const allDirs = entries.every((e) => existsSync(e.path) && statSync(e.path).isDirectory())
    const anyDir = entries.some((e) => existsSync(e.path) && statSync(e.path).isDirectory())
    if (anyDir && !allDirs) {
      throw new Error("Cannot mix files and directories as positional arguments")
    }

    if (allDirs) {
      // Match common media files across directories
      const perDir = entries.map((e) => {
        const files = new Map()
        for (const name of readdirSync(e.path).sort()) {
          const full = join(e.path, name)
          if (statSync(full).isFile() && mediaInfo(full)) files.set(name, full)
        }
        return { ...e, files }
      })
      const names = [...perDir[0].files.keys()].filter((name) => perDir.every((d) => d.files.has(name)))
      if (!names.length) throw new Error("No matching media filenames found across the supplied directories")
      spec = {
        title: title || `${basename(entries[0].path)} vs ${basename(entries[entries.length - 1].path)}`,
        subtitle: subtitle || `${names.length} matched scenes`,
        mode: mode || "swipe",
        scenes: names.map((name) => ({
          name: basename(name, extname(name)),
          note: "",
          variants: perDir.map((d) => {
            const enc = encodeMedia(d.files.get(name), maxWidth)
            return { label: d.label, kind: enc.kind, src: enc.src }
          }),
          pins: [],
        })),
      }
    } else {
      const variants = entries.map((e) => {
        const enc = encodeMedia(e.path, maxWidth)
        return { label: e.label, kind: enc.kind, src: enc.src }
      })
      spec = {
        title: title || `${basename(entries[0].path)} vs ${basename(entries[entries.length - 1].path)}`,
        subtitle: subtitle || "",
        mode: mode || "swipe",
        scenes: [
          {
            name: basename(entries[0].path, extname(entries[0].path)),
            note: "",
            variants,
            pins: [],
          },
        ],
      }
    }
  }

  for (const pin of pins || []) {
    const target = pin.scene
      ? spec.scenes.find((s) => s.name === pin.scene)
      : spec.scenes[0]
    if (!target) throw new Error(`Pin references unknown scene "${pin.scene}"`)
    target.pins.push({ x: pin.x, y: pin.y, label: pin.label, note: pin.note })
  }

  return spec
}

function readSecret(filePath) {
  return existsSync(filePath) ? readFileSync(filePath, "utf8").trim() : ""
}

async function publishToZipline(html, name) {
  const ocDir = join(homedir(), ".config/opencode")
  const origin = (process.env.ZIPLINE_URL || readSecret(join(ocDir, "zipline-url"))).replace(/\/+$/, "")
  const token = process.env.ZIPLINE_TOKEN || readSecret(join(ocDir, "zipline-token"))
  if (!origin || !token) {
    throw new Error("Missing Zipline config (set ZIPLINE_URL/ZIPLINE_TOKEN or ~/.config/opencode/zipline-{url,token})")
  }

  const form = new FormData()
  form.append("file", new Blob([html], { type: "text/html" }), `${name}.html`)
  const res = await fetch(`${origin}/api/upload`, {
    method: "POST",
    body: form,
    headers: {
      authorization: token,
      "x-zipline-filename": name,
      "x-zipline-deletes-at": "never",
    },
  })
  if (!res.ok) throw new Error(`Zipline upload failed: ${res.status} ${await res.text()}`)
  const data = await res.json()
  const file = data.files?.[0]
  if (!file?.name) throw new Error(`Unexpected Zipline response: ${JSON.stringify(data)}`)
  return `${origin}/a/${file.name}`
}

// --- Capture subcommands (`vdiff snap ...`) ---

function snapWindow(args) {
  let out = null
  let classRe = null
  let titleRe = null
  let active = false
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === "--class") classRe = args[++i]
    else if (a === "--title") titleRe = args[++i]
    else if (a === "--active") active = true
    else if (!out) out = a
    else throw new Error(`Unexpected argument: ${a}`)
  }
  if (!out) throw new Error("Usage: vdiff snap window <out.png> [--class <re> | --title <re> | --active]")

  let win
  if (active || (!classRe && !titleRe)) {
    win = JSON.parse(execFileSync("hyprctl", ["activewindow", "-j"], { encoding: "utf8" }))
  } else {
    const clients = JSON.parse(execFileSync("hyprctl", ["clients", "-j"], { encoding: "utf8" }))
    const cRe = classRe ? new RegExp(classRe, "i") : null
    const tRe = titleRe ? new RegExp(titleRe, "i") : null
    win = clients.find((c) => (!cRe || cRe.test(c.class || "")) && (!tRe || tRe.test(c.title || "")))
    if (!win) throw new Error(`No Hyprland window matching class=${classRe || "*"} title=${titleRe || "*"}`)
  }

  if (!win?.at || !win?.size || win.size[0] <= 0 || win.size[1] <= 0) {
    throw new Error("Target window has no valid geometry")
  }
  const geom = `${win.at[0]},${win.at[1]} ${win.size[0]}x${win.size[1]}`
  mkdirSync(dirname(resolve(out)), { recursive: true })
  execFileSync("grim", ["-g", geom, resolve(out)], { stdio: "inherit" })
  return resolve(out)
}

function snapScreen(args) {
  let out = null
  let output = null
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--output") output = args[++i]
    else if (!out) out = args[i]
    else throw new Error(`Unexpected argument: ${args[i]}`)
  }
  if (!out) throw new Error("Usage: vdiff snap screen <out.png> [--output <name>]")
  mkdirSync(dirname(resolve(out)), { recursive: true })
  const cmd = output ? ["-o", output, resolve(out)] : [resolve(out)]
  execFileSync("grim", cmd, { stdio: "inherit" })
  return resolve(out)
}

function resolveAgentBrowser() {
  try {
    execFileSync("agent-browser", ["--version"], { stdio: "pipe" })
    return "agent-browser"
  } catch {
    const installs = join(homedir(), ".local/share/mise/installs/node")
    if (existsSync(installs)) {
      for (const ver of readdirSync(installs).sort().reverse()) {
        const cand = join(installs, ver, "bin/agent-browser")
        if (existsSync(cand)) return cand
      }
    }
    return "agent-browser"
  }
}

function snapWeb(args) {
  let url = null
  let out = null
  let viewport = "1440x900"
  let dark = false
  let waitMs = 400
  let full = false
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === "--viewport") viewport = args[++i]
    else if (a === "--dark") dark = true
    else if (a === "--wait") waitMs = Number(args[++i])
    else if (a === "--full") full = true
    else if (!url) url = a
    else if (!out) out = a
    else throw new Error(`Unexpected argument: ${a}`)
  }
  if (!url || !out) {
    throw new Error("Usage: vdiff snap web <url> <out.png> [--viewport 1440x900] [--dark] [--wait 400] [--full]")
  }
  const [vw, vh] = viewport.split("x").map(Number)
  if (!vw || !vh) throw new Error(`Invalid --viewport "${viewport}", expected WxH`)

  const session = `vdiff-${process.pid}-${Date.now()}`
  const dest = resolve(out)
  mkdirSync(dirname(dest), { recursive: true })
  const dummy = join(tmpdir(), `${session}-first.png`)
  const abBin = resolveAgentBrowser()
  const ab = (...a) => execFileSync(abBin, ["--session", session, "--engine", "chrome", ...a], { stdio: "pipe" })

  try {
    ab("set", "viewport", String(vw), String(vh))
    if (dark) ab("set", "media", "dark")
    ab("open", url)
    if (waitMs > 0) ab("wait", String(waitMs))
    const shotArgs = full ? ["screenshot", "--full"] : ["screenshot"]
    // Double-shot workaround: headless Chrome's first frame after navigation can be stale.
    ab(...shotArgs, dummy)
    ab(...shotArgs, dest)
  } finally {
    rmSync(dummy, { force: true })
    try { ab("close") } catch {}
  }
  return dest
}

function snapFrames(args) {
  let video = null
  let out = null
  let count = 6
  let width = 480
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === "--count") count = Number(args[++i])
    else if (a === "--width") width = Number(args[++i])
    else if (!video) video = a
    else if (!out) out = a
    else throw new Error(`Unexpected argument: ${a}`)
  }
  if (!video || !out) throw new Error("Usage: vdiff snap frames <video> <out.png> [--count 6] [--width 480]")

  const durRaw = execFileSync(
    "ffprobe",
    ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", resolve(video)],
    { encoding: "utf8" },
  ).trim()
  const dur = Number(durRaw)
  if (!Number.isFinite(dur) || dur <= 0) throw new Error(`Could not probe duration of ${video}`)

  const fps = Math.max(0.01, count / dur)
  const cols = Math.min(count, 4)
  const rows = Math.ceil(count / cols)
  const dest = resolve(out)
  mkdirSync(dirname(dest), { recursive: true })
  execFileSync(
    "ffmpeg",
    [
      "-y",
      "-i",
      resolve(video),
      "-vf",
      `fps=${fps.toFixed(4)},scale=${width}:-1,tile=${cols}x${rows}:padding=4:margin=4:color=0x111110`,
      "-frames:v",
      "1",
      dest,
    ],
    { stdio: "pipe" },
  )
  return dest
}

function runSnap(args) {
  const kind = args[0]
  const rest = args.slice(1)
  if (kind === "window") return snapWindow(rest)
  if (kind === "screen") return snapScreen(rest)
  if (kind === "web") return snapWeb(rest)
  if (kind === "frames") return snapFrames(rest)
  throw new Error(`Unknown snap target "${kind || ""}". Use: window | screen | web | frames`)
}

export function parseCliArgs(argv) {
  const opts = {
    positionals: [],
    specPath: null,
    title: null,
    subtitle: null,
    mode: null,
    pins: [],
    maxWidth: null,
    out: null,
    publish: false,
    publishName: null,
    open: false,
    json: false,
    help: false,
  }

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === "-h" || a === "--help") opts.help = true
    else if (a === "--spec") opts.specPath = argv[++i]
    else if (a === "--title") opts.title = argv[++i]
    else if (a === "--subtitle") opts.subtitle = argv[++i]
    else if (a === "--mode") opts.mode = argv[++i]
    else if (a === "--pin") opts.pins.push(parsePin(argv[++i]))
    else if (a === "--max-width") opts.maxWidth = Number(argv[++i])
    else if (a === "-o" || a === "--out") opts.out = argv[++i]
    else if (a === "--open") opts.open = true
    else if (a === "--json") opts.json = true
    else if (a === "--publish") {
      opts.publish = true
      const next = argv[i + 1]
      if (next && !next.startsWith("-") && !existsSync(next) && !parseLabeledArg(next)) {
        opts.publishName = argv[++i]
      }
    } else if (a.startsWith("-")) {
      throw new Error(`Unknown option: ${a}`)
    } else {
      opts.positionals.push(a)
    }
  }
  return opts
}

async function main() {
  const argv = process.argv.slice(2)
  if (argv.length === 0 || argv[0] === "-h" || argv[0] === "--help") {
    process.stdout.write(USAGE)
    return
  }

  if (argv[0] === "snap") {
    const path = runSnap(argv.slice(1))
    console.log(path)
    return
  }

  const opts = parseCliArgs(argv)
  if (opts.help) {
    process.stdout.write(USAGE)
    return
  }

  const spec = buildSpecFromArgs(opts)
  const html = renderViewer(spec)
  const slug = slugify(opts.publishName || opts.title || spec.scenes[0]?.name || "diff")
  const outDir = "/tmp/opencode"
  mkdirSync(outDir, { recursive: true })
  const htmlPath = resolve(opts.out || join(outDir, `vdiff-${slug}-${Date.now().toString(36)}.html`))
  mkdirSync(dirname(htmlPath), { recursive: true })
  writeFileSync(htmlPath, html, "utf8")

  let url = null
  if (opts.publish) {
    const remoteName = opts.publishName ? slugify(opts.publishName) : `vdiff-${slug}-${Date.now().toString(36)}`
    url = await publishToZipline(html, remoteName)
  }

  if (opts.open) {
    const target = url || htmlPath
    const child = spawn("xdg-open", [target], { detached: true, stdio: "ignore" })
    child.unref()
  }

  if (opts.json) {
    console.log(JSON.stringify({ htmlPath, url, scenes: spec.scenes.length, bytes: Buffer.byteLength(html) }))
  } else if (url) {
    console.log(url)
  } else {
    console.log(htmlPath)
  }
}

const isEntry =
  Boolean(process.argv[1]) &&
  realpathSync(fileURLToPath(import.meta.url)) === realpathSync(resolve(process.argv[1]))
if (isEntry) {
  main().catch((err) => {
    console.error(`vdiff: ${err.message}`)
    process.exit(1)
  })
}
