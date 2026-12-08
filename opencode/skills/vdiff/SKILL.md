---
name: vdiff
description: Compare any visual outputs — web UI, native Rune/Omarchy/Qt desktop apps, video clips, shaders, colour grades, 3D renders, or camera frames — in one interactive optical comparator HTML page (local or published to Zipline). Use before/after UI changes, when comparing variants, or alongside `critique` so the user can inspect changes visually in seconds.
---

# vdiff

Splits **capture** from **compare**: produce media however the target natively does it, then hand files, directories, or a JSON spec to `vdiff` to build one self-contained optical comparator page (swipe curtain, `Space` blink/onion-skin, side-by-side grid, canvas pixel-diff heatmap + Δ metrics, 6× pixel loupe with hex readout, callout pins, synchronized video playback).

## Compare

```sh
# Quick before/after pair (images or videos)
vdiff before.png after.png --title "post: thread list spacing" --publish

# Directory pair — auto-matches common filenames as scenes (desktop, mobile, light, dark, states)
vdiff ./shots/before ./shots/after --title "landing overhaul" --publish

# 2..N labeled variants
vdiff stock=a.png v1=b.png v2=c.png --mode side --publish

# Add callout pins from CLI (x,y normalized 0..1)
vdiff before.png after.png --pin "0.18,0.12:Header:Reduced top padding by 6px" --publish

# Full multi-scene spec (file or stdin `-`)
vdiff --spec diff.json --publish
```

`--publish [name]` uploads directly to Zipline (`/a/<name>`) from disk without routing base64 through tool calls and prints the public URL. Omit `--publish` for local-only HTML in `/tmp/opencode/` (use local when screenshots contain private data like personal mail, tokens, or trading positions).

### Spec JSON shape

```json
{
  "title": "post: view transition",
  "subtitle": "Rune headless snaps",
  "mode": "swipe",
  "scenes": [
    {
      "name": "inbox-dark",
      "note": "Tightened row height from 44px to 38px",
      "variants": [
        { "label": "before", "path": "./before/inbox.png" },
        { "label": "after", "path": "./after/inbox.png" }
      ],
      "pins": [
        { "x": 0.25, "y": 0.14, "label": "Unread dot", "note": "Aligned to baseline" }
      ]
    }
  ]
}
```

## Capture (pluggable per target)

Use the target's native capture when it has one, or `vdiff snap`:

- **Rune native apps**: use the app's own headless `--snap` / `--script` / `--at` / `--realtime` flags, then pass the PNGs (or directories) to `vdiff`.
- **Native Omarchy / Hyprland / Qt / Wayland windows**:
  ```sh
  vdiff snap window before.png --class "post"
  vdiff snap window after.png --active
  vdiff snap screen full.png
  ```
- **Web pages** (uses `agent-browser --engine chrome` with double-shot to avoid stale first frames):
  ```sh
  vdiff snap web http://localhost:3000 before.png --viewport 1440x900
  vdiff snap web http://localhost:3000 before-dark.png --viewport 1440x900 --dark
  ```
- **Video / motion**: pass `.mp4`/`.webm` directly to `vdiff` for synchronized playback + swipe/side-by-side + `,`/`.` frame-stepping, or flatten to a filmstrip with `vdiff snap frames clip.mp4 strip.png --count 8`.
- **Other visual domains**: pass `sakuga` renders/grades, Blender outputs, shader frames, or printer photos straight into `vdiff`.

## Privacy

Zipline `/a/<name>` pages are public to anyone with the link. Only pass `--publish` when the images are safe to share (or when the user asks for a link); otherwise leave it local and pass `--open` or hand over the file path.
