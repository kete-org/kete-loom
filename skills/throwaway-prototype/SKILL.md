---
name: throwaway-prototype
description: Builds a quick clickable prototype to settle one design question by trying it, either a single self-contained HTML page that lets anyone press buttons and watch a state model or set of rules react, or several structurally different versions of a real screen switched from a bar on the page, then records the answer and keeps the prototype out of the main branch. Use when talking no longer settles how something should behave or look, when the user wants to play with a flow, state machine or pricing rule before building it, or asks to see a few versions of a page inside their own app.
license: MIT
compatibility: Any Agent Skills host. A logic prototype needs only a browser; a screen prototype uses the project's own dev server.
metadata:
  kete-loom/version: "0.1.0"
  kete-loom/category: coding
  kete-loom/risk: writes-files
  kete-loom/owner: "Kete-org"
---

# Throwaway prototype

Some questions can't be answered by discussion. Build the smallest thing the user can click, let them react, write down what they learned, and take it away again.

Neighbours: `feasibility-spike` asks *can this work* and measures it (speed, an API's limits). This skill asks *is this what we want*. `design-brainstorming` has static mockups for ideas with no app behind them yet.

## 1. Name the question

Write it in one line and show it: "Can a paused subscription be upgraded, and what does the customer see?" If there are several, take the one that would change the most work. No question, no prototype: **stop and ask**.

| The question is about | Build | Read first |
|---|---|---|
| Rules, states, order of events | One HTML page over a pure logic module | `references/logic.md` |
| Layout, hierarchy, what a screen feels like | Several versions on the real page | `references/screens.md` |

## 2. Rules for both

- **Marked as throwaway.** `prototype` in the file or route name and a comment on the first line with the question.
- **Isolated.** On a branch named `prototype/<topic>`. If the user has uncommitted work, ask before switching, or use a separate worktree.
- **One step to open.** Double-click a file or run one existing command.
- **Fake data, no real effects.** State in memory, writes go to a stub. Never real customer data, credentials, payments or messages.
- **No polish.** No tests, no error handling beyond keeping it running, no new dependencies, no abstractions.
- **Accessible enough to try.** Real buttons, labels and readable contrast, so everyone asked can use it.

Check it yourself before handing it over: open it, click every path, look for console errors.

## 3. Hand it over

Give the path or address, the question, and two or three things to try, including the awkward case. Then wait. "Wait, that shouldn't be possible" is the result you wanted. So is "the header from B with the list from C".

Change it as the user reacts. When a new question appears, say so and decide together whether it belongs here.

## 4. Record and remove

1. Write the answer where the work will look for it (the design doc, the ticket, an ADR): the question, what was tried, the decision and why, and the branch name.
2. Keep the prototype on its branch, committed only if the user agrees. Nothing from it goes to the main branch.
3. Build the real thing properly, with tests, through `tdd-workflow` or `implementation-plans`. A pure logic module may be carried over once it has tests. Screens are rewritten.

## Never

- Never merge prototype code because it "already works".
- Never let a prototype touch production data or send anything outside.
- Never call the question answered on your own opinion. The user's reaction is the evidence.

## Report

```
Question: ...
Tried: <versions or scenarios>
Answer: <decision, in the user's words where possible> | still open: <what is missing>
Recorded in: <path or ticket>    Prototype: <branch and path>
```
