---
name: clean-room-rebuild
description: Reimplements an existing program, app or website from its observed behaviour without copying its code, by splitting the work into a study side that writes a behaviour spec with evidence, a review that strips copied expression from it, and a builder who gets only the spec, then proving the result with recorded original-versus-rebuild test cases and hidden ones. Use when a legacy tool with lost or unusable source must be rewritten to behave the same, a compatible replacement is needed for software you may not copy, or a rebuild must be shown to match the original.
license: MIT
compatibility: Any Agent Skills host. Needs Node 18+ for the parity script. A host with subagents makes the separation real; without them, use separate sessions.
metadata:
  kete-loom/version: "0.1.0"
  kete-loom/category: coding
  kete-loom/risk: runs-commands
  kete-loom/requires: "node"
  kete-loom/owner: "Kete-org"
---

# Clean-room rebuild

Two sides and a wall. The **study** side looks at the original and writes down what it does. The **build** side writes new code from that description and never sees the original. Then the two programs are compared case by case.

Neighbours: `reverse-engineering` for the study, `refactoring-safely` when you have the source and may change it, `user-story-writing` for new features, `browser-qa` for checking web flows.

A clean room lowers the risk of copying. It does not settle copyright, patents, trademarks or licence terms. For anything commercial, tell the user a lawyer should look at the plan before the study starts.

## 0. Choose how strict to be

Ask once, with the reason for the rebuild:

| Mode | The study side may | Use when |
|---|---|---|
| **Outside only** (default) | use the program as any user can: screens, output, files it saves, public documentation | the original belongs to someone else |
| **Look inside** | also read code, decompile, extract files | the user owns the original or the owner agreed in writing |

If the user owns the code outright and nothing stops them copying it, they don't need the wall. Say so, and use only steps 2, 5 and 6.

Decline to copy logos, art, fonts, music, brand names or long texts the user has no right to; use neutral placeholders. Decline rebuilds meant to pass as the original.

## 1. Set up the wall

- Two folders: `study/` (the original, captures, casebook, notes) and `build/` (new code). Only `spec/` crosses.
- The builder is a **fresh subagent or session**. Give it the paths of `spec/` and `build/` and nothing else: not the original's location, not your notes, not "it's basically a clone of X".
- Whoever read the original's code does not write or fix the rebuild. That includes you: once you have seen it, you are the study side for the rest of the job.
- A builder on the same machine *could* open `study/`. Where the host can deny paths, deny it; otherwise say in the report that the separation was by instruction only.

## 2. Record what the original does

For a command-line program, write cases that cover normal use, every option, empty and huge input, wrong input and exit codes, then record them:

```
node scripts/parity.js record cases.json spec/golden.json -- <original command>
```

This runs the original. Get the user's agreement first, and for a program you don't trust follow the running rules in `reverse-engineering`. A case whose output changes between two runs is refused: fix the clock, seed or input. It compares standard output, the exit code and whether anything went to standard error; check error texts and written files yourself.

For a screen: screenshots at three widths (for example 1440, 768, 390), each state (empty, loading, error, open menu), measured sizes, colours and spacing. For an API: requests and responses with secrets removed. For a game or tool with feel: a table of values with units and where each came from.

**Hold some back.** Before recording, move about a fifth of the cases, chosen at random, to `study/holdout.json`, and record them the same way into `study/holdout-golden.json`. The visible `golden.json` goes to the builder in `spec/`; it holds inputs and outputs, not the original's location. Never tell the builder what is held back. They show whether the builder built the behaviour or just the examples.

## 3. Write the spec

One file per area in `spec/`, following `references/spec-format.md`; load it before writing the first one. Every behaviour has an ID, a plain statement, an example, its evidence and its confidence. Mark guesses as guesses: "about 200 ms, estimated from a recording".

Describe **what**, never **how**. Not in the spec: the original's code or pseudocode, its internal names, its file layout, its comments, its exact texts beyond what compatibility needs. Data formats, protocol fields and exact messages that other software depends on may go in, with the reason.

## 4. Review the spec at the wall

A reviewer other than the author checks each entry before it crosses. Could someone have written this after only using the program? Does any sentence follow the original's code structure? Any internal names? Is it testable? Send it back rather than fixing it quietly, and note the date and reviewer in `spec/CROSSINGS.md`. That log is the record that the wall was kept.

## 5. Build

The builder works from the spec with `tdd-workflow`: one behaviour, one failing test, the code. `spec/golden.json` has the visible cases. When the spec is unclear it asks a written question; the study side answers by **changing the spec** and passing it through step 4 again, never with a code hint.

## 6. Prove it matches

```
node scripts/parity.js check spec/golden.json -- <new command>
```

Then have the `parity-checker` agent run `study/holdout-golden.json` and judge each spec entry in the running rebuild. Send failures back as behaviours ("B14: an empty file should exit 2"), not as the held-back input. A held-back case the builder has seen is spent: replace it.

Work in rounds: at most three, then stop and show the user what still differs. The same failure twice in a row means the spec is wrong or missing something, so go back to step 2 for that behaviour.

Three kinds of difference, and every one is listed:

- **Defect**: the rebuild is wrong. Fix it.
- **Intended**: the original has a bug or something you chose to drop. The user decides, and the spec records it.
- **Not comparable**: timing, randomness, a server that is gone. It stays unproven; never count it as a match.

## 7. Report

```
## Rebuild: <name>
Mode: outside only | look inside (<permission>)   Wall: separate sessions | by instruction only
Spec: <n> behaviours (<n> confirmed, <n> estimated)
Parity: visible <a>/<b>, held back <c>/<d>
Matches: <areas>
Differs on purpose: <ID, reason, who decided>
Defects left: <ID, what happens>
Not proven: <what could not be compared, and why>
```

"All cases pass" means these cases. Never write "identical" or "fully compatible".
