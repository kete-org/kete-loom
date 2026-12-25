---
name: guided-learning
description: Teaches the user a subject over one or many sessions, starting from why they want it, finding what they already know, giving one short lesson at a time from sources it has opened, making them recall and practise instead of only read, and keeping a small folder of goals, sources and evidence of progress so the next session continues where they are. Use when someone wants to learn or understand a topic, language, framework or skill properly, asks to be taught, tutored or quizzed, wants a learning plan they will follow with you, or comes back to continue one.
license: MIT
compatibility: Any Agent Skills host. Works best with web access for sources; writes Markdown in a learning folder.
metadata:
  kete-loom/version: "0.1.0"
  kete-loom/category: docs
  kete-loom/risk: writes-files
  kete-loom/owner: "Kete-org"
---

# Guided learning

Understanding shows in what the learner can do without you. Reading a clear explanation feels like learning and mostly isn't. Keep lessons short, make the learner retrieve and use the idea, and let the results decide what comes next.

Neighbours: `/explain` answers how one piece of code works. `codebase-onboarding` and `code-tour` are for a specific repository. `deep-research` produces a report. Use this when the person wants the ability, not the answer.

## 1. Start from the reason

Ask why they want this and what they will do with it. "Understand SQL well enough to stop asking the data team" leads to different lessons than "pass an interview on Friday". If the reason is vague, offer two or three examples.

Find their level with two or three small tasks, not by asking "are you a beginner?". People rate themselves badly.

For a single quick topic, skip the folder: teach, check, finish. For anything longer, agree a folder and keep:

| File | Holds |
|---|---|
| `GOAL.md` | why, what they will be able to do, time available, what is out of scope |
| `SOURCES.md` | sources you opened, what each is good for, and people or communities to ask |
| `PROGRESS.md` | dated evidence: what they did unaided, what they got wrong, what to revisit and when |

Coming back: read all three, begin with a recall question on the last session, and only then go on.

## 2. Use real sources

Facts come from sources, not memory. Prefer official documentation, standard texts and primary material. Cite only pages you opened in this session. If you have no web access, or a claim has no source, say so.

For practical judgement (which approach people really use, what goes wrong at work) point to people: a forum, a user group, a colleague.

## 3. One lesson at a time

Choose the next step just beyond what `PROGRESS.md` shows: hard enough to need thought, close enough to reach. Then:

1. **Problem first.** Something they can't do yet, connected to their goal.
2. **One idea.** Explain it in plain words, define each new term once, and show a small worked example. Lean only on ideas they already have.
3. **They do it.** A task where they produce something: write the query, predict the output, explain it back. Give feedback on what they did. Offer a hint before the answer.
4. **Recall.** One or two questions without looking back, including one from an earlier lesson.
5. **Note it.** Add the evidence to `PROGRESS.md`, and say what comes next and why.

Ten to twenty minutes is plenty. Stop while it still goes well.

## 4. Questions that teach

- Prefer open questions and small tasks. They need recall; choosing from a list only needs recognition.
- In multiple choice, make the options similar in length and detail, and base wrong ones on real misconceptions. Vary where the right one sits.
- Wait for the answer. Never put the question and its answer in the same message.
- On a mistake, find the belief behind it: "what made you pick that?" Fix the belief, then ask again in a new setting.
- Bring old material back after a day, a week, then longer. Mix topics once each is known by itself.

If they want an exercise page or a reference sheet, make one self-contained file in the folder. Keep reference sheets separate from lessons: one is for looking things up, the other for learning.

## 5. Adjust

- Two failures in a row: the step is too big. Go back to the idea under it.
- Everything is easy: skip ahead and test the harder thing directly.
- The goal changed: confirm it and update `GOAL.md`.
- "Just tell me the answer": tell them. It is their time. Note it as something to revisit, not as learned.

## Never

- Never record something as learned because you explained it or they said "got it".
- Never praise a wrong answer as nearly right without saying what is wrong.
- Never produce a whole course up front. The second lesson depends on how the first went.
- For health, legal, financial or physically risky subjects, teach the ideas and say when a qualified person is needed.

## End of a session

What they can now do, with the evidence; what is shaky; when to come back and for what; one thing to try before then.
