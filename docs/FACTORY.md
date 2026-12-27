# The software factory

Give it a product brief. It writes the backlog, asks for one signature, builds story after story with tests it can't quietly change, judges every epic in the running product, and stops at a release candidate. You review and merge that.

**Status: preview.** The engine, the trackers and the unattended runner are covered by tests that use a scripted agent and imitations of the Jira and Azure APIs. No complete run with a real model has been measured yet, and neither tracker adapter has met a live site. The [benchmark](testing/factory-benchmark.md) says what is still unknown.

## Install

```bash
npx @ketecode/loom install --profile factory
```

It has to come from `npx`. The plugin directories only take Markdown, and this one brings programs. You need Node.js 18 or later and git 2.31 or later.

The profile adds the safety hooks. Hooks are for your user only, so with `--project` they are left out. Turn on branch protection for `main` as well: the hooks catch slips, and only your Git host can enforce the rule.

## Quick start

```bash
# In your agent. It asks its questions, then shows the contract.
/factory plan docs/brief.md

# In a terminal: read the contract, then type the run's name to sign it.
npx @ketecode/loom factory sign

# With the session open ...
/factory auto

# ... or without one. The dry run shows what is missing, and starts nothing.
npx @ketecode/loom factory run --dry-run
npx @ketecode/loom factory run
```

Try it on something small, in a repository you can throw away, with a low `budget`.

### Where the stories live

Set this in `.planning/factory.json` before you sign.

| Tracker | Settings | Sign-in |
|---|---|---|
| Markdown files (default) | none. Stories are in `.planning/backlog/`, with a `BOARD.md` | none |
| Jira Cloud | `"tracker": { "kind": "jira", "project": "ABC" }` | `JIRA_SITE`, `JIRA_EMAIL`, `JIRA_API_TOKEN` |
| Azure Boards | `"tracker": { "kind": "azure-boards", "project": "Web Shop" }` | `AZURE_DEVOPS_ORG`, and `AZURE_DEVOPS_TOKEN` or `AZURE_DEVOPS_EXT_PAT` |

Tokens come from your environment and are never written down. In an unattended run the agents that build don't get them, and neither do your project's own checks. Those agents get no variable that looks like a secret, except their own sign-in; `--pass-env NAME` adds one. In an open session the agent works in your shell, so it can read whatever that shell holds.

The factory only sees Jira and Azure items with the label `kete`. More in [`cloud.md`](../skills/work-item-tracking/references/cloud.md). To publish the brief and the report, name a Confluence space or an Azure wiki under `wiki`.

## A brief that works

The factory builds what the brief says, so vague words cost money. Cover:

- who has which problem, and the one thing the product must do well
- the user roles and what each may do
- the main flows step by step, including what happens when a step fails
- what is stored, what is sensitive, and how long it is kept
- services it talks to, and whether a test account exists
- the stack you require, or "you choose"
- what is out of scope
- **3 to 10 things you will try at the end, and what you should see**

`/factory plan` checks the brief and asks about gaps before it writes any story.

## The contract

One page: scope, tracker, checks, budget, limits, and what the factory may do by itself. Signing covers the brief, the settings and every must story. If one of them changes, work stops until you sign again. An unattended run that is going stops too; start it again to use the new terms.

An approval in the chat is enough for a run you watch. An unattended run needs `factory sign` at a terminal, because a model could claim that you said yes.

The settings are in [`config.md`](../skills/software-factory/references/config.md).

## What has to pass

| When | Gate | Who judges |
|---|---|---|
| Each story | plan | an agent that did not write it |
| | acceptance tests exist, fail first, and are locked | the engine |
| | build, lint, your tests and the locked tests | the engine, by running them |
| | does it meet the story, is the code sound, is it safe | an agent that did not build it |
| | everything again after the merge, before the branch moves | the engine |
| Each epic | every criterion, by using the product | an agent that did not build it |
| Release | a clean clone sets up and passes everything, no TODOs left | the engine |
| | the whole product, security, documents | agents that did not build it, plus scanners |

A failed epic becomes new small stories, up to three rounds. Then it waits for you.

## When something needs you

- **A question.** The story is parked with the question, and the rest goes on. `factory status` lists them; `factory answer <story>` puts it back.
- **You changed your mind.** Cancel or edit the story in the tracker. The factory notices before the next claim and before every merge. `factory pause` stops new work.
- **It was killed, or the laptop slept.** Run the same command again. Finished stories are not built twice. If the record itself is damaged, `factory rebuild` makes it new from the log.
- **`same_failure`.** Several stories stopped for the same reason, so the setup is probably broken. Fix that, then `factory resume`.
- **Undo.** Nothing is on `main`. Each story is one merge commit on the run's integration branch.

Exit codes of `factory run`: 0 release candidate ready, 2 only parked work is left, 3 the budget is spent, 4 failed or not ready, 130 interrupted.

## What it costs

A story that goes well takes five agent sessions: plan, plan check, tests, build and review. Every retry adds one or two, each epic at least one, and the release three.

In our first real run, two small stories for a command-line tool cost $3.19 and $3.59 with Claude Code. Epic and release checks come on top; we haven't measured those yet. Set `budget.spendUsd`, and `unattended.sessionUsd` for each session. Both only work where the agent reports its cost: Claude Code and Kete Code do, Codex doesn't. The run stops when less is left than a session has cost on average so far. A session that is running when the budget ends is not cut off, except by its own limit. Up to three stories can run at once with `parallel`; that saves time, not money.

## Which agents can run it

| | In a session | Unattended (`factory run --host`) |
|---|---|---|
| Claude Code | yes | `claude` (default): one live run on macOS built two small stories; the epic and release checks have not been reached live |
| Kete Code | yes | `kete`: written against its job format, not run live |
| Codex | yes | `codex`: untested |
| Others | yes, if they can run shell commands | no |

Without subagents, one agent does the reviews too. They are then not independent, and the evidence has to say so.

## Limits you should know

- **It writes code that needs a human review.** A release candidate is a claim with evidence, not a finished product.
- **The gates are as good as the tests.** The engine proves that tests ran and were not changed. Whether they test the right thing is a reviewer's judgement.
- **Hidden scenarios are a matter of discipline.** The evaluator also tries scenarios the builder never hears of. They are outside the repository but on the same disk. Claude Code's sandbox is told to hide them in an unattended run; anywhere else, an agent that goes looking could read them. Keeping them apart needs [separate machines](platform-issues/platform-cloud-runner.md).
- **Generated code runs on your computer.** Claude Code's sessions are set to run in its sandbox, without write access to the git folder, and to stop if there is none. We set this up from its documentation and haven't tried to break out of it. The sandbox hides your home folder except for the project and the Node that runs the factory, so other tools installed there (pyenv, rustup) can't be found yet. The engine runs your checks outside it, with your user's rights. Use a container or a spare machine for a brief you don't trust.
- **An agent in your own session has your shell.** It could get around the gates. The unattended runner is stricter: it does every commit and every gate itself.
- **Your git hooks don't run on the factory's commits and merges.** A story could change them, and they would run with your rights. The project's checks run instead. If a hook does something the checks don't, add that command to `checks`.
- **Not in scope:** merging to `main`, deploying, changing tracker workflows, the server editions of Jira and Azure DevOps, and GitHub Issues, Linear or Trello as the tracker.
