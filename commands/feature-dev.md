---
name: feature-dev
description: Build a feature end to end: plan it, implement it test-first, review it and verify it, stopping for approval between stages.
license: MIT
metadata:
  kete-loom/version: "0.3.0"
  kete-loom/category: coding
  kete-loom/risk: writes-files
  kete-loom/argument-hint: "[fast] <the feature>"
  kete-loom/owner: "Kete-org"
---

Build the feature below in stages. By default, stop after each stage, show the result, and wait for the user before starting the next.

**Fast mode.** If the request starts with `fast`, show each stage's result and carry on without waiting. Fast skips the routine stops, not the work: every stage still runs. Still stop and ask about anything that changes the scope, a public API, stored data or security, can't be undone, or leaves the machine (push, pull request, deploy, messages), and when a check or review still fails after three rounds.

**Run note.** Keep one note so the work survives a context reset: `.handoff/<branch>.md`, with `/` in the branch name written as `-`, or the place the project already keeps handoffs. If one exists for this feature, read it, check it against git and continue from its next step. Otherwise create it once the branch is settled, in the `session-handoff` format with this at the top, and update it after every stage:

```
## Run
Stage: <1-5 and name>   Mode: normal | fast
Next: <one concrete action>
Waiting on: <a question for the user, or nothing>
Evidence: <id: what, before file or output, after file or output>
Gates: <plan | review | checks>: <pass or fail> @<commit>
```

Leave the note uncommitted, and ask before committing it or changing `.gitignore`. A gate result counts only for the commit it names. No secrets in the note.

1. **Design.** If the feature is more than a small, well-defined change, agree the design first with the `design-brainstorming` skill (one question at a time, two or three approaches, approval per section). Skip this for small changes. In fast mode, ask only the questions whose answers change what gets built, and state the approach you picked.
2. **Plan.** Write the plan with the `implementation-plans` skill, or use the `planner` agent (otherwise plan it yourself): files to touch, tests to add, risks, and anything to ask. Ask the open questions now. For larger work, offer an isolated workspace with the `git-worktrees` skill. End the plan with a short evidence list: each screen, command or response the user will see change, and how to capture it.
3. **Build test-first.** Capture the "before" of every item on the evidence list ahead of the first source edit; a new feature's "before" is that it is missing, so write that. Then follow the `tdd-workflow` skill: a failing test for each behaviour, the smallest change that passes it, then refactor with the suite green. For a plan with several tasks on a host with subagents, run it with the `subagent-driven-development` skill. Keep to the plan; if the plan turns out wrong, stop and say so.
4. **Review.** Run `/review` (or the language reviewer agent, or `code-reviewer`) on the change. Fix what it finds that is in scope, and list the rest.
5. **Verify.** Run the project's checks with the `verification-loop` skill (or `/verify`) and report pass or fail per check. Capture the "after" of every evidence item on the final code, the same way as its "before".

Finish with a short summary: what changed, the before and after evidence, the tests added, the checks run, and anything left. Don't commit or push unless the user asks; when they want to wrap up, use the `finishing-a-branch` skill (or `/finish-branch`).

Feature: $ARGUMENTS
