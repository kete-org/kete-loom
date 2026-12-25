---
name: skill-authoring
description: Creates or improves an Agent Skill (a SKILL.md folder) so it loads reliably and works unchanged in Claude Code, Codex, OpenCode, Cursor, Gemini CLI, GitHub Copilot, Kete Code and Kiro, including portable frontmatter, a tight trigger description, short instructions, helper scripts and trigger evals. Use when the user wants to write a new skill, turn a repeated workflow into a skill, or fix a skill that triggers at the wrong time.
license: MIT
compatibility: Any Agent Skills host.
metadata:
  kete-loom/version: "0.3.1"
  kete-loom/category: meta
  kete-loom/risk: writes-files
  kete-loom/owner: "Kete-org"
---

# Skill authoring

A good skill is found at the right moment and followed exactly. Two things decide that: the **description** (routing) and the **body** (execution).

## 1. Capture the workflow

Ask, or extract from the conversation:

- What task does the skill handle, and what does "done" look like?
- 3–5 real requests that should load it, and 3–5 similar requests that should **not**.
- The steps an expert follows, the decisions they make, and where they stop and ask.
- Which parts are deterministic (better as a script) and which need judgment (instructions).

If the workflow is a single fact or a one-line rule, it belongs in `AGENTS.md`, not a skill. Say so.

## 2. Write the frontmatter

Use exactly this shape; it is the subset every host accepts. Details are in `references/frontmatter.md`.

```yaml
---
name: kebab-case-name            # equals the folder name, max 64 chars
description: <What it does, in one sentence>. Use when <the situations and phrasings that should load it>.
license: MIT
compatibility: <tools, network or OS it needs>
metadata:
  kete-loom/version: "0.1.0"
  kete-loom/category: coding     # coding | testing | security | integrations | devops | data | ai | docs | business | compliance | meta
  kete-loom/risk: read-only      # read-only | writes-files | runs-commands | network
  kete-loom/requires: "git"      # optional, comma-separated CLIs
---
```

The description is the only thing a host reads before deciding to load the skill. Make it:

- **Specific**: name the task, the objects and the outputs ("Paystack webhooks", not "payments stuff").
- **Triggerable**: list the situations and words users actually say after "Use when".
- **Distinct**: if another skill's description overlaps, sharpen both so a router can tell them apart.
- One line, 80–1024 characters.

## 3. Write the body

- Under 300 lines. Put long material in `references/` and say exactly when to read each file: every pointer names its trigger ("load the migration reference before writing the migration"), so the agent loads it at that moment and not up front. A pointer with no trigger gets read eagerly or never.
- Numbered steps for procedures; checklists for reviews; a fixed format for the final report.
- Say where to stop and ask the user, and what never to do.
- End each step with a finish line the agent can check and that covers everything: "every changed file has a test or a stated reason", not "review the tests". Vague finish lines are where agents stop early.
- Say what to do rather than what to avoid where you can. Naming the unwanted behaviour brings it to mind; keep "never" for real hazards.
- Cut any line that wouldn't change what the agent does ("write clean code"), and any rule stated twice.
- Describe actions by capability ("run the test command", "search the codebase"), not by one host's tool names, so every host can follow them.
- Move deterministic work into `scripts/`: one task per script, clear output, non-zero exit on failure, only tools listed in `kete-loom/requires`, with a shebang and `chmod +x`.

## 4. Write trigger evals

Create `evals/triggers.json` with at least 3 `should_trigger` and 3 `should_not_trigger` prompts. Make the negatives **near misses**: same domain, different job. These are what catch an over-broad description.

Write prompts the way users actually type them, not as tidy restatements of the description:

- Real detail: file names, column or table names, an error message, a line of backstory ("our finance team exports this every Monday...").
- Real register: casual phrasing, abbreviations, the odd typo, no mention of the word "skill".
- Real size: a task with several steps. A one-step request ("read this PDF", "what does this regex do") is often handled directly without consulting any skill, however good the description is, so it measures nothing.

If the skill must trigger reliably, tune the description against these prompts with a train and held-out split, as in `references/description-tuning.md`.

## 5. Check it

In a Kete Loom checkout:

```
npm run lint        # spec checks: frontmatter, length, references, evals
npm run eval        # eval file checks
npm run eval:live   # routes every prompt through a model, like a host does
```

Outside the repo, apply the checklist in `references/frontmatter.md` by hand. Then install locally and try the real prompts in at least two hosts:

```
npx @ketecode/loom install --project --skill <name> --link
```

## 6. Pressure-test the behaviour

Trigger evals prove the skill loads; they don't prove the agent obeys it when obeying is inconvenient. For any skill that enforces a discipline (test first, verify before claiming done, ask before deleting), test its behaviour too:

1. Before writing the body, run a realistic scenario **without** the skill and record what the agent does and the exact words it uses to justify shortcuts.
2. Write the body against those observed failures, not imagined ones.
3. Re-run the scenario **with** the skill under combined pressure: time, sunk cost, authority.
4. For every new excuse, add an explicit counter and a row in a rationalisation table. Repeat until the agent complies in every scenario.

Keep the scenarios in `evals/behavior.json` so `node scripts/run-behavior-evals.js --live --skill <name>` re-runs them with and without the skill. Scenario templates, the pressure list and the table format are in `references/pressure-testing.md`. Skip this for pure reference skills (API tables, syntax guides).

## 7. Improving an existing skill

1. Snapshot the current version before editing (copy the folder somewhere outside the repo, or keep the commit hash). The baseline for an improvement is **the old version**, not "no skill".
2. Run the old and the new version on the same scenarios in the same batch, so model and date differences don't masquerade as an improvement.
3. Read the transcripts, not only the final outputs:
   - Every run wrote the same helper script or command sequence → bundle it in `scripts/` and tell the body to call it.
   - Runs spent steps on an instruction that changed nothing in the result → cut that instruction.
   - Runs ignored or over-applied a rule written as ALL-CAPS "MUST" or "NEVER" → rewrite it as a plain rule with the reason ("Use `RAW`, because user text starting with `=` becomes a formula"). A reason generalises to cases the rule didn't name; shouting doesn't.
4. Keep the change only if the new version does at least as well as the old one on every scenario. Otherwise revert that part.

## 8. Iterate on misses

- Skill didn't load → the description is missing the user's words or the situation. Add them.
- Loaded when it shouldn't → the description is too broad. Narrow it and add the prompt as a negative eval.
- Loaded but did the wrong thing → the body is ambiguous at that step. Add a rule or an example there.
- Loaded, the rule was clear, and the agent broke it anyway, twice → wording is not the problem. Replace the rule with a barrier: a hook that refuses the action (`/hookify`), a script that is the only way to do the step, or a default that makes the wrong path unavailable. A third, louder rewording won't hold either.

Bump `kete-loom/version` on every change: patch for wording, minor for new steps, major when behaviour changes.
