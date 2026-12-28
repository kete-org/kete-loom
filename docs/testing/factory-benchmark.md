# Benchmark: the software factory

Status, 2026-12-27: **one trial of brief 1, stopped by its budget; the rest is not run** and waits for a budget. What the tests prove without a model is listed at the end.

The trial used Claude Code 2.1.358 with its default model, a $9 limit and the code of commit `181904a`. It integrated two of three stories ($3.19 and $3.59) in about 15 minutes and 14 sessions, both in their first attempt, and stopped in the third. No epic or release check was reached. A separate check by hand, by the agent that set up the trial, found that the first two stories met their criteria, and that an amount of `0` is accepted although the brief asks for positive amounts; no test or review had noticed. There was no plain session to compare with, so this says nothing about what the factory adds.

## After the trial: more at the same time

On 2026-12-28 the factory was rearranged: a story's tests are written while it is planned, its code is reviewed with its epic instead of by itself, security is reviewed once at the end, and code that a merge doesn't change isn't checked again. **No model has run the new order yet.** A scripted agent that takes as long as the trial's sessions did was sent through the old and the new driver:

| | Old | New |
|---|---|---|
| Two stories, one at a time (the trial took 599 s) | 600 s | 404 s |
| The same, up to a release candidate | 844 s | 535 s |
| Three independent stories, `parallel: 3` | 339 s | 214 s |
| The same, up to a release candidate | 584 s | 379 s |

The epic's review counts as long as the story reviews it replaces. The checks of the epic and the release were never timed, so 60 seconds each is a guess. All stories in the replay pass at once; a refused plan or a repair adds time to both columns.

Version 0.12.0 has a mistake that the replay doesn't show, because its stories finish together: with `parallel` above 1, a story failed its checks as soon as another one was integrated before it.

## The three briefs

| | Brief | What it shows |
|---|---|---|
| 1 | A small command-line tool: reads a CSV of expenses, sums them by month and category, prints a table or JSON, and explains bad rows | the whole path on the smallest useful product |
| 2 | A web app with sign-in and a database: people lend each other tools, with roles, bookings and an overdue list | sessions, stored data, security review, evaluation in a browser |
| 3 | A feature in an existing repository: CSV export with filters, in an open-source app of a few thousand lines | following code it didn't write, without breaking it |

Write each brief before the first run and don't change it afterwards. Give each its own repository, the default settings, `parallel: 1` and a `spendUsd` limit.

## What to record

Run each brief at least once, and publish failures the same way as successes. Compare with one plain session given the same brief and the same budget. Without that, the result doesn't show what the factory adds.

| Brief | Date, version, model, host | Finished | Hours | Cost | **Cost per integrated story** | Passed first time | Times a person was needed | Problems a person found afterwards |
|---|---|---|---|---|---|---|---|---|
| 1, trial | 2026-12-27, `181904a`, Claude Code's default model | no: 2 of 3 stories, budget spent | 0.2 | $9.03 | $4.51 | 2 of 2 | 0 | 1 |
| 1, plain session | | not run | | | | | | |
| 2 | | not run | | | | | | |
| 2, plain session | | not run | | | | | | |
| 3 | | not run | | | | | | |
| 3, plain session | | not run | | | | | | |

`factory report` gives the sessions, the cost and the parked stories. "Passed first time" is a story integrated in its first attempt without going back to building.

## What is proven without a model

`tests/factory-run.test.js` drives the real engine, git and checks with a scripted agent:

- of six stories, four good ones are integrated, and a vague one and one that never works are parked
- a run killed halfway goes on without building a finished story twice
- a failed epic gets a repair story, is judged again, and ends in a release candidate
- independent stories overlap in time, and stories that share a file don't

`tests/trackers.test.js` holds Jira and Azure Boards to the same contract as the Markdown tracker, against imitations of their APIs. None of this says how good the code of a real model is.
