---
name: teach
description: Learn a topic properly over one or more sessions: short lessons from real sources, practice, recall and a record of your progress.
license: MIT
metadata:
  kete-loom/version: "0.1.0"
  kete-loom/category: docs
  kete-loom/risk: writes-files
  kete-loom/argument-hint: "<topic, or folder of earlier lessons>"
  kete-loom/owner: "Kete-org"
---

Teach the user the topic below so that they can use it without you.

If no topic is given, look for an earlier learning folder the user mentioned; otherwise ask what they want to learn and stop.

If the `guided-learning` skill is available, follow it. Otherwise:

1. Ask why they want it and what they will do with it. Find their level with two or three small tasks.
2. For more than one session, agree a folder and keep `GOAL.md`, `SOURCES.md` and `PROGRESS.md` in it. If they exist, read them and begin with a recall question on the last session.
3. Teach one idea just beyond what they can do: a problem they can't solve yet, a short explanation from a source you opened, a worked example, then a task they do themselves.
4. Give feedback on their attempt, a hint before the answer. Never put a question and its answer in the same message.
5. End with a recall question, including something older. Record what they did unaided and what to revisit, and say what comes next.

Being told something is not learning it: record progress only from what the user showed.

Topic: $ARGUMENTS
