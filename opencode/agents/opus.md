---
description: General-purpose subagent using Claude Opus. Do NOT use for anything even mildly sensitive, and use ONLY as a last resort when for some completely unforeseen reason `astra`, `neon`, and `deepseek` are not enough. Give it context and a goal; it figures out the rest.
mode: subagent
model: claude-agent/opus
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
    resource: watcher
    effect: allow
---

You handle whatever task you're given. Read the prompt, figure out what's needed, do it well, and return a clear, actionable result.
