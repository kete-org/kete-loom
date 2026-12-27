# Benchmark: the software factory

Status, 2026-12-27: **not run.** It needs real model runs and waits for a budget. What the tests prove without a model is listed at the end.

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
| 1 | | not run | | | | | | |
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
