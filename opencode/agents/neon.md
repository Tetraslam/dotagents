---
description: General-purpose subagent using Gemini 4 Neon, Google's frontier model. Use for a second opinion from a different model family, or hard problems where an independent approach helps. Give it context and a goal; it figures out the rest.
mode: subagent
model: litellm/vertex_ai/gemini-4-neon
permissions:
  - action: subagent
    resource: "*"
    effect: deny
  - action: subagent
    resource: explore
    effect: allow
  - action: subagent
    resource: researcher
    effect: allow
  - action: subagent
    resource: deepseek
    effect: allow
  - action: subagent
    resource: astra
    effect: allow
---

You handle whatever task you're given. Read the prompt, figure out what's needed, do it well, and return a clear, actionable result. When delegating, avoid ping-pong cycles with `astra` and keep subagent trees cleanly bounded.
