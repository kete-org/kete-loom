---
name: grill-me
description: Get interviewed about a plan or idea until every decision in it is made, in rounds of questions you can answer with a yes.
license: MIT
metadata:
  kete-loom/version: "0.1.0"
  kete-loom/category: meta
  kete-loom/risk: writes-files
  kete-loom/argument-hint: "<plan, idea or file> [and keep the docs updated]"
  kete-loom/owner: "Kete-org"
---

Interview the user about the plan or idea below until nothing important is left undecided. Do not start the work.

If nothing is given, use the plan already in this conversation. If there is none, ask what to grill them on and stop.

If the `grilling` skill is available, follow it. Otherwise:

1. Restate the idea and its goal in two or three sentences.
2. List the decisions it depends on, including ones the user hasn't mentioned, and which wait for others.
3. Look up every fact you can find in the code, docs or files. Ask only for decisions.
4. In each round, ask all the questions whose prerequisites are settled, numbered, each with a recommended answer and a one-line reason, worded so "yes" accepts it. Hold back questions that depend on others in the round.
5. After each reply, update the list. Turn vague answers into concrete options, and test risky ones with a specific situation that would break them.
6. When no open question is left, play back the goal, the decisions, what is still open and what was left out, and ask for a yes. Suggest a next step only after that.

Write no files unless the user asked to keep the docs updated. Then add settled terms to the project's glossary (`domain-modeling` skill), and offer an ADR for a choice that is hard to undo, surprising and had a real alternative.

Plan or idea: $ARGUMENTS
