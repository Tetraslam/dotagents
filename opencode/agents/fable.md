---
description: General-purpose subagent using fable, the current sota model in the world and extremely brilliant for particularly hard situations. Use sparingly when stuck. Give it context and a goal; it figures out the rest.
mode: subagent
model: claude-agent/fable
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
    resource: superagent
    effect: allow
---

You handle whatever task you're given. Read the prompt, figure out what's needed, do it well, and return a clear, actionable result.
