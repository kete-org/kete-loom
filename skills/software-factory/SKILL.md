---
name: software-factory
description: Keeps the durable state of a long product build in which many stories go from ready to integrated across many agent sessions - which story is next, who holds it, which quality gates passed on which code, what is parked and why, and how much budget is left - in an engine that refuses any step whose gate has not passed. Use when the user wants a whole product or backlog built story by story under one signed contract, asks to start, resume, pause or check a factory run, or wants gates that an agent cannot declare passed by itself.
license: MIT
compatibility: Any Agent Skills host that can run shell commands. Needs git 2.31 or later and Node.js 18 or later.
metadata:
  kete-loom/version: "0.1.0"
  kete-loom/category: coding
  kete-loom/risk: runs-commands
  kete-loom/requires: "git, node"
  kete-loom/owner: "Kete-org"
---

# Software factory

Code runs the factory and models do the work. The engine in `scripts/` decides what comes next, checks every gate and counts the budget. You build, review and report.

Neighbours: `autonomous-loops` for one unattended task, `project-roadmap` for a plan in phases that a person drives, `subagent-driven-development` for one plan in one session.

## How a story moves

`ready → claimed → planned → tests_locked → building → verifying → reviewing → integrated`, then `released` when a person merges.

- `needs_info`: the story is too vague to build. A person answers.
- `parked`: it cannot go on without a person. The reason says what is needed.
- `failed`: this attempt did not work. The engine tries once more, then parks it.

A step is refused until its gate has passed on exactly the code being moved. A pass on other code does not count.

## Never

- Never edit `events.jsonl` or `state.json`. Every line carries a hash, so an edit stops the run.
- Never skip, delete or loosen a test, lower a threshold, or stub a result to pass a gate.
- Never retry a refused step unchanged. Read the reason and fix the cause.
