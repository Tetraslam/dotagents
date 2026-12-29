# dotagents

A small, portable agent setup built around [OpenCode](https://opencode.ai/) and [Helix](https://helix-editor.com/).

## Install with your agent

Point your agent at this repository and ask:

> Install this setup for me. Read the README, inspect my existing configuration, merge rather than overwrite it, and adapt commands and shell configuration to my system.

The agent should:

1. Install OpenCode 2, Helix, and the runtime needed for `npx` if they are missing. Use the [V2 installer](https://opencode.ai/v2/install), or the `@opencode/cli` npm package. Remove competing V1 installations from PATH. If the Helix package provides `helix` rather than `hx`, add a durable `hx` wrapper or alias appropriate for the user's environment.
2. Install agent-browser with `npm i -g agent-browser && agent-browser install`, then install the Lightpanda binary for the user's platform by following the [engine guide](https://agent-browser.dev/engines/lightpanda). Both engines must work.
3. Merge `agent-browser/config.json` into `~/.agent-browser/config.json` and copy `agents/skills/agent-browser/` to `~/.agents/skills/agent-browser/`. Preserve unrelated configuration.
4. Merge `opencode/` into the user's global OpenCode config directory (normally `~/.config/opencode/`). The config uses the native V2 shape; convert any V1-shaped user settings it merges with rather than mixing formats inside one agent, provider, or MCP entry. Preserve existing providers, models, plugins, permissions, and unrelated files.
5. Start OpenCode once to migrate terminal preferences into `~/.config/opencode/cli.json`, then merge `opencode/cli.json` into it.
6. Merge `helix/config.toml` into the user's Helix config (normally `~/.config/helix/config.toml`).
7. Connect OpenAI with **Sign in with ChatGPT**, and the Claude subscription with **Claude Agent** (install Claude Code, run `claude auth login`), both through `/connect`. The `neon` agent uses Aire LiteLLM (`litellm/vertex_ai/gemini-4-neon`); without the gateway, connect Google with **Google AI Ultra plan** (`google-ai-plan/gemini-4-neon`) or an AI Studio API key (`google/gemini-4-neon`) and update `agents/neon.md`. The agent models are listed [below](#models). If a provider is unavailable, ask which available model to substitute before changing the agent files.
8. Store API keys in mode-600 files in the OpenCode config directory: `alphaxiv-api-key` (alphaXiv Settings > API Keys), `context7-api-key`, and `firecrawl-api-key`, each without a trailing newline. `opencode.json` reads them with `{file:...}`. Ask whether the user has a Zipline instance for [artifacts](#artifacts).
9. Set `EDITOR` and `VISUAL` to `hx` in the user's appropriate shell configuration.
10. Keep Linear, GitHub, and Notion disabled unless the user wants the work integrations. If enabled, set `disabled` to `false` and authenticate them with `/mcps`. Keep SF Compute's `givemeanode` disabled by default.
11. If the user wants local LLMs, install `llama` (`https://llama.app/install.sh`) and `llmfit`, set up `llama.service` + `~/.config/llama/models.ini`, and adapt `opencode/skills/llama/SKILL.md` (GPU/RAM headroom, CPU thread count, service/launchd commands) to match the user's actual machine.
12. Ask whether the user has access to a LiteLLM gateway, and if so follow [Gateway](#gateway).
13. Run `opencode mcp list`, and fix any integration that does not connect. Verify agent-browser with both its default Lightpanda engine and `--engine chrome`. Note: if symlinking plugin directories into `~/.config/opencode/`, point `opencode.json` plugin entries at the real checkout paths so OpenCode's inotify watcher can subscribe to them cleanly.

## Models

| agent | model | on the gateway |
| --- | --- | --- |
| explore | `openai/gpt-6.2-sol` | `litellm/aire/ds-v4.1-flash` |
| general | `openai/gpt-6.2-sol` | `litellm/aire/ds-v4.1-flash` |
| title | `openai/gpt-6-luna` | `litellm/aire/ds-v4.1-flash` |
| opus | `claude-agent/opus` | |
| researcher | `openai/gpt-6.3-astra` | |
| astra | `openai/gpt-6.3-astra` | |
| neon | `litellm/vertex_ai/gemini-4-neon` | |
| watcher | `openai/gpt-6.2-sol` | |
| fable | `claude-agent/fable` | |
| deepseek | `openrouter/~deepseek/deepseek-flash-latest` | `litellm/aire/ds-v4.1-flash` |

The `gateway-routes` plugin probes the gateway every 15 seconds (`interval`) and switches the four routed agents (`explore`, `general`, `title`, `deepseek`) between columns, so the same config works on and off the gateway's network. An agent's `model` set in `opencode.json` or an agent file wins over it, so routed agents leave `model` unset. Change routes in the plugin's `agents` option.

## Gateway

`opencode.json` configures the built-in `litellm` provider against a LiteLLM proxy. OpenCode discovers chat models, limits, capabilities, reasoning efforts, and Anthropic prompt-cache breakpoints automatically from `<origin>/v1/model/info` (refreshing every 10 minutes), and stays inactive until it has a key and a URL.

1. Write the gateway's origin, without a path or trailing newline, to `~/.config/opencode/litellm-url`:

   ```bash
   printf '%s' 'https://litellm.example.com' > ~/.config/opencode/litellm-url
   chmod 600 ~/.config/opencode/litellm-url
   ```

2. Sign in with `/connect` → **LiteLLM** (browser PKCE sign-in on LiteLLM v1.99+, or a virtual key via `opencode auth login litellm`). A saved account takes precedence over `LITELLM_API_KEY`, so remove stale accounts with `opencode auth logout litellm` after rotating.
3. Check it by opening `/models` and confirming the gateway routes appear under `litellm/`.

At Aire, the origin is the prod LiteLLM proxy on the tailnet, and keys come from its Okta-backed UI; see `core/infra/pulumi/api-gateway/USAGE.md`. Elsewhere, update `gateway-routes`'s `agents` map if your proxy uses different model IDs.

## Artifacts

With `experimental.artifacts`, agents publish HTML or Markdown as artifacts. `artifacts/` makes them public pages on a [Zipline](https://zipline.diced.sh/) instance, inlining every file into one page and keeping the link stable across updates. Write the origin and an API token to mode-600 `~/.config/opencode/zipline-url` and `zipline-token`, without trailing newlines. Without them, artifacts stay on the local OpenCode server.

Zipline serves every upload with `Content-Security-Policy: sandbox`, which blocks scripts, so put a route in front of it that serves `/a/<name>` from `/raw/<name>` with a sandbox that allows scripts but not same-origin. Pages then run, but cannot touch Zipline's cookies or API. For Caddy:

```caddyfile
i.example.com {
	handle_path /a/* {
		rewrite * /raw{path}
		reverse_proxy 127.0.0.1:3200 {
			header_down Content-Security-Policy "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms allow-modals allow-downloads"
		}
	}
	handle {
		reverse_proxy 127.0.0.1:3200
	}
}
```

## Tell

`tell/` gives every session four tools for working alongside the others on the machine. `who` lists live sessions with a handle (`<directory>/<task>`, so a handle says what a session is doing), task, directory, and state, plus claimed resources. `tell` messages a session by handle, ID, or `"parent"` (resolving directly to a subagent's immediate lead instead of root): it lands at the recipient's next step boundary like a steering message, without interrupting it, and wakes it if idle; `fyi` waits for its next turn. Messages arrive labeled as coming from a peer agent, and the user's instructions keep precedence; run `/tells` (or `/inbox`) in the TUI to inspect full incoming tells and automation/event payloads in a side panel. `claim` leases a shared resource such as the tailnet or a GPU before disrupting it. `board` provides a schema-free key/value blackboard scoped to the current root session tree (`set`, `get`, soft `archive` with full provenance, and opt-in `watch`/`unwatch` prefix notifications; goes dormant after 48h of inactivity rather than being wiped, and revives automatically on any read or write). Inspect active boards live via `/board` in the TUI or the read-only SSE web view served by `eventsd` at `/board`. Claims and active board/parent hints are ambient: on turn 1 (and after compaction), requests append one compact line naming them (after the history, so the prompt cache survives), so nobody has to check first, and ordinary work needs no claim. `who` lists sessions active in the last 12 hours (`liveHours`), and `tell` allows 10 messages a minute per sender. A message that waited in the recipient's inbox for a minute or more shows its age on delivery, for example "(sent 23 minutes before delivery)".

To pass on something you said, a session uses `tell` with `cosign: true`. In the TUI viewing the sender session (for a subagent, the subagent or its root session), a dialog shows the exact text to be delivered, the sender, and the recipient's title and ID, in full and scrollable. Press `y` to approve or `n` to reject. Keys pressed in the first moment are ignored, so typing ahead can't answer it. Escape defers the decision, and `/cosign` reopens the dialog. An approved message goes into the recipient as a user prompt, the same path as typing there, prefixed "(relayed from <sender>, approved by me)". A rejection, or no answer within 10 minutes (`cosignMinutes`), delivers nothing and tells the sender. The dialog is the only prompt: it is not a permission request, so permission rules and `--auto` can't answer it, and the tool waits on the dialog's answer, sent through the plugin's `dotagents.tell` RPC. Normal tells have lookalike relay prefixes and `<message>` tags in their text neutralized. An agent with shell access can still call the local API directly, so this guards the tool path, not the machine.

## Included

- alphaXiv for papers
- Context7 for current library documentation
- Firecrawl for web research
- agent-browser for headless browser automation (Lightpanda by default, Chrome when fidelity matters), plus optional `browse` MCP (`anomalyco/browse`, disabled by default) to drive your real browser (Chrome extension or Firefox/Zen BiDi)
- Optional `baku` pooled headless Blender MCP (`ba mcp`, disabled by default) + `baku` skill for Psychoscript 3D scene authoring and rendering
- Optional Linear, GitHub, and Notion integrations
- Optional SF Compute (`givemeanode`) MCP, disabled by default
- Optional [Financial Datasets](https://mcp.financialdatasets.ai/) MCP (`financialdatasets`: prices, filings, fundamentals), disabled by default. Enable it per project and sign in with `/mcps`
- Researcher, astra, neon, deepseek, watcher, and last-resort Claude (`opus`, `fable`) subagents, with gateway-aware routing for explore, general, title, and deepseek
- A short global working agreement
- `critique` for an independent critic loop (evidence, references, a quality bar) until only nitpicks remain
- `vdiff` for visual before/after and N-variant comparisons across web UI, native Rune/Omarchy apps, video, shaders, and renders, published as one self-contained optical comparator page (local or Zipline)
- `diverge` for tiered (`low` / `medium` / `high`) parallel explorations across isolated worktrees and frontier models (`astra`, `neon`, `deepseek`), compared in `vdiff`
- `events/` (`eventsd` + `emit` CLI + MCP-served `events:events` skill): a tiny local MCP Events (SEP-3415) + MCP Skills (SEP-2640) bus on `127.0.0.1:4731` with zero-token `watch_k8s`/`watch_command` watchers and a live `/board` SSE viewer, letting any local script, daemon, or job wake OpenCode event-triggered automations instantly without polling crons
- `distill-notes` for saving conversation insights with their reasoning, evidence, and decision status
- `sakuga` for making and checking any media (images, video, voice, 3D, sprite sheets) from inside a session. It's a separate project with its own CLI, linked in as a skill, and isn't published yet
- `tetracover` (`Tetraslam/tetracover`) for README overhauls, maintained as its own standalone skill repo and linked in externally
- `xurl` for X (Twitter) API access, plus its MCP bridge (`x`, disabled until `xurl auth`)
- [Tell](#tell): sessions that find each other, talk, and share resources
- `pr/` plugin (`pr_wait`, `review_threads`): block until PR checks and automatic reviewers finish (ignoring human-approval checks like `Owners`), and list/reply/resolve GitHub review threads in batches via `gh`
- `rift` OpenCode V2 worktree plugin (`github:anomalyco/rift#v0.0.13::path:plugins/opencode`, `copyAll: true`): instant copy-on-write workspaces (including `node_modules` / `target/`) on btrfs/APFS after `rift init`
- `llama/` plugin (`/llama`, `/llama pull`, `/llama fit`, `/llama unload`, `/llama update`) + `llama` skill + auto-discovered `llama` provider for a local `llama.cpp` router (`http://127.0.0.1:9931`) paired with `llmfit` for hardware-aware quant selection and automatic draft/vision sidecars
- `errata` skill: stress-test quantitative claims, plans, benchmarks, or conflicting sources by recomputing from primary data in executable code, enforcing unit/system-boundary honesty, exposing unexplained residuals, and isolating the assumptions that flip the conclusion
- [Artifacts](#artifacts) published as shareable pages
- `/scroll`: doomscroll the X timeline since last time; the agent reads it, keeps the ML and research, checks the big claims, and publishes the stories worth seeing as an artifact (needs the `x` MCP)
- Per-directory [mise](https://mise.jdx.dev/) tool versions and headless default shells (`DISPLAY`/`WAYLAND_DISPLAY`/`WAYLAND_SOCKET` stripped unless `KEEP_DISPLAY=1`) in `mise-shims/`; no effect without mise
- Soft-wrapped Helix editing
