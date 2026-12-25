---
name: decision-mapping
description: Keeps a shared map of the decisions standing between a big unclear goal and work that can be planned, as one index plus one ticket per decision with its type, blockers and answer, worked through one ticket per session and by several people or agents without collisions, until the way is clear enough to hand to planning. Use when an effort is too large and foggy for a single conversation or spec, such as a platform migration, a new product line or a rewrite where nobody can list the tasks yet, or when picking up such a map to resolve its next open decision.
license: MIT
compatibility: Any Agent Skills host. Stores the map as Markdown in the repo or as tickets in the project's tracker.
metadata:
  kete-loom/version: "0.1.0"
  kete-loom/category: meta
  kete-loom/risk: writes-files
  kete-loom/owner: "Kete-org"
---

# Decision mapping

For work where you can't yet write the plan, because the plan depends on choices nobody has made. The map holds decisions, not tasks. It is finished when someone could plan the work without having to stop and ask.

Neighbours: `project-roadmap` tracks phases of work you already understand. `spec-clarification` and `grilling` each fit in one sitting. If a single session could settle everything, use one of those and don't draw a map.

## The map

An index and one page per decision. In the repo: `.planning/maps/<name>/MAP.md` and `.planning/maps/<name>/NN-<slug>.md`. If the team decides things in a tracker, use a parent ticket and children through the matching integration skill, after the user approves creating them.

```markdown
# <Effort>
Destination: <what will be true when this effort is over, and what the map must make plannable>
Out of scope: <what we decided not to do, with the reason>

## Open
| # | Decision | Type | Waits for | Taken by |
|---|---|---|---|---|
| 04 | How do old invoices move? | research | - | Efua, 2026-03-02 |
| 05 | One database or two during the move? | talk | 04 | |

## Settled
- 01 Keep the current login: reasons in `01-login`

## Fog
- Reporting. We don't know yet what to ask. Look again after 04.
```

The index has one line per decision; reasoning lives on the decision's own page. **Fog** is for areas you can feel but can't phrase as a question yet. Don't invent precise questions to make it look tidy.

Each decision page: the question, why it matters, what is known, the type, what it waits for, and later the answer with its evidence and date.

| Type | Settled by | Who |
|---|---|---|
| `research` | reading code, docs or the web (`deep-research`, `codebase-onboarding`) | an agent alone |
| `try` | a measurement (`feasibility-spike`) or something to click (`throwaway-prototype`) | an agent builds, a person judges |
| `talk` | questions to the user (`grilling`) or an absent expert (`expert-questionnaire`) | a person |
| `errand` | something only a person can do, such as getting access or a quote | a person |

## Drawing it

1. Agree the destination first. If the user can't say it, that is the first decision.
2. Read what exists: code, ADRs, earlier plans. Decisions already made go under Settled with a link.
3. List the open questions you can phrase now and what each waits for. Put the rest in Fog.
4. Show the map, correct it with the user and stop. Drawing it is a session's work.

## Working it: one decision per session

1. Read the map, not every page. Take the named decision, or the first open one that waits for nothing and is not taken.
2. **Claim it before working**: write the name and date under "Taken by", and save or commit so others see it. In a tracker, assign it. If someone else holds it, choose another; ask before taking over an old claim.
3. Settle it by its type. For `talk`, the user must really answer. Never answer for them.
4. Write the answer on its page and move its line to Settled, with the reason in a few words.
5. Update the rest: what does this unblock, change or make pointless? Turn fog into questions where you now can. Move ruled-out work to Out of scope.
6. Stop. Report, and name the next decisions that are ready. A fresh session does the next one with a clear head.

Agents can work several `research` decisions at the same time if each has its own page and only one of them edits the index.

If an answer overturns a settled decision, mark the old one replaced, link both, and list what depended on it.

## Finished

When nothing is open and no fog lies between here and the destination, write a half-page summary of the settled decisions and hand it to `project-roadmap`, `/epic-decompose` or `implementation-plans`. Offer ADRs for the choices that are hard to undo.

## Never

- Never build the real thing from the map. If a decision seems to need finished code, it is a task for later or a `try`.
- Never settle more than the decision you took because the next looks easy. Note your idea on its page.
- Never delete a settled or rejected decision. The reason is what stops the argument from coming back.

## Report

```
Decision 04: <question> -> <answer>
Because: <evidence or who decided>
Changed on the map: <unblocked, added, dropped>
Ready next: <numbers and types>    Left: <open count>, fog: <count>
```
