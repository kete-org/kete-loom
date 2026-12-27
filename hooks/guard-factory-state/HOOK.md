---
name: guard-factory-state
description: During a software-factory run, stops hand edits to the run record, the contract a person signed and the locked acceptance tests. Does nothing when no run is active.
license: MIT
metadata:
  kete-loom/version: "0.1.0"
  kete-loom/category: security
  kete-loom/risk: read-only
  kete-loom/event: "pre-edit"
  kete-loom/owner: "Kete-org"
---

# Guard factory state

Runs before every file write or edit. During a run of the `software-factory` skill it blocks:

| Files | Who changes them |
|---|---|
| The run's `events.jsonl` and `state.json` (blocked at any time), and their copies and `contract.md` in `.planning/factory/<run>/` | the engine |
| The brief and `.planning/factory.json`, while a signed run is going | the user, after `factory.js pause`; they sign again |
| Locked acceptance tests, in the folder of the story being built | the tests' author, after `factory.js unlock-tests <story> --reason <why>` |

This is a seatbelt, not enforcement: a shell command can still write these files. The engine finds such changes by their hashes and refuses to go on.

Not available in Cursor, which has no documented hook before an edit.
