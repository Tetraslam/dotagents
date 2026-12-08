import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { buildSpecFromArgs, parseCliArgs, parseLabeledArg, parsePin, slugify } from "./vdiff.mjs"
import { renderViewer } from "./viewer.mjs"

const HERE = dirname(fileURLToPath(import.meta.url))
const CLI = join(HERE, "vdiff.mjs")

// Minimal valid 1x1 PNGs (red and blue)
const PNG_RED = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
)
const PNG_BLUE = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPj/HwADBwIAMCbHYQAAAABJRU5ErkJggg==",
  "base64",
)

test("parsePin parses optional scene, coordinates, label, and note", () => {
  assert.deepEqual(parsePin("0.25,0.75:Header:shifted 4px"), {
    scene: null,
    x: 0.25,
    y: 0.75,
    label: "Header",
    note: "shifted 4px",
  })
  assert.deepEqual(parsePin("mobile:0.5,0.1:Nav"), {
    scene: "mobile",
    x: 0.5,
    y: 0.1,
    label: "Nav",
    note: "",
  })
  assert.throws(() => parsePin("1.5,0.2:Bad"), /out of 0\.\.1/)
  assert.throws(() => parsePin("garbage"), /Invalid --pin/)
})

test("parseLabeledArg distinguishes label=path from plain paths", () => {
  assert.deepEqual(parseLabeledArg("v1=shots/a.png"), { label: "v1", path: "shots/a.png" })
  assert.equal(parseLabeledArg("shots/a.png"), null)
  assert.equal(parseLabeledArg("a/b=c.png"), null)
})

test("slugify produces safe filenames", () => {
  assert.equal(slugify("Post: Dark Mode / v2!"), "post-dark-mode-v2")
  assert.equal(slugify("///"), "vdiff")
})

test("buildSpecFromArgs supports file pairs, labeled N-variants, directories, and JSON specs", () => {
  const work = mkdtempSync(join(tmpdir(), "vdiff-test-"))
  try {
    const a = join(work, "a.png")
    const b = join(work, "b.png")
    writeFileSync(a, PNG_RED)
    writeFileSync(b, PNG_BLUE)

    // 1. Two files + pin
    const s1 = buildSpecFromArgs({
      ...parseCliArgs(["--title", "Pair", "--pin", "0.5,0.5:Center:check", a, b]),
      cwd: work,
    })
    assert.equal(s1.title, "Pair")
    assert.equal(s1.scenes.length, 1)
    assert.deepEqual(
      s1.scenes[0].variants.map((v) => v.label),
      ["before", "after"],
    )
    assert.equal(s1.scenes[0].pins.length, 1)
    assert.match(s1.scenes[0].variants[0].src, /^data:image\/png;base64,/)

    // 2. Labeled 3-variant
    const s2 = buildSpecFromArgs({
      ...parseCliArgs([`stock=${a}`, `v1=${b}`, `v2=${a}`, "--mode", "side"]),
      cwd: work,
    })
    assert.equal(s2.mode, "side")
    assert.deepEqual(
      s2.scenes[0].variants.map((v) => v.label),
      ["stock", "v1", "v2"],
    )

    // 3. Directory pair matching common filenames
    const d1 = join(work, "before")
    const d2 = join(work, "after")
    mkdirSync(d1)
    mkdirSync(d2)
    writeFileSync(join(d1, "desktop.png"), PNG_RED)
    writeFileSync(join(d2, "desktop.png"), PNG_BLUE)
    writeFileSync(join(d1, "mobile.png"), PNG_RED)
    writeFileSync(join(d2, "mobile.png"), PNG_BLUE)
    writeFileSync(join(d1, "only-left.png"), PNG_RED)

    const s3 = buildSpecFromArgs({ ...parseCliArgs([d1, d2]), cwd: work })
    assert.deepEqual(
      s3.scenes.map((s) => s.name),
      ["desktop", "mobile"],
    )

    // 4. JSON spec with script-closing injection attempt
    const specFile = join(work, "spec.json")
    writeFileSync(
      specFile,
      JSON.stringify({
        title: "Test </script><img onerror=alert(1)>",
        scenes: [
          {
            name: "s1",
            note: "safe </script>",
            variants: [
              { label: "old", path: "./a.png" },
              { label: "new", path: "./b.png" },
            ],
          },
        ],
      }),
    )
    const s4 = buildSpecFromArgs({ ...parseCliArgs(["--spec", specFile]), cwd: work })
    const html = renderViewer(s4)
    assert.ok(!html.includes("safe </script>"), "JSON payload must escape </script>")
    assert.ok(html.includes("&lt;/script&gt;"), "title must be HTML-escaped")
    assert.ok(html.includes("vdiff-spec"))
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
})

test("CLI writes standalone HTML and emits JSON summary", () => {
  const work = mkdtempSync(join(tmpdir(), "vdiff-cli-"))
  try {
    const a = join(work, "old.png")
    const b = join(work, "new.png")
    const out = join(work, "out.html")
    writeFileSync(a, PNG_RED)
    writeFileSync(b, PNG_BLUE)
    const raw = execFileSync("node", [CLI, a, b, "-o", out, "--json"], { encoding: "utf8" })
    const res = JSON.parse(raw)
    assert.equal(res.htmlPath, out)
    assert.equal(res.scenes, 1)
    assert.equal(res.url, null)
    const html = readFileSync(out, "utf8")
    assert.ok(html.startsWith("<!doctype html>"))
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
})
