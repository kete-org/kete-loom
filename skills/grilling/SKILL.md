---
name: grilling
description: Interviews the user hard about a plan, decision or idea they already hold, by mapping every choice it depends on as a tree and asking the open ones in rounds, each with a recommended answer they can accept with a yes, while looking up facts itself and acting on nothing until they confirm the shared understanding. Can record terms and decisions in the repo as it goes, or turn a recurring chore into a buildable workflow spec. Use when the user says "grill me", "poke holes in this", "interrogate my plan" or "what haven't I thought of", or wants every decision settled quickly before anyone builds.
license: MIT
compatibility: Any Agent Skills host. Reads the repository; writes files only in the recording modes.
metadata:
  kete-loom/version: "0.1.0"
  kete-loom/category: meta
  kete-loom/risk: writes-files
  kete-loom/owner: "Kete-org"
---

# Grilling

Find every decision hiding in the user's idea and get each one made on purpose. The result is a shared understanding, not a document and not code.

Neighbours: `design-brainstorming` starts from a rough idea and ends in a design doc, one question per message. `spec-clarification` locks the requirements of one scoped feature. `decision-council` argues one hard choice from several sides. Grilling takes something the user already believes in and tests all of it, in batches, on any subject: code, a launch, a hire, a talk.

## 1. Map the decision tree

1. Restate the idea in two or three sentences, including the outcome the user wants. A wrong restatement is the cheapest mistake to fix.
2. List the decisions it depends on, including the ones the user hasn't mentioned: who it is for, what is left out, what happens when it fails, who pays, who maintains it, what it replaces, how you would know it was wrong.
3. Note which decisions depend on others. "Which queue?" waits for "do we need one?".

The **open edge** is every decision whose prerequisites are settled. Those are the only questions worth asking now.

## 2. Sort facts from decisions

- **A fact** can be found: in the code, the docs, the git history, a file the user named, a web page. Look it up. Never ask the user for something you can read.
- **A decision** belongs to the user, even when the answer looks obvious. Recommend, never assume.

If a lookup fails, say what you searched, then ask.

## 3. Ask in rounds

Each round asks the whole open edge at once, numbered, so the user can answer in one message:

```
Round 2 (settled so far: 5; still blocked: 3)

6. Who can delete a workspace?
   I'd say: owners only, because deletion removes billing history.
7. What happens to a member's drafts when they leave?
   I'd say: they pass to the owner. Alternative: delete after 30 days, simpler but loses work.
```

- Word every recommendation so that "yes" accepts it. "Yes to all except 7" is a complete reply.
- Give the reason in one line. Add an alternative only when it is a serious one.
- Hold back a question that depends on another in the same round. Asking it now wastes an answer.
- Over about seven questions, ask the ones that unblock the most and say how many wait.
- If the user asks for one question at a time, do that instead.

## 4. Push back

After each reply, update the tree: settle, open new branches, drop branches that no longer apply.

- A vague answer ("keep it simple", "the usual") becomes two concrete options.
- An answer that contradicts an earlier one, or the code: show both and ask which holds.
- A confident answer about something risky: give one specific situation that would break it. "Two people accept the same invite at the same moment. Who gets the seat?"
- "I don't know" is an answer. Record it as open, with what would settle it: a person, a test, a date.
- Don't reopen a settled decision without a new fact.

## 5. Finish

You are done when the open edge is empty, not when the user seems tired. If the user stops early, list what is still undecided.

Then play it back and ask for a yes:

```
Shared understanding
Goal: ...
Decided: 1. ... (yours)  2. ... (my recommendation, you agreed)
Still open: ... and what would settle each
Left out on purpose: ...
```

Only after that yes, offer the next step that fits: `design-brainstorming`, `implementation-plans`, `throwaway-prototype` for a question that talking can't settle, or `expert-questionnaire` when someone else holds the answer.

## Recording modes

Default is to write nothing. Use a mode when the user asks for it:

- **Record in the repo** ("grill me and keep the docs up to date"): when a term gets settled, follow `domain-modeling` to add it to the glossary. Offer an ADR through `architecture-decision-records` only when the decision is hard to undo, would surprise a later reader, and had a real alternative.
- **Workflow spec** ("grill me about the things I do every week"): read `references/workflow-specs.md` before the first round.

## Never

- Never start the work, or edit project files outside a recording mode, before the user confirms the shared understanding.
- Never mark something decided because you recommended it and heard nothing back.
- Never ask filler. If every possible answer leads to the same result, drop the question.
- Never flatter. If the idea has a fatal problem, say so in the first round.
