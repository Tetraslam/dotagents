// Self-contained single-file HTML viewer for vdiff.
// Designed as an optical comparator (Braun functionalism / darkroom loupe):
// full-bleed media stage, crisp 1px hairlines, zero CDN dependencies,
// compatible with Zipline's `sandbox allow-scripts` CSP and offline viewing.

const escapeHtml = (text) =>
  String(text).replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch])

const safeJson = (value) => JSON.stringify(value).replace(/<\//g, "<\\/").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029")

export function renderViewer(spec) {
  const title = escapeHtml(spec.title || "vdiff")
  const payload = safeJson(spec)

  return `<!doctype html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
:root {
  --bg: #111110;
  --surface: #191917;
  --surface-2: #222220;
  --border: #2b2b28;
  --border-strong: #3b3b36;
  --text: #ecebe7;
  --muted: #93928a;
  --subtle: #66655e;
  --accent: #e05a2b;
  --accent-soft: rgba(224, 90, 43, 0.16);
  --stage-dark: #0b0b0a;
  --stage-light: #efeee9;
  --mono: ui-monospace, "Commit Mono", "FiraCode Nerd Font", "SFMono-Regular", Menlo, Consolas, monospace;
  --sans: Inter, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  --ease: cubic-bezier(0.2, 0.8, 0.2, 1);
  --bar-h: 44px;
  --foot-h: 34px;
}

html[data-theme="light"] {
  --bg: #f3f2ee;
  --surface: #fbfaf7;
  --surface-2: #eae8e1;
  --border: #dedcd4;
  --border-strong: #c7c4b9;
  --text: #191917;
  --muted: #626058;
  --subtle: #8f8c82;
  --accent: #cc481b;
  --accent-soft: rgba(204, 72, 27, 0.12);
}

*, *::before, *::after { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  height: 100%;
  overflow: hidden;
  background: var(--bg);
  color: var(--text);
  font: 13px/1.4 var(--sans);
  -webkit-font-smoothing: antialiased;
  user-select: none;
}

button, select, input {
  font: inherit;
  color: inherit;
}

.app {
  display: grid;
  grid-template-rows: var(--bar-h) 1fr var(--foot-h);
  height: 100vh;
  width: 100vw;
}

/* Top instrument strip */
.topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 0 12px;
  background: var(--surface);
  border-bottom: 1px solid var(--border);
  min-width: 0;
  z-index: 20;
}

.brand {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
  flex-shrink: 1;
}

.brand-mark {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--accent);
  flex-shrink: 0;
  align-self: center;
}

.brand-title {
  font-weight: 600;
  letter-spacing: -0.01em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.brand-sub {
  color: var(--muted);
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.controls {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.seg {
  display: inline-flex;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 2px;
  gap: 1px;
}

.seg button, .btn {
  appearance: none;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 4px;
  padding: 4px 8px;
  font-size: 12px;
  color: var(--muted);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  transition: background 120ms var(--ease), color 120ms var(--ease), border-color 120ms var(--ease);
  white-space: nowrap;
}

.seg button:hover, .btn:hover {
  color: var(--text);
  background: var(--surface-2);
}

.seg button.active {
  color: var(--text);
  background: var(--surface-2);
  border-color: var(--border-strong);
}

.btn {
  border-color: var(--border);
  background: var(--bg);
}

.btn.active {
  color: var(--text);
  border-color: var(--accent);
  background: var(--accent-soft);
}

.btn:focus-visible, .seg button:focus-visible, select:focus-visible {
  outline: 1.5px solid var(--accent);
  outline-offset: 1px;
}

.kbd {
  font: 10px/1 var(--mono);
  color: var(--subtle);
  padding: 2px 4px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--surface);
}

.sep {
  width: 1px;
  height: 18px;
  background: var(--border);
  margin: 0 2px;
}

select.picker {
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 5px;
  padding: 3px 6px;
  font-size: 12px;
  color: var(--text);
  cursor: pointer;
}

/* Main area: optional scene rail + stage */
.workspace {
  display: grid;
  grid-template-columns: auto 1fr;
  min-height: 0;
  min-width: 0;
  position: relative;
}

.rail {
  width: 210px;
  background: var(--surface);
  border-right: 1px solid var(--border);
  overflow-y: auto;
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.rail.hidden { display: none; }

.rail-head {
  font: 10px/1.2 var(--mono);
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--subtle);
  padding: 4px 6px 6px;
  display: flex;
  justify-content: space-between;
}

.scene-btn {
  width: 100%;
  text-align: left;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 5px;
  padding: 6px 8px;
  cursor: pointer;
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 4px 8px;
  align-items: center;
  color: var(--muted);
  transition: background 120ms var(--ease), color 120ms var(--ease);
}

.scene-btn:hover { background: var(--surface-2); color: var(--text); }
.scene-btn.active {
  background: var(--surface-2);
  border-color: var(--border-strong);
  color: var(--text);
}

.scene-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
}

.scene-pct {
  font: 11px/1 var(--mono);
  font-variant-numeric: tabular-nums;
  color: var(--subtle);
}

.scene-pct.hot { color: var(--accent); }

/* Stage */
.stage-wrap {
  position: relative;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
  touch-action: none;
}

.stage-wrap[data-backdrop="dark"] { background: var(--stage-dark); }
.stage-wrap[data-backdrop="light"] { background: var(--stage-light); }
.stage-wrap[data-backdrop="checker"] {
  background-color: #1f1f1d;
  background-image:
    linear-gradient(45deg, #2b2b28 25%, transparent 25%),
    linear-gradient(-45deg, #2b2b28 25%, transparent 25%),
    linear-gradient(45deg, transparent 75%, #2b2b28 75%),
    linear-gradient(-45deg, transparent 75%, #2b2b28 75%);
  background-size: 16px 16px;
  background-position: 0 0, 0 8px, 8px -8px, -8px 0;
}

.viewport {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
}

.canvas-frame {
  position: relative;
  transform-origin: center center;
  will-change: transform;
  box-shadow: 0 12px 44px rgba(0, 0, 0, 0.38), 0 0 0 1px rgba(128, 128, 120, 0.22);
}

.layer {
  position: absolute;
  inset: 0;
  overflow: hidden;
}

.layer img, .layer video, .layer canvas {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
  image-rendering: auto;
  pointer-events: none;
}

.canvas-frame.pixelated img,
.canvas-frame.pixelated canvas {
  image-rendering: pixelated;
}

/* Swipe divider */
.divider {
  position: absolute;
  z-index: 8;
  pointer-events: none;
}

.divider.vertical {
  top: 0;
  bottom: 0;
  width: 1px;
  background: var(--accent);
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.45);
  transform: translateX(-0.5px);
}

.divider.horizontal {
  left: 0;
  right: 0;
  height: 1px;
  background: var(--accent);
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.45);
  transform: translateY(-0.5px);
}

.divider-knob {
  position: absolute;
  width: 26px;
  height: 26px;
  border-radius: 50%;
  background: var(--surface);
  border: 1.5px solid var(--accent);
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.45);
  display: grid;
  place-items: center;
  color: var(--text);
  font: 11px/1 var(--mono);
  transform: translate(-50%, -50%);
}

.divider.vertical .divider-knob { left: 50%; top: 50%; }
.divider.horizontal .divider-knob { left: 50%; top: 50%; }

/* Floating variant tags inside stage */
.corner-tag {
  position: absolute;
  z-index: 12;
  padding: 3px 7px;
  border-radius: 4px;
  background: rgba(17, 17, 16, 0.78);
  backdrop-filter: blur(6px);
  color: #f3f2ee;
  border: 1px solid rgba(255, 255, 255, 0.12);
  font: 11px/1.2 var(--mono);
  pointer-events: none;
  transition: opacity 150ms var(--ease);
}

.stage-wrap.dragging .corner-tag { opacity: 0.28; }
.corner-tag.a { top: 10px; left: 10px; }
.corner-tag.b { top: 10px; right: 10px; }
.corner-tag.blink-pill {
  top: 10px;
  left: 50%;
  transform: translateX(-50%);
  border-color: var(--accent);
}

/* Side-by-side grid */
.side-grid {
  width: 100%;
  height: 100%;
  display: grid;
  gap: 8px;
  padding: 10px;
  min-height: 0;
  min-width: 0;
}

.side-cell {
  position: relative;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 6px;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 0;
  min-width: 0;
}

.side-cell-inner {
  position: relative;
  transform-origin: center center;
  will-change: transform;
}

.side-cell-inner img, .side-cell-inner video {
  display: block;
  max-width: 100%;
  max-height: 100%;
  width: 100%;
  height: 100%;
  object-fit: contain;
  pointer-events: none;
}

.side-label {
  position: absolute;
  top: 8px;
  left: 8px;
  z-index: 6;
  padding: 3px 7px;
  border-radius: 4px;
  background: rgba(17, 17, 16, 0.78);
  color: #f3f2ee;
  border: 1px solid rgba(255, 255, 255, 0.12);
  font: 11px/1.2 var(--mono);
}

/* Callout pins */
.pins-layer {
  position: absolute;
  inset: 0;
  z-index: 10;
  pointer-events: none;
}

.pin {
  position: absolute;
  transform: translate(-50%, -50%);
  pointer-events: auto;
  cursor: pointer;
}

.pin-dot {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: var(--accent);
  color: #fff;
  font: 600 10px/1 var(--mono);
  display: grid;
  place-items: center;
  border: 1.5px solid #fff;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.5);
}

.pin-tip {
  position: absolute;
  left: 14px;
  top: -6px;
  min-width: 160px;
  max-width: 260px;
  padding: 7px 9px;
  border-radius: 6px;
  background: rgba(20, 20, 18, 0.94);
  color: #f3f2ee;
  border: 1px solid rgba(255, 255, 255, 0.14);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
  font-size: 12px;
  line-height: 1.35;
  display: none;
  z-index: 25;
  user-select: text;
}

.pin:hover .pin-tip, .pin.open .pin-tip { display: block; }
.pin-tip strong { display: block; font-size: 11px; font-family: var(--mono); color: #ffb299; margin-bottom: 2px; }

/* Loupe */
.loupe {
  position: fixed;
  z-index: 40;
  pointer-events: none;
  display: none;
  background: rgba(17, 17, 16, 0.95);
  border: 1px solid var(--border-strong);
  border-radius: 8px;
  padding: 6px;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55);
  color: #ecebe7;
}

.loupe.visible { display: block; }
.loupe-row { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.loupe-box { display: flex; flex-direction: column; gap: 3px; align-items: center; }
.loupe-box canvas {
  width: 108px;
  height: 108px;
  border: 1px solid #333;
  border-radius: 4px;
  image-rendering: pixelated;
}
.loupe-meta {
  font: 10px/1.2 var(--mono);
  font-variant-numeric: tabular-nums;
  color: #bdbbb2;
  display: flex;
  align-items: center;
  gap: 4px;
}
.swatch {
  width: 8px;
  height: 8px;
  border-radius: 2px;
  border: 1px solid rgba(255,255,255,0.25);
  display: inline-block;
}

/* Sub-controls floating bottom-center inside stage */
.hud {
  position: absolute;
  bottom: 12px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 15;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 10px;
  border-radius: 8px;
  background: rgba(22, 22, 20, 0.88);
  backdrop-filter: blur(8px);
  border: 1px solid rgba(255, 255, 255, 0.12);
  color: #ecebe7;
  font-size: 12px;
}

.hud.hidden { display: none; }
.hud input[type="range"] { width: 130px; accent-color: var(--accent); cursor: pointer; }
.hud .mono { font: 11px/1 var(--mono); font-variant-numeric: tabular-nums; color: #bdbbb2; }
.hud button {
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 4px;
  color: #ecebe7;
  padding: 2px 7px;
  font-size: 11px;
  cursor: pointer;
}
.hud button:hover { background: rgba(255, 255, 255, 0.16); }
.hud button.active { border-color: var(--accent); background: var(--accent-soft); }

/* Bottom telemetry bar */
.foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 0 12px;
  background: var(--surface);
  border-top: 1px solid var(--border);
  font: 11px/1 var(--mono);
  font-variant-numeric: tabular-nums;
  color: var(--muted);
  min-width: 0;
}

.foot-group {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  overflow: hidden;
}

.foot-note {
  font-family: var(--sans);
  color: var(--text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.stat-hot { color: var(--accent); }

/* Help overlay */
.modal-bg {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.55);
  display: none;
  place-items: center;
  z-index: 60;
}
.modal-bg.open { display: grid; }
.modal {
  width: min(440px, calc(100vw - 32px));
  background: var(--surface);
  border: 1px solid var(--border-strong);
  border-radius: 10px;
  padding: 16px 18px;
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.5);
}
.modal h2 { margin: 0 0 10px; font-size: 13px; font-weight: 600; }
.shortcuts {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 6px 14px;
  font-size: 12px;
  align-items: center;
}
.shortcuts .k { font: 11px/1.2 var(--mono); color: var(--text); }
.shortcuts .d { color: var(--muted); }

@media (max-width: 780px) {
  .rail { position: absolute; left: 0; top: 0; bottom: 0; z-index: 18; box-shadow: 6px 0 24px rgba(0,0,0,0.4); }
  .brand-sub, .kbd { display: none; }
}

@media (prefers-reduced-motion: reduce) {
  * { transition: none !important; }
}
</style>
</head>
<body>
<div class="app">
  <header class="topbar">
    <div class="brand">
      <span class="brand-mark"></span>
      <span class="brand-title" id="docTitle"></span>
      <span class="brand-sub" id="docSub"></span>
    </div>
    <div class="controls">
      <div class="seg" role="tablist" aria-label="Comparison mode">
        <button data-mode="swipe" title="Swipe curtain (1)">Swipe <span class="kbd">1</span></button>
        <button data-mode="blink" title="Blink & onion-skin (2)">Blink <span class="kbd">2</span></button>
        <button data-mode="side" title="Side-by-side (3)">Side <span class="kbd">3</span></button>
        <button data-mode="diff" title="Pixel diff heatmap (4)">Diff <span class="kbd">4</span></button>
      </div>
      <div class="sep" id="variantSep"></div>
      <select class="picker" id="pickA" aria-label="Variant A"></select>
      <span style="color:var(--subtle);font-size:11px">vs</span>
      <select class="picker" id="pickB" aria-label="Variant B"></select>
      <div class="sep"></div>
      <button class="btn" id="btnOrient" title="Flip split axis (O)">Vert</button>
      <button class="btn" id="btnLoupe" title="Pixel loupe (L)">Loupe</button>
      <button class="btn" id="btnPins" title="Toggle callout pins (P)">Pins</button>
      <button class="btn" id="btnBackdrop" title="Cycle canvas backdrop: dark / light / checker (B)">Bg</button>
      <button class="btn" id="btnTheme" title="Toggle UI theme (T)">Theme</button>
      <button class="btn" id="btnHelp" title="Shortcuts (?)">?</button>
    </div>
  </header>

  <div class="workspace">
    <aside class="rail hidden" id="sceneRail"></aside>
    <main class="stage-wrap" id="stageWrap" data-backdrop="dark">
      <div class="viewport" id="viewport"></div>
      <div class="hud hidden" id="hud"></div>
    </main>
  </div>

  <footer class="foot">
    <div class="foot-group">
      <span id="statDim">—</span>
      <span id="statDiff">—</span>
      <span id="statZoom">fit</span>
    </div>
    <div class="foot-group" style="justify-content:flex-end">
      <span class="foot-note" id="sceneNote"></span>
    </div>
  </footer>
</div>

<div class="loupe" id="loupe">
  <div class="loupe-row">
    <div class="loupe-box">
      <canvas id="loupeA" width="108" height="108"></canvas>
      <div class="loupe-meta"><span class="swatch" id="swA"></span><span id="lblLA">A</span></div>
    </div>
    <div class="loupe-box">
      <canvas id="loupeB" width="108" height="108"></canvas>
      <div class="loupe-meta"><span class="swatch" id="swB"></span><span id="lblLB">B</span></div>
    </div>
  </div>
</div>

<div class="modal-bg" id="helpModal">
  <div class="modal">
    <h2>Shortcuts</h2>
    <div class="shortcuts">
      <span class="k">1 / 2 / 3 / 4</span><span class="d">Swipe, Blink/Onion, Side-by-side, Pixel Diff</span>
      <span class="k">Space</span><span class="d">Blink A/B (image) or Play/Pause (video)</span>
      <span class="k">← / →</span><span class="d">Nudge split 1% (Shift: 5%)</span>
      <span class="k">O</span><span class="d">Toggle vertical / horizontal swipe</span>
      <span class="k">Z / + / - / 0</span><span class="d">Toggle fit↔100%, zoom in/out, reset view</span>
      <span class="k">L</span><span class="d">Toggle 6× pixel loupe with hex readout</span>
      <span class="k">P</span><span class="d">Toggle callout pins</span>
      <span class="k">B / T</span><span class="d">Cycle canvas backdrop / toggle UI theme</span>
      <span class="k">[ / ] or J / K</span><span class="d">Previous / next scene</span>
      <span class="k">, / .</span><span class="d">Step video back / forward 1 frame</span>
      <span class="k">S</span><span class="d">Swap A and B</span>
    </div>
  </div>
</div>

<script id="vdiff-spec" type="application/json">${payload}</script>
<script>
(() => {
  const SPEC = JSON.parse(document.getElementById("vdiff-spec").textContent);
  const scenes = SPEC.scenes || [];

  const state = {
    sceneIdx: 0,
    mode: SPEC.mode || "swipe", // swipe | blink | side | diff
    aIdx: 0,
    bIdx: 1,
    split: 0.5,
    axis: "vertical", // vertical | horizontal
    blinkShowB: true,
    onion: 0.5, // in blink mode when slider moved
    diffStyle: "heat", // heat | abs
    diffGain: 8,
    zoom: 1, // 1 = fit, >1 relative to fit
    panX: 0,
    panY: 0,
    backdrop: "dark", // dark | light | checker
    loupe: false,
    pins: true,
    videoRate: 1,
    videoLoop: true,
  };

  // Cache decoded bitmaps + computed diffs keyed by sceneIdx:aIdx:bIdx
  const mediaCache = new Map();
  const diffCache = new Map();

  const $ = (id) => document.getElementById(id);
  const elTitle = $("docTitle");
  const elSub = $("docSub");
  const elRail = $("sceneRail");
  const elStage = $("stageWrap");
  const elViewport = $("viewport");
  const elHud = $("hud");
  const elPickA = $("pickA");
  const elPickB = $("pickB");
  const elVariantSep = $("variantSep");
  const elStatDim = $("statDim");
  const elStatDiff = $("statDiff");
  const elStatZoom = $("statZoom");
  const elSceneNote = $("sceneNote");
  const elLoupe = $("loupe");
  const elHelp = $("helpModal");

  elTitle.textContent = SPEC.title || "vdiff";
  elSub.textContent = SPEC.subtitle || "";

  const currentScene = () => scenes[state.sceneIdx] || { name: "empty", variants: [] };
  const isVideo = (v) => v && v.kind === "video";

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

  function hexOf(r, g, b) {
    return "#" + [r, g, b].map((x) => x.toString(16).padStart(2, "0")).join("");
  }

  function loadImage(src) {
    if (mediaCache.has(src)) return mediaCache.get(src);
    const p = new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });
    mediaCache.set(src, p);
    return p;
  }

  async function computeDiff(sceneIdx, aIdx, bIdx) {
    const key = sceneIdx + ":" + aIdx + ":" + bIdx;
    if (diffCache.has(key)) return diffCache.get(key);
    const sc = scenes[sceneIdx];
    const va = sc?.variants?.[aIdx];
    const vb = sc?.variants?.[bIdx];
    if (!va || !vb || isVideo(va) || isVideo(vb)) return null;

    const [imgA, imgB] = await Promise.all([loadImage(va.src), loadImage(vb.src)]);
    const w = Math.max(imgA.naturalWidth, imgB.naturalWidth);
    const h = Math.max(imgA.naturalHeight, imgB.naturalHeight);
    const sizeMismatch = imgA.naturalWidth !== imgB.naturalWidth || imgA.naturalHeight !== imgB.naturalHeight;

    const cA = document.createElement("canvas");
    const cB = document.createElement("canvas");
    cA.width = cB.width = w;
    cA.height = cB.height = h;
    const xA = cA.getContext("2d", { willReadFrequently: true });
    const xB = cB.getContext("2d", { willReadFrequently: true });
    xA.drawImage(imgA, 0, 0);
    xB.drawImage(imgB, 0, 0);

    const dA = xA.getImageData(0, 0, w, h).data;
    const dB = xB.getImageData(0, 0, w, h).data;

    let changed = 0;
    let sumDelta = 0;
    let maxDelta = 0;
    const total = w * h;
    for (let i = 0; i < dA.length; i += 4) {
      const dr = Math.abs(dA[i] - dB[i]);
      const dg = Math.abs(dA[i + 1] - dB[i + 1]);
      const db = Math.abs(dA[i + 2] - dB[i + 2]);
      const da = Math.abs(dA[i + 3] - dB[i + 3]);
      const m = Math.max(dr, dg, db, da);
      if (m > 1) changed++;
      if (m > maxDelta) maxDelta = m;
      sumDelta += (dr + dg + db) / 3;
    }

    const res = {
      w,
      h,
      wA: imgA.naturalWidth,
      hA: imgA.naturalHeight,
      wB: imgB.naturalWidth,
      hB: imgB.naturalHeight,
      sizeMismatch,
      pct: total ? (changed / total) * 100 : 0,
      meanDelta: total ? sumDelta / total : 0,
      maxDelta,
      cA,
      cB,
      dA,
      dB,
    };
    diffCache.set(key, res);
    return res;
  }

  function renderDiffCanvas(diffData, targetCanvas) {
    const { w, h, dA, dB } = diffData;
    targetCanvas.width = w;
    targetCanvas.height = h;
    const ctx = targetCanvas.getContext("2d");
    const out = ctx.createImageData(w, h);
    const dst = out.data;
    const gain = state.diffGain;
    const isHeat = state.diffStyle === "heat";

    for (let i = 0; i < dA.length; i += 4) {
      const dr = Math.abs(dA[i] - dB[i]);
      const dg = Math.abs(dA[i + 1] - dB[i + 1]);
      const db = Math.abs(dA[i + 2] - dB[i + 2]);
      const da = Math.abs(dA[i + 3] - dB[i + 3]);
      const m = Math.max(dr, dg, db, da);
      if (isHeat) {
        if (m <= 1) {
          const lum = (dA[i] * 0.299 + dA[i + 1] * 0.587 + dA[i + 2] * 0.114) * 0.32;
          dst[i] = lum;
          dst[i + 1] = lum;
          dst[i + 2] = lum;
          dst[i + 3] = 255;
        } else {
          const t = clamp((m * gain) / 255, 0.25, 1);
          dst[i] = Math.round(255 * Math.min(1, 0.85 + 0.15 * t));
          dst[i + 1] = Math.round(50 + 140 * (1 - t));
          dst[i + 2] = Math.round(40 + 180 * t);
          dst[i + 3] = 255;
        }
      } else {
        dst[i] = clamp(dr * gain, 0, 255);
        dst[i + 1] = clamp(dg * gain, 0, 255);
        dst[i + 2] = clamp(db * gain, 0, 255);
        dst[i + 3] = 255;
      }
    }
    ctx.putImageData(out, 0, 0);
  }

  function buildRail() {
    if (scenes.length <= 1) {
      elRail.classList.add("hidden");
      return;
    }
    elRail.classList.remove("hidden");
    elRail.innerHTML = "";
    const head = document.createElement("div");
    head.className = "rail-head";
    head.innerHTML = '<span>Scenes</span><span>' + scenes.length + '</span>';
    elRail.appendChild(head);

    scenes.forEach((sc, idx) => {
      const btn = document.createElement("button");
      btn.className = "scene-btn" + (idx === state.sceneIdx ? " active" : "");
      btn.dataset.idx = idx;
      btn.innerHTML = '<span class="scene-name"></span><span class="scene-pct" id="rail-pct-' + idx + '">…</span>';
      btn.querySelector(".scene-name").textContent = sc.name;
      btn.onclick = () => selectScene(idx);
      elRail.appendChild(btn);
    });

    // Compute scene diff percentages asynchronously in background
    scenes.forEach((sc, idx) => {
      if (sc.variants.length >= 2) {
        computeDiff(idx, 0, 1).then((d) => {
          const el = $("rail-pct-" + idx);
          if (!el) return;
          if (!d) { el.textContent = "vid"; return; }
          el.textContent = d.pct < 0.01 && d.pct > 0 ? "<0.01%" : d.pct.toFixed(d.pct < 1 ? 2 : 1) + "%";
          if (d.pct > 0.05) el.classList.add("hot");
        }).catch(() => {});
      }
    });
  }

  function populateVariantPickers() {
    const sc = currentScene();
    const vs = sc.variants || [];
    elPickA.innerHTML = "";
    elPickB.innerHTML = "";
    vs.forEach((v, idx) => {
      const oA = new Option(v.label, String(idx));
      const oB = new Option(v.label, String(idx));
      elPickA.add(oA);
      elPickB.add(oB);
    });
    state.aIdx = clamp(state.aIdx, 0, Math.max(0, vs.length - 1));
    state.bIdx = clamp(state.bIdx, 0, Math.max(0, vs.length - 1));
    if (vs.length >= 2 && state.aIdx === state.bIdx) state.bIdx = (state.aIdx + 1) % vs.length;
    elPickA.value = String(state.aIdx);
    elPickB.value = String(state.bIdx);

    const hide = vs.length <= 2;
    elPickA.style.display = hide ? "none" : "";
    elPickB.style.display = hide ? "none" : "";
    elPickA.nextElementSibling.style.display = hide ? "none" : "";
    elVariantSep.style.display = hide ? "none" : "";
  }

  let activeVideos = [];
  let frameEl = null;
  let layerBEl = null;
  let dividerEl = null;
  let baseDims = { w: 1, h: 1 };

  function fitBox(natW, natH) {
    const rect = elViewport.getBoundingClientRect();
    const pad = 28;
    const availW = Math.max(120, rect.width - pad * 2);
    const availH = Math.max(120, rect.height - pad * 2);
    const scale = Math.min(availW / natW, availH / natH, 1);
    return { w: Math.round(natW * scale), h: Math.round(natH * scale), fitScale: scale };
  }

  function applyTransform() {
    const tx = "translate(" + state.panX.toFixed(1) + "px, " + state.panY.toFixed(1) + "px) scale(" + state.zoom.toFixed(4) + ")";
    if (frameEl) {
      frameEl.style.transform = tx;
      frameEl.classList.toggle("pixelated", state.zoom * (baseDims.fitScale || 1) >= 2);
    }
    elViewport.querySelectorAll(".side-cell-inner").forEach((el) => {
      el.style.transform = tx;
    });
    const realPct = Math.round(state.zoom * (baseDims.fitScale || 1) * 100);
    elStatZoom.textContent = state.zoom === 1 ? "fit (" + realPct + "%)" : realPct + "%";
  }

  function applySwipePosition() {
    if (!layerBEl || !dividerEl) return;
    const pct = (state.split * 100).toFixed(3) + "%";
    if (state.axis === "vertical") {
      layerBEl.style.clipPath = "inset(0 0 0 " + pct + ")";
      dividerEl.className = "divider vertical";
      dividerEl.style.left = pct;
      dividerEl.style.top = "";
      dividerEl.querySelector(".divider-knob").textContent = "↔";
    } else {
      layerBEl.style.clipPath = "inset(" + pct + " 0 0 0)";
      dividerEl.className = "divider horizontal";
      dividerEl.style.top = pct;
      dividerEl.style.left = "";
      dividerEl.querySelector(".divider-knob").textContent = "↕";
    }
  }

  function renderPins(parent, sc) {
    const pins = sc.pins || [];
    if (!state.pins || !pins.length) return;
    const wrap = document.createElement("div");
    wrap.className = "pins-layer";
    pins.forEach((pin, i) => {
      const el = document.createElement("div");
      el.className = "pin";
      el.style.left = (pin.x * 100) + "%";
      el.style.top = (pin.y * 100) + "%";
      el.innerHTML = '<div class="pin-dot">' + (i + 1) + '</div><div class="pin-tip"><strong></strong><span></span></div>';
      el.querySelector("strong").textContent = pin.label || ("Pin " + (i + 1));
      el.querySelector("span").textContent = pin.note || "";
      el.onclick = (e) => {
        e.stopPropagation();
        el.classList.toggle("open");
      };
      wrap.appendChild(el);
    });
    parent.appendChild(wrap);
  }

  function makeMediaEl(variant, isMaster) {
    if (isVideo(variant)) {
      const v = document.createElement("video");
      v.src = variant.src;
      v.muted = true;
      v.playsInline = true;
      v.loop = state.videoLoop;
      v.playbackRate = state.videoRate;
      v.preload = "auto";
      activeVideos.push(v);
      if (isMaster) {
        v.addEventListener("timeupdate", syncVideoHud);
      }
      return v;
    }
    const img = document.createElement("img");
    img.src = variant.src;
    img.alt = variant.label;
    img.draggable = false;
    return img;
  }

  function syncVideoHud() {
    const master = activeVideos[0];
    if (!master) return;
    const scrub = $("vidScrub");
    const tc = $("vidTc");
    if (scrub && master.duration) scrub.value = String(master.currentTime / master.duration);
    if (tc && master.duration) tc.textContent = master.currentTime.toFixed(2) + "s / " + master.duration.toFixed(2) + "s";
  }

  function togglePlay() {
    const master = activeVideos[0];
    if (!master) return;
    const play = master.paused;
    activeVideos.forEach((v) => {
      v.currentTime = master.currentTime;
      if (play) v.play().catch(() => {});
      else v.pause();
    });
    const b = $("vidPlay");
    if (b) b.textContent = play ? "Pause" : "Play";
  }

  function stepVideo(dir) {
    const master = activeVideos[0];
    if (!master) return;
    const dt = dir * (1 / 30);
    const next = clamp(master.currentTime + dt, 0, master.duration || 0);
    activeVideos.forEach((v) => { v.pause(); v.currentTime = next; });
    const b = $("vidPlay");
    if (b) b.textContent = "Play";
    syncVideoHud();
  }

  function renderHud(sc, hasVideo) {
    elHud.innerHTML = "";
    const parts = [];

    if (hasVideo) {
      parts.push("video");
      const btn = document.createElement("button");
      btn.id = "vidPlay";
      btn.textContent = "Play";
      btn.onclick = togglePlay;
      elHud.appendChild(btn);

      const scrub = document.createElement("input");
      scrub.id = "vidScrub";
      scrub.type = "range";
      scrub.min = "0";
      scrub.max = "1";
      scrub.step = "0.001";
      scrub.value = "0";
      scrub.oninput = () => {
        const master = activeVideos[0];
        if (!master || !master.duration) return;
        const t = parseFloat(scrub.value) * master.duration;
        activeVideos.forEach((v) => { v.currentTime = t; });
        syncVideoHud();
      };
      elHud.appendChild(scrub);

      const tc = document.createElement("span");
      tc.id = "vidTc";
      tc.className = "mono";
      tc.textContent = "0.00s";
      elHud.appendChild(tc);

      for (const rate of [0.25, 0.5, 1]) {
        const rb = document.createElement("button");
        rb.textContent = rate + "×";
        if (state.videoRate === rate) rb.classList.add("active");
        rb.onclick = () => {
          state.videoRate = rate;
          activeVideos.forEach((v) => { v.playbackRate = rate; });
          renderHud(sc, hasVideo);
        };
        elHud.appendChild(rb);
      }
    }

    if (state.mode === "blink") {
      parts.push("blink");
      const lbl = document.createElement("span");
      lbl.className = "mono";
      lbl.textContent = "Opacity";
      elHud.appendChild(lbl);

      const sl = document.createElement("input");
      sl.type = "range";
      sl.min = "0";
      sl.max = "1";
      sl.step = "0.01";
      sl.value = String(state.blinkShowB ? 1 : 0);
      sl.oninput = () => {
        const val = parseFloat(sl.value);
        state.onion = val;
        if (layerBEl) layerBEl.style.opacity = String(val);
        const pill = elViewport.querySelector(".blink-pill");
        if (pill) pill.textContent = Math.round((1 - val) * 100) + "% " + sc.variants[state.aIdx].label + " / " + Math.round(val * 100) + "% " + sc.variants[state.bIdx].label;
      };
      elHud.appendChild(sl);

      const flip = document.createElement("button");
      flip.textContent = "Flip (Space)";
      flip.onclick = () => doBlinkToggle(sc);
      elHud.appendChild(flip);
    }

    if (state.mode === "diff" && !hasVideo) {
      parts.push("diff");
      for (const [id, name] of [["heat", "Heatmap"], ["abs", "Difference"]]) {
        const b = document.createElement("button");
        b.textContent = name;
        if (state.diffStyle === id) b.classList.add("active");
        b.onclick = () => { state.diffStyle = id; renderStage(); };
        elHud.appendChild(b);
      }
      const gl = document.createElement("span");
      gl.className = "mono";
      gl.textContent = "Gain " + state.diffGain + "×";
      elHud.appendChild(gl);
      const gs = document.createElement("input");
      gs.type = "range";
      gs.min = "1";
      gs.max = "24";
      gs.step = "1";
      gs.value = String(state.diffGain);
      gs.oninput = () => {
        state.diffGain = parseInt(gs.value, 10);
        gl.textContent = "Gain " + state.diffGain + "×";
        const c = elViewport.querySelector("canvas.diff-canvas");
        const cached = diffCache.get(state.sceneIdx + ":" + state.aIdx + ":" + state.bIdx);
        if (c && cached) renderDiffCanvas(cached, c);
      };
      elHud.appendChild(gs);
    }

    elHud.classList.toggle("hidden", parts.length === 0);
  }

  function doBlinkToggle(sc) {
    state.blinkShowB = !state.blinkShowB;
    if (layerBEl) layerBEl.style.opacity = state.blinkShowB ? "1" : "0";
    const pill = elViewport.querySelector(".blink-pill");
    if (pill) pill.textContent = state.blinkShowB ? sc.variants[state.bIdx].label : sc.variants[state.aIdx].label;
    const sl = elHud.querySelector('input[type="range"]');
    if (sl) sl.value = state.blinkShowB ? "1" : "0";
  }

  function updateToolbarState() {
    document.querySelectorAll(".seg button").forEach((b) => {
      b.classList.toggle("active", b.dataset.mode === state.mode);
    });
    $("btnOrient").textContent = state.axis === "vertical" ? "Vert" : "Horiz";
    $("btnOrient").style.display = state.mode === "swipe" ? "" : "none";
    $("btnLoupe").classList.toggle("active", state.loupe);
    $("btnPins").classList.toggle("active", state.pins);
    const sc = currentScene();
    $("btnPins").style.display = (sc.pins && sc.pins.length) ? "" : "none";
    elStage.dataset.backdrop = state.backdrop;
    $("btnBackdrop").textContent = "Bg: " + state.backdrop;
    elSceneNote.textContent = sc.note || "";
  }

  async function renderStage() {
    const sc = currentScene();
    const vs = sc.variants || [];
    activeVideos.forEach((v) => v.pause());
    activeVideos = [];
    elViewport.innerHTML = "";
    frameEl = null;
    layerBEl = null;
    dividerEl = null;
    updateToolbarState();

    if (!vs.length) return;
    const va = vs[state.aIdx] || vs[0];
    const vb = vs[state.bIdx] || vs[vs.length - 1];
    const hasVideo = isVideo(va) || isVideo(vb);

    if (state.mode === "side") {
      const grid = document.createElement("div");
      grid.className = "side-grid";
      const cols = vs.length <= 2 ? vs.length : vs.length <= 4 ? 2 : 3;
      grid.style.gridTemplateColumns = "repeat(" + cols + ", minmax(0, 1fr))";
      vs.forEach((v, i) => {
        const cell = document.createElement("div");
        cell.className = "side-cell";
        const inner = document.createElement("div");
        inner.className = "side-cell-inner";
        inner.appendChild(makeMediaEl(v, i === 0));
        const tag = document.createElement("div");
        tag.className = "side-label";
        tag.textContent = v.label;
        cell.appendChild(inner);
        cell.appendChild(tag);
        grid.appendChild(cell);
      });
      elViewport.appendChild(grid);
      baseDims = { w: 1, h: 1, fitScale: 1 };
      applyTransform();
      renderHud(sc, hasVideo);
    } else {
      // Single aligned frame (swipe, blink, diff)
      let natW = 1200, natH = 800;
      if (!hasVideo) {
        const [iA, iB] = await Promise.all([loadImage(va.src), loadImage(vb.src)]);
        natW = Math.max(iA.naturalWidth, iB.naturalWidth);
        natH = Math.max(iA.naturalHeight, iB.naturalHeight);
      } else {
        natW = va.width || 1280;
        natH = va.height || 720;
      }
      const box = fitBox(natW, natH);
      baseDims = { w: natW, h: natH, boxW: box.w, boxH: box.h, fitScale: box.fitScale };

      const frame = document.createElement("div");
      frame.className = "canvas-frame";
      frame.style.width = box.w + "px";
      frame.style.height = box.h + "px";
      frameEl = frame;

      if (state.mode === "diff" && !hasVideo) {
        const layer = document.createElement("div");
        layer.className = "layer";
        const c = document.createElement("canvas");
        c.className = "diff-canvas";
        layer.appendChild(c);
        frame.appendChild(layer);
        const diffData = await computeDiff(state.sceneIdx, state.aIdx, state.bIdx);
        if (diffData) renderDiffCanvas(diffData, c);
      } else {
        const layerA = document.createElement("div");
        layerA.className = "layer";
        layerA.appendChild(makeMediaEl(va, true));
        frame.appendChild(layerA);

        const layerB = document.createElement("div");
        layerB.className = "layer";
        layerB.appendChild(makeMediaEl(vb, false));
        frame.appendChild(layerB);
        layerBEl = layerB;

        if (state.mode === "swipe") {
          const div = document.createElement("div");
          div.className = "divider vertical";
          div.innerHTML = '<div class="divider-knob">↔</div>';
          frame.appendChild(div);
          dividerEl = div;
          applySwipePosition();
        } else if (state.mode === "blink") {
          layerB.style.opacity = state.blinkShowB ? "1" : "0";
        }
      }

      renderPins(frame, sc);
      elViewport.appendChild(frame);

      if (state.mode === "swipe") {
        const tA = document.createElement("div");
        tA.className = "corner-tag a";
        tA.textContent = va.label;
        const tB = document.createElement("div");
        tB.className = "corner-tag b";
        tB.textContent = vb.label;
        elViewport.appendChild(tA);
        elViewport.appendChild(tB);
      } else if (state.mode === "blink") {
        const pill = document.createElement("div");
        pill.className = "corner-tag blink-pill";
        pill.textContent = state.blinkShowB ? vb.label : va.label;
        elViewport.appendChild(pill);
      }

      applyTransform();
      renderHud(sc, hasVideo);
    }

    // Update footer telemetry
    if (hasVideo) {
      elStatDim.textContent = "video · " + va.label + " vs " + vb.label;
      elStatDiff.textContent = "Space to play, , / . to frame-step";
      elStatDiff.className = "";
    } else {
      const diffData = await computeDiff(state.sceneIdx, state.aIdx, state.bIdx);
      if (diffData) {
        elStatDim.textContent = diffData.sizeMismatch
          ? diffData.wA + "×" + diffData.hA + " vs " + diffData.wB + "×" + diffData.hB + " (size differs)"
          : diffData.w + "×" + diffData.h;
        const pctStr = diffData.pct < 0.01 && diffData.pct > 0 ? "<0.01%" : diffData.pct.toFixed(2) + "%";
        elStatDiff.textContent = pctStr + " changed · mean Δ " + diffData.meanDelta.toFixed(2) + " · max Δ " + diffData.maxDelta;
        elStatDiff.className = diffData.pct > 0.05 ? "stat-hot" : "";
      }
    }
  }

  function selectScene(idx) {
    state.sceneIdx = clamp(idx, 0, Math.max(0, scenes.length - 1));
    state.zoom = 1;
    state.panX = 0;
    state.panY = 0;
    document.querySelectorAll(".scene-btn").forEach((b) => {
      b.classList.toggle("active", Number(b.dataset.idx) === state.sceneIdx);
    });
    populateVariantPickers();
    renderStage();
  }

  // Pointer interaction: swipe drag, pan drag, and pixel loupe
  let dragMode = null; // "swipe" | "pan"
  let dragStart = null;

  function updateSwipeFromEvent(e) {
    if (!frameEl) return;
    const rect = frameEl.getBoundingClientRect();
    if (state.axis === "vertical") {
      state.split = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    } else {
      state.split = clamp((e.clientY - rect.top) / rect.height, 0, 1);
    }
    applySwipePosition();
  }

  elViewport.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 && e.button !== 1) return;
    if (e.target.closest(".pin")) return;
    elViewport.setPointerCapture(e.pointerId);
    const wantsPan = e.button === 1 || e.shiftKey || state.mode !== "swipe" || state.zoom > 1.01;
    // In swipe mode while zoomed, click near divider drags swipe; elsewhere pans
    let nearDivider = false;
    if (state.mode === "swipe" && frameEl && e.button === 0 && !e.shiftKey) {
      const rect = frameEl.getBoundingClientRect();
      const dist = state.axis === "vertical"
        ? Math.abs(e.clientX - (rect.left + rect.width * state.split))
        : Math.abs(e.clientY - (rect.top + rect.height * state.split));
      nearDivider = dist < 24 || state.zoom <= 1.01;
    }

    if (nearDivider) {
      dragMode = "swipe";
      elStage.classList.add("dragging");
      updateSwipeFromEvent(e);
    } else if (wantsPan) {
      dragMode = "pan";
      dragStart = { x: e.clientX - state.panX, y: e.clientY - state.panY };
    }
  });

  elViewport.addEventListener("pointermove", (e) => {
    if (dragMode === "swipe") {
      updateSwipeFromEvent(e);
    } else if (dragMode === "pan" && dragStart) {
      state.panX = e.clientX - dragStart.x;
      state.panY = e.clientY - dragStart.y;
      applyTransform();
    }
    updateLoupe(e);
  });

  elViewport.addEventListener("pointerup", () => {
    dragMode = null;
    dragStart = null;
    elStage.classList.remove("dragging");
  });

  elViewport.addEventListener("pointerleave", () => {
    elLoupe.classList.remove("visible");
  });

  elViewport.addEventListener("wheel", (e) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.16 : 1 / 1.16;
    const nextZoom = clamp(state.zoom * factor, 0.5, 16);
    state.zoom = nextZoom;
    if (nextZoom <= 1.02) { state.zoom = 1; state.panX = 0; state.panY = 0; }
    applyTransform();
  }, { passive: false });

  function updateLoupe(e) {
    if (!state.loupe || !frameEl) {
      elLoupe.classList.remove("visible");
      return;
    }
    const diffData = diffCache.get(state.sceneIdx + ":" + state.aIdx + ":" + state.bIdx);
    if (!diffData) { elLoupe.classList.remove("visible"); return; }

    const rect = frameEl.getBoundingClientRect();
    if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) {
      elLoupe.classList.remove("visible");
      return;
    }
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    const px = clamp(Math.floor(nx * diffData.w), 0, diffData.w - 1);
    const py = clamp(Math.floor(ny * diffData.h), 0, diffData.h - 1);

    const drawBox = (srcCanvas, dstId, swId, lblId, label, data) => {
      const dst = $(dstId);
      const ctx = dst.getContext("2d");
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, 108, 108);
      const half = 9; // 18x18 px at 6x zoom
      ctx.drawImage(srcCanvas, px - half, py - half, half * 2, half * 2, 0, 0, 108, 108);
      ctx.strokeStyle = "rgba(224,90,43,0.9)";
      ctx.lineWidth = 1;
      ctx.strokeRect(51.5, 51.5, 5, 5);
      const off = (py * diffData.w + px) * 4;
      const hex = hexOf(data[off], data[off + 1], data[off + 2]);
      $(swId).style.background = hex;
      $(lblId).textContent = label + " " + hex;
    };

    const sc = currentScene();
    drawBox(diffData.cA, "loupeA", "swA", "lblLA", sc.variants[state.aIdx].label, diffData.dA);
    drawBox(diffData.cB, "loupeB", "swB", "lblLB", sc.variants[state.bIdx].label, diffData.dB);

    const lw = 240, lh = 145;
    const lx = e.clientX + 20 + lw > window.innerWidth ? e.clientX - lw - 20 : e.clientX + 20;
    const ly = e.clientY + 20 + lh > window.innerHeight ? e.clientY - lh - 20 : e.clientY + 20;
    elLoupe.style.left = lx + "px";
    elLoupe.style.top = ly + "px";
    elLoupe.classList.add("visible");
  }

  // Toolbar actions
  document.querySelectorAll(".seg button").forEach((b) => {
    b.onclick = () => { state.mode = b.dataset.mode; renderStage(); };
  });
  elPickA.onchange = () => { state.aIdx = Number(elPickA.value); renderStage(); };
  elPickB.onchange = () => { state.bIdx = Number(elPickB.value); renderStage(); };
  $("btnOrient").onclick = () => {
    state.axis = state.axis === "vertical" ? "horizontal" : "vertical";
    updateToolbarState();
    applySwipePosition();
  };
  $("btnLoupe").onclick = () => {
    state.loupe = !state.loupe;
    if (!state.loupe) elLoupe.classList.remove("visible");
    updateToolbarState();
  };
  $("btnPins").onclick = () => { state.pins = !state.pins; renderStage(); };
  $("btnBackdrop").onclick = () => {
    const order = ["dark", "light", "checker"];
    state.backdrop = order[(order.indexOf(state.backdrop) + 1) % order.length];
    updateToolbarState();
  };
  $("btnTheme").onclick = () => {
    const html = document.documentElement;
    html.dataset.theme = html.dataset.theme === "dark" ? "light" : "dark";
  };
  $("btnHelp").onclick = () => elHelp.classList.toggle("open");
  elHelp.onclick = (e) => { if (e.target === elHelp) elHelp.classList.remove("open"); };

  // Keyboard shortcuts
  window.addEventListener("keydown", (e) => {
    if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT") return;
    if (e.key === "Escape") { elHelp.classList.remove("open"); return; }
    if (e.key === "?") { elHelp.classList.toggle("open"); return; }
    if (e.key === "1") { state.mode = "swipe"; renderStage(); return; }
    if (e.key === "2") { state.mode = "blink"; renderStage(); return; }
    if (e.key === "3") { state.mode = "side"; renderStage(); return; }
    if (e.key === "4") { state.mode = "diff"; renderStage(); return; }
    if (e.key === " ") {
      e.preventDefault();
      if (activeVideos.length) togglePlay();
      else {
        if (state.mode !== "blink") { state.mode = "blink"; renderStage(); }
        else doBlinkToggle(currentScene());
      }
      return;
    }
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      if (state.mode === "swipe") {
        const step = e.shiftKey ? 0.05 : 0.01;
        state.split = clamp(state.split + (e.key === "ArrowRight" ? step : -step), 0, 1);
        applySwipePosition();
      }
      return;
    }
    if (e.key === "o" || e.key === "O") {
      state.axis = state.axis === "vertical" ? "horizontal" : "vertical";
      updateToolbarState();
      applySwipePosition();
      return;
    }
    if (e.key === "l" || e.key === "L") {
      state.loupe = !state.loupe;
      if (!state.loupe) elLoupe.classList.remove("visible");
      updateToolbarState();
      return;
    }
    if (e.key === "p" || e.key === "P") { state.pins = !state.pins; renderStage(); return; }
    if (e.key === "b" || e.key === "B") { $("btnBackdrop").click(); return; }
    if (e.key === "t" || e.key === "T") { $("btnTheme").click(); return; }
    if (e.key === "s" || e.key === "S") {
      const tmp = state.aIdx; state.aIdx = state.bIdx; state.bIdx = tmp;
      elPickA.value = String(state.aIdx); elPickB.value = String(state.bIdx);
      renderStage();
      return;
    }
    if (e.key === "z" || e.key === "Z") {
      if (state.zoom > 1.01) { state.zoom = 1; state.panX = 0; state.panY = 0; }
      else if (baseDims.fitScale && baseDims.fitScale < 1) { state.zoom = 1 / baseDims.fitScale; }
      else { state.zoom = 2; }
      applyTransform();
      return;
    }
    if (e.key === "+" || e.key === "=") { state.zoom = clamp(state.zoom * 1.25, 0.5, 16); applyTransform(); return; }
    if (e.key === "-") { state.zoom = clamp(state.zoom / 1.25, 0.5, 16); if (state.zoom <= 1.02) { state.zoom = 1; state.panX = 0; state.panY = 0; } applyTransform(); return; }
    if (e.key === "0") { state.zoom = 1; state.panX = 0; state.panY = 0; applyTransform(); return; }
    if (e.key === "[" || e.key === "k" || e.key === "K") { if (scenes.length > 1) selectScene((state.sceneIdx - 1 + scenes.length) % scenes.length); return; }
    if (e.key === "]" || e.key === "j" || e.key === "J") { if (scenes.length > 1) selectScene((state.sceneIdx + 1) % scenes.length); return; }
    if (e.key === ",") { stepVideo(-1); return; }
    if (e.key === ".") { stepVideo(1); return; }
  });

  window.addEventListener("resize", () => {
    if (state.mode !== "side") renderStage();
  });

  buildRail();
  populateVariantPickers();
  renderStage();
})();
</script>
</body>
</html>
`
}
