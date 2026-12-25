---
name: wait-what
description: Say the last answer again so it makes sense: plain words, the missing context first, and what is being asked of you.
license: MIT
metadata:
  kete-loom/version: "0.1.0"
  kete-loom/category: meta
  kete-loom/risk: read-only
  kete-loom/argument-hint: "[the part you didn't follow]"
  kete-loom/owner: "Kete-org"
---

The user didn't follow your last message. Say it again so that someone returning from a break could understand it. Change nothing and start nothing new.

- Begin with the context you left out: what we are working on, why, and where we are.
- Then the point, in plain words and short sentences. One idea per sentence.
- Use the project's own terms (its glossary if there is one). Explain any other term, abbreviation or label you made up, or drop it.
- Give one concrete example if the point is abstract.
- End with what you need from the user, if anything: the decision, the options, and what you recommend.

Don't repeat the same sentences more slowly, don't apologise, and don't make it longer than it needs to be. If explaining it shows that the earlier message was wrong, say that first.

If the user names a part below, explain only that.

Unclear part: $ARGUMENTS
