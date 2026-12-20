---
name: llama
description: Manage local LLMs running on `llama.service` (`llama.cpp` router on `127.0.0.1:9931`) using `llmfit` for hardware-aware quant selection, automatic draft/vision sidecars (`mmproj`, `dspark`, `dflash`, `mtp`, `eagle3`), and `~/.config/llama/models.ini` presets. Use whenever the user asks to add, find, download, benchmark, tune, unload, remove, or update a local LLM.
---

# Local LLMs (`llama.cpp` router + `llmfit`)

Local models on this machine are served by a single `systemd --user` router daemon (`llama.service`) on `http://127.0.0.1:9931`, speaking OpenAI (`/v1/chat/completions`, `/v1/embeddings`, `/v1/rerank`) and Anthropic (`/v1/messages`) APIs, plus a built-in WebUI + Discover browser at `http://127.0.0.1:9931`.

OpenCode discovers models from `http://127.0.0.1:9931/v1/models` automatically under the `llama` provider, and exposes `/llama` in the TUI.

## Paths and invariants

- **Daemon**: `systemctl --user status|restart llama.service` (`~/.config/systemd/user/llama.service`).
- **Presets**: `~/.config/llama/models.ini` (plain INI; reload live with `curl -s 'http://127.0.0.1:9931/models?reload=1'`).
- **HF cache**: `~/.cache/huggingface/hub` (all models pulled via `POST /models` or `llama download`).
- **Local GGUFs**: `~/.local/share/llama/models` (served via `--models-dir`; single `.gguf` at root or multimodal/sharded models in a subdirectory with their `mmproj`).
- **Binary updates**: `llama update && systemctl --user restart llama.service` (pulls latest upstream CUDA build for day-0 architectures).

## Workflow: adding a model

When the user asks to add a model (by task like "best local coding model" or by name like "add Qwen 3.6 35B"), follow these steps:

### 1. Check live hardware and fit with `llmfit`

Always probe actual machine capacity rather than guessing:

```sh
llmfit system
# For a task-based request (coding, reasoning, chat, multimodal, general):
# Note: filter to `.format == "gguf"` and skip `-bnb-4bit`/`-awq`/`-gptq` entries!
llmfit recommend --force-runtime llamacpp --use-case coding --limit 100 --json \
  | jq '[.models[] | select(.format == "gguf") | select(.name | test("-(bnb-4bit|awq|gptq|mlx)"; "i") | not) | {name, params: .parameter_count, best_quant, fit: .fit_label, mode: .run_mode, tps: .estimated_tps, mem_gb: .memory_required_gb, score, gguf_sources}] | .[:15]'
# For a specific model family or target context:
llmfit search "<query>" --cli
llmfit plan "<org/model>" --context 32768 --json
```

Pay attention to:
- `run_mode` (`GPU` vs `MoE` hybrid CPU+GPU offload) and `memory_required_gb` vs actual free VRAM (`llmfit system`).
- On a 12 GB discrete GPU + 30 GB RAM laptop: dense models up to ~9-10 GB fit pure VRAM (`Q4_K_M` / `UD-Q4_K_XL` / `Q6_K`), while MoE models (like Gemma 4 26B-A4B or Qwen 30B-A3B) run great in hybrid GPU+RAM offload at 20-40+ tok/s.

### 2. Pick the right Hugging Face GGUF repo, quant, and sidecars

Prefer trusted quantizers in this order:
1. **`ggml-org`** (official llama.cpp releases, best sidecar naming for `mmproj`/`dspark`/`dflash`/`mtp`/`eagle3`)
2. **`unsloth`** (Unsloth Dynamic 2.0 `UD-*` quants such as `UD-Q4_K_XL`, `UD-Q3_K_XL` — higher quality per bit than vanilla `Q4_K_M`, often ships `mmproj` and `dspark`/`mtp`)
3. **`bartowski`** (reliable imatrix quants: `IQ4_NL`, `Q4_K_M`, `Q5_K_M`, `Q6_K`)
4. **`lmstudio-community`** (clean `Q4_K_M` / `Q4_0` QAT builds)

Inspect the exact files and byte sizes in the repo before pulling (no guessing filenames):

```sh
curl -sf "https://huggingface.co/api/models/<owner>/<repo>/tree/main?recursive=true" \
  | jq '[.[] | select(.path | endswith(".gguf")) | {path, gb: ((.lfs.size // .size // 0) / 1073741824 * 100 | round / 100)}]'
```

Check specifically for:
- Exact quant tag (e.g. `UD-Q4_K_XL`, `Q4_K_M`, `Q4_0`, `IQ4_NL`, `Q6_K`, `Q8_0`) that fits the VRAM/RAM budget with >= 1.5 GB VRAM headroom.
- Any vision projector (`mmproj-*`) or speculative draft sidecars (`dspark-*`, `dflash-*`, `mtp-*`, `eagle3-*`).
- Recommended sampling parameters on the model card (`temp`, `top-p`, `top-k`, `min-p`, `presence-penalty`) if non-default.

