---
name: factory
description: Plan, run, check, pause, resume or stop a software factory run that takes a brief to a release candidate through signed scope, locked tests, independent reviews and epic and release gates.
license: MIT
metadata:
  kete-loom/version: "0.1.0"
  kete-loom/category: coding
  kete-loom/risk: runs-commands
  kete-loom/requires: "git, node"
  kete-loom/argument-hint: "plan <brief> | auto | guided | status | pause | resume | stop | report"
  kete-loom/owner: "Kete-org"
---

Use the `software-factory` skill. If it isn't installed, say so, give the install command (`npx @ketecode/loom install --skill software-factory,story-delivery,brief-intake,work-item-tracking,verification-loop`) and stop. `engine` below is the command-line program that skill describes.

| First word | Do |
|---|---|
| `plan <brief>` | Take the brief to a contract that is ready to sign, following the skill's planning reference. Build nothing. |
| `auto` | Run the loop in the skill. If the contract isn't signed, show it and ask once; after that, no more questions. |
| `guided` | The same loop, but show each plan and each integration and wait for a yes. |
| `status` | `engine status`: one line per epic, what is in progress, what is parked and the question for each, budget used. Change nothing. |
| `pause` | `engine pause`. Finish or commit the step you are in first. |
| `resume` | Show why it stopped and what is parked, then ask the user to confirm. `engine resume`, then the loop. |
| `stop` | Say what is unfinished, ask, then `engine stop`. A stopped run can't be started again; its branches stay. |
| `report` | `engine report`, then show the first lines and what needs a person. |

With nothing after the command: `status` if there is a run, otherwise ask for the brief.

If the user wants it to run without a session open, give them the command to start themselves: `npx @ketecode/loom factory run --dry-run`, then without `--dry-run`.

The mode is part of the signed contract (`mode` in `.planning/factory.json`). If the user asks for the other one, change it there and let them sign again.

Request: $ARGUMENTS
