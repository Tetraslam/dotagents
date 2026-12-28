import { Plugin } from "@opencode/plugin"
import { existsSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

// Puts mise's shims first on every agent shell's PATH, so per-directory tool
// pins (mise.toml, .tool-versions) apply to each command, including after a
// `cd`. Also keeps agent shells headless by default (stripping DISPLAY /
// WAYLAND_DISPLAY / WAYLAND_SOCKET so Rune/GUI test binaries don't steal focus
// on the desktop unless the command explicitly opts in with KEEP_DISPLAY=1 or
// launches a desktop utility like ripdrag/xdg-open/omarchy-*).
const INTERACTIVE_GUI_RE = /(?:^|[\s;&|])(KEEP_DISPLAY=1|ripdrag|xdg-open|wl-copy|wl-paste|hyprctl|omarchy-|dgpu-run|darkline-desktop|zen-bin|browse\b)/

export default Plugin.define({
  id: "dotagents.mise-shims",
  async setup(ctx) {
    const data = process.env.MISE_DATA_DIR ?? join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), "mise")
    const shims = join(data, "shims")
    const hasShims = existsSync(shims)
    await ctx.shell.hook("create.before", (event) => {
      if (!/(^|\/)(ba|z|da)?sh$/.test(event.shell)) return
      const prefixes: string[] = []
      if (hasShims) prefixes.push(`export PATH="${shims}:$PATH"`)
      if (!INTERACTIVE_GUI_RE.test(event.command)) {
        delete event.env.DISPLAY
        delete event.env.WAYLAND_DISPLAY
        delete event.env.WAYLAND_SOCKET
      }
      if (prefixes.length) event.command = `${prefixes.join("\n")}\n${event.command}`
    })
  },
})