### 3. Pull through the router with all sidecars enabled

Always pull through the running router so it handles resume, caching, and sidecar resolution cleanly:

```sh
curl -sf -X POST http://127.0.0.1:9931/models \
  -H "Content-Type: application/json" \
  -d '{"model":"<owner>/<repo>:<QUANT>","sidecars":["mmproj","dspark","dflash","mtp","eagle3"]}'
```

Monitor progress over SSE until `download_finished` (or `download_failed`):

```sh
curl -sN http://127.0.0.1:9931/models/sse
```

`llama.cpp` automatically fetches whichever of those sidecars the repo ships and ignores the rest.

### 4. Wire draft sidecars & model-card settings into `~/.config/llama/models.ini`

If the repo shipped a draft sidecar (`dspark`, `dflash`, `mtp`, or `eagle3`), or the model card specifies special sampling / context / MoE flags, add a section to `~/.config/llama/models.ini`:

```ini
[<owner>/<repo>:<QUANT>]
hf-repo = <owner>/<repo>:<QUANT>
hf-repo-draft = <owner>/<repo>
# For MoE models that partially offload to CPU RAM (set to P-core count / P+E threads):
threads = 6
threads-batch = 12
# For Engram / per-layer-embedding models (e.g. Qwen4):
load-mode = mmap
lazy-mode = on
# Optional model-card sampling overrides:
# temp = 1.0
# top-p = 0.95
# top-k = 20
# min-p = 0.0
```

Notes verified on this machine:
- Setting `hf-repo-draft = <owner>/<repo>` without `--spec-type` auto-selects top-level sidecars (`dspark` > `dflash` > `eagle3` / `mtp`). If a repo nests draft files in a subfolder (e.g. Unsloth's `MTP/dflash-*.gguf`), `POST /models` will not auto-pull them — download the file directly into `~/.local/share/llama/drafts/` and set `model-draft = /home/tetraslam/.local/share/llama/drafts/<file>.gguf` and `spec-type = draft-dflash` (or `draft-mtp` / `draft-dspark` / `draft-eagle3`).
- On hybrid Intel CPUs (6 P-cores + 8 E-cores on this laptop), `llama.cpp` defaults to `n_threads = 3` — explicitly setting `threads = 6` and `threads-batch = 12` dramatically improves CPU-offloaded MoE speed (measured ~39 tok/s decode and ~42 tok/s prefill on Qwen4-35B-A3B once mmap-warm). Always verify any new preset key against `llama serve --help` and test a full `systemctl --user restart llama.service` (not just `?reload=1`, which can fail silently while leaving old state in memory).
- Never combine `override-tensor = ...` with `fit = on`: `common_fit_params` aborts auto-fitting when user tensor overrides are set. Rely on `lazy-mode = on` (plus `load-mode = mmap`) for Engram / PLE offloading instead.

Reload presets without restarting the daemon:

```sh
curl -sf "http://127.0.0.1:9931/models?reload=1" | jq '[.data[] | {id, status: .status.value, source}]'
```

### 5. Verify load, inference, and unload

Confirm the model actually fits, runs with expected tok/s, and then unload it if the user isn't chatting with it immediately so VRAM stays free:

```sh
curl -sf http://127.0.0.1:9931/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{"model":"<model-id>","messages":[{"role":"user","content":"Reply with OK."}],"max_tokens":32,"temperature":0}' \
  | jq '{model, content: .choices[0].message.content, reasoning: .choices[0].message.reasoning_content, prompt_tps: .timings.prompt_per_second, gen_tps: .timings.predicted_per_second}'

curl -sf -X POST http://127.0.0.1:9931/models/unload \
  -H "Content-Type: application/json" \
  -d '{"model":"<model-id>"}'
```

Report back: exact model ID, quant, size, whether a draft/vision sidecar attached, measured VRAM/RAM usage (`GET /models`), and real prompt/gen tok/s.

## Troubleshooting

- **New / day-0 architecture fails to load ("unknown model architecture")**: run `llama update && systemctl --user restart llama.service` and retry.
- **OOM when loading with MTP/DFlash draft sidecar**: bump `fit-target` for that model in `~/.config/llama/models.ini` (e.g. `fit-target = 2560`), or lower `fit-ctx = 16384`.
- **Inspect daemon logs**: `journalctl --user -u llama.service -n 60 --no-pager`.
- **Delete a cached HF model**: `curl -sf -X DELETE http://127.0.0.1:9931/models -H 'Content-Type: application/json' -d '{"model":"<id>"}'` and remove its section from `~/.config/llama/models.ini`.
