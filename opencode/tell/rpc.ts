import { Rpc } from "@opencode/plugin/rpc"

// The contract between tell's server part, which waits on a cosign, and its
// TUI part, which shows it to the user and answers.

const request = {
  type: "object",
  properties: {
    id: { type: "string" },
    sessionID: { type: "string" },
    rootID: { type: "string" },
    from: { type: "string" },
    to: { type: "string" },
    handle: { type: "string" },
    title: { type: "string" },
    text: { type: "string" },
    asked: { type: "number" },
  },
  required: ["id", "sessionID", "rootID", "from", "to", "handle", "title", "text", "asked"],
  additionalProperties: false,
} as const

const boardItem = {
  type: "object",
  properties: {
    key: { type: "string" },
    value: {},
    rev: { type: "number" },
    by: { type: "string" },
    handle: { type: "string" },
    updatedAt: { type: "number" },
    archived: { type: "boolean" },
    archivedBy: { type: "string" },
    archivedAt: { type: "number" },
    archiveNote: { type: "string" },
  },
  required: ["key", "rev", "by", "handle", "updatedAt"],
} as const

const boardSnapshot = {
  type: "object",
  properties: {
    rootID: { type: "string" },
    title: { type: "string" },
    directory: { type: "string" },
    createdAt: { type: "number" },
    lastActivityAt: { type: "number" },
    dormant: { type: "boolean" },
    activeCount: { type: "number" },
    totalCount: { type: "number" },
    items: { type: "array", items: boardItem },
  },
  required: ["rootID", "lastActivityAt", "dormant", "activeCount", "totalCount", "items"],
} as const

export const Tell = Rpc.define({
  id: "dotagents.tell",
  methods: {
    pending: {
      input: { type: "object", additionalProperties: false },
      output: { type: "object", properties: { requests: { type: "array", items: request } }, required: ["requests"] },
    },
    answer: {
      input: {
        type: "object",
        properties: { id: { type: "string" }, approve: { type: "boolean" } },
        required: ["id", "approve"],
        additionalProperties: false,
      },
      output: { type: "object", properties: { accepted: { type: "boolean" } }, required: ["accepted"] },
    },
    boards: {
      input: {
        type: "object",
        properties: { sessionID: { type: "string" } },
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          currentRootID: { type: "string" },
          boards: { type: "array", items: boardSnapshot },
        },
        required: ["boards"],
      },
    },
  },
  events: {
    asked: { schema: request },
    settled: {
      schema: { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false },
    },
    board_changed: {
      schema: { type: "object", properties: { rootID: { type: "string" } }, required: ["rootID"], additionalProperties: false },
    },
  },
})
