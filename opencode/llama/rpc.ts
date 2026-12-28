import { Rpc } from "@opencode/plugin/rpc"

// Contract between the llama.cpp router server plugin (index.ts) and the TUI
// management commands (/llama in tui.tsx).

const model = {
  type: "object",
  properties: {
    id: { type: "string" },
    status: { type: "string" },
    source: { type: "string" },
    contextLength: { type: "number" },
    cudaMiB: { type: "number" },
    hostMiB: { type: "number" },
    modalities: { type: "array", items: { type: "string" } },
    hasDraft: { type: "boolean" },
    canRemove: { type: "boolean" },
  },
  required: ["id", "status", "source", "contextLength", "cudaMiB", "hostMiB", "modalities", "hasDraft", "canRemove"],
  additionalProperties: false,
} as const

const recommendation = {
  type: "object",
  properties: {
    name: { type: "string" },
    bestQuant: { type: "string" },
    fitLabel: { type: "string" },
    runMode: { type: "string" },
    estimatedTps: { type: "number" },
    memoryRequiredGb: { type: "number" },
    score: { type: "number" },
    category: { type: "string" },
    isMoe: { type: "boolean" },
    params: { type: "string" },
    ggufRepo: { type: "string" },
  },
  required: [
    "name",
    "bestQuant",
    "fitLabel",
    "runMode",
    "estimatedTps",
    "memoryRequiredGb",
    "score",
    "category",
    "isMoe",
    "params",
    "ggufRepo",
  ],
  additionalProperties: false,
} as const

const pullEvent = {
  type: "object",
  properties: {
    model: { type: "string" },
    state: { type: "string" },
    message: { type: "string" },
  },
  required: ["model", "state", "message"],
  additionalProperties: false,
} as const

export const Llama = Rpc.define({
  id: "dotagents.llama",
  methods: {
    list: {
      input: {
        type: "object",
        properties: { reload: { type: "boolean" } },
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          reachable: { type: "boolean" },
          url: { type: "string" },
          models: { type: "array", items: model },
          error: { type: "string" },
        },
        required: ["reachable", "url", "models"],
        additionalProperties: false,
      },
    },
    load: {
      input: {
        type: "object",
        properties: { model: { type: "string" } },
        required: ["model"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { ok: { type: "boolean" }, message: { type: "string" } },
        required: ["ok", "message"],
        additionalProperties: false,
      },
    },
    unload: {
      input: {
        type: "object",
        properties: { model: { type: "string" } },
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { ok: { type: "boolean" }, unloaded: { type: "array", items: { type: "string" } }, message: { type: "string" } },
        required: ["ok", "unloaded", "message"],
        additionalProperties: false,
      },
    },
    pull: {
      input: {
        type: "object",
        properties: { spec: { type: "string" } },
        required: ["spec"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          ok: { type: "boolean" },
          model: { type: "string" },
          draftSidecars: { type: "array", items: { type: "string" } },
          message: { type: "string" },
        },
        required: ["ok", "model", "draftSidecars", "message"],
        additionalProperties: false,
      },
    },
    remove: {
      input: {
        type: "object",
        properties: { model: { type: "string" } },
        required: ["model"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { ok: { type: "boolean" }, message: { type: "string" } },
        required: ["ok", "message"],
        additionalProperties: false,
      },
    },
    fit: {
      input: {
        type: "object",
        properties: {
          useCase: { type: "string" },
          limit: { type: "number" },
        },
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          ok: { type: "boolean" },
          models: { type: "array", items: recommendation },
          error: { type: "string" },
        },
        required: ["ok", "models"],
        additionalProperties: false,
      },
    },
    update: {
      input: { type: "object", additionalProperties: false },
      output: {
        type: "object",
        properties: { ok: { type: "boolean" }, message: { type: "string" } },
        required: ["ok", "message"],
        additionalProperties: false,
      },
    },
    start: {
      input: { type: "object", additionalProperties: false },
      output: {
        type: "object",
        properties: { ok: { type: "boolean" }, message: { type: "string" } },
        required: ["ok", "message"],
        additionalProperties: false,
      },
    },
    stop: {
      input: { type: "object", additionalProperties: false },
      output: {
        type: "object",
        properties: { ok: { type: "boolean" }, message: { type: "string" } },
        required: ["ok", "message"],
        additionalProperties: false,
      },
    },
  },
  events: {
    pull_event: { schema: pullEvent },
  },
})
