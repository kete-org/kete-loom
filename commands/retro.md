---
name: retro
description: Look back over this session for what slowed the agent down in this repo, and propose the few changes that would prevent it next time.
license: MIT
metadata:
  kete-loom/version: "0.1.0"
  kete-loom/category: meta
  kete-loom/risk: writes-files
  kete-loom/argument-hint: "[what felt slow or went wrong]"
  kete-loom/owner: "Kete-org"
---

Review this session to improve the environment the agent works in: the repo's docs, checks, scripts and tools. This is not a review of the code that was written, or of the person.

1. **Collect moments** from this session, with evidence: a command that failed and why, files opened before the right one was found, a correction from the user, a fact that had to be asked for, a slow or noisy command, an instruction that was read and changed nothing.
2. **Find what would have prevented each.** Take the first that fits:
   - A machine could catch it → a lint rule, type, test or hook (`/hookify`). Prefer this to any written rule.
   - The right place was hard to find → a pointer in `AGENTS.md`, a better name, a line in the README.
   - A fact lived only in someone's head → write it next to the code it concerns.
   - The agent couldn't see something (logs, a schema, a running page) → a script or read-only access.
   - A command was slow or printed too much → a narrower command, named in `AGENTS.md`.
   - An instruction was wrong, repeated or ignored → fix it or delete it.
   - A skill or rule itself fell short → log it with the `skill-observations` skill.
3. **Drop one-offs.** Keep a proposal only if it is likely to happen again and the fix costs less than the problem. Check that the file, rule or script doesn't already exist.
4. **Propose at most five**, best first: what happened (with the evidence), the exact change, where it goes, what it saves. Say so if the session went well and nothing is needed.
5. **Apply only what the user approves.** For a new check, show it failing on the original mistake and passing on the fix. Do not commit.

For one lesson you can already name, use `/learn`. For an incident in production, use `/postmortem`.

Notes from the user: $ARGUMENTS
