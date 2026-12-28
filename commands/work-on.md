---
name: work-on
description: Build one story, or the next few from a list, through every gate - plan, locked acceptance tests, build, checks, integration and independent reviews at the end - and park what needs a person.
license: MIT
metadata:
  kete-loom/version: "0.2.0"
  kete-loom/category: coding
  kete-loom/risk: runs-commands
  kete-loom/requires: "git, node"
  kete-loom/argument-hint: "<story id, or a description of which stories> [--max <n>]"
  kete-loom/owner: "Kete-org"
---

Deliver the work named below with the `story-delivery` skill. If that skill or `software-factory` isn't installed, say so, give the install command (`npx @ketecode/loom install --skill story-delivery,software-factory,work-item-tracking`) and stop; the gates don't exist without them.

- **One ID** (`ST-004`, `SHOP-88`): that story only.
- **A description** ("the ready must stories in EPIC-02"): list the matching stories in order, dependencies first, and ask before you start. Then take them one at a time, at most `--max` (default 3). A parked or failed story doesn't stop the rest, unless they depend on it. Stop after three stories in a row stop for the same reason.
- **Nothing named:** the next story of the active run. With no run, show the ready stories and ask.

Integrated means merged to the run's own integration branch. Never merge to the default branch, push, or set an item to done.

After the last story, have `spec-reviewer`, `code-reviewer` and `security-reviewer` check everything these stories changed, once and at the same time. In an active factory run leave that out: the run reviews each epic, and security before its release. Say which of the two it was.

Then give one line per story (integrated, parked or failed, with the reason), then the questions that wait for the user.

Work on: $ARGUMENTS
