# Judging an epic and the release

Read this when `next` answers `evaluate` or `fix`.

## evaluate <epic>

1. `engine candidate` gives a fresh clone of the integrated work and its commit.
2. Give the `product-evaluator` agent: that folder and commit, the epic's stories with their numbered criteria (`engine story <id>`), and the text of the holdout files in `engine holdout` for those stories. Nothing about how it was built.
3. Save its answer unchanged as `.planning/factory/<run>/evidence/<epic>-<round>.md`.
4. `engine gate <epic> product --result pass|fail --evidence <file>`. The engine refuses a pass when a criterion or holdout has no row, a row says FAIL, or the file names another commit.

Two answers are not a verdict: "it couldn't be started" because of this machine, and missing criteria. Repair that and evaluate again. A README that doesn't get the product started is a FAIL.

## evaluate release

In this order, because the first is free:

| Gate | Who | Passes when |
|---|---|---|
| `clean-clone` | the engine: `gate release clean-clone` | setup, all checks and every locked test pass on a fresh clone, and the run added no TODO, FIXME or HACK |
| `product` | `product-evaluator` | every criterion and holdout of every epic passes on this exact code |
| `security` | `code-scanning`, `dependency-audit` and the `security-reviewer` agent on the whole run (`<base>...<integration branch>`) | no open critical or high finding, no secret, no licence outside the contract |
| `docs` | a reviewer who didn't write them | README, environment example, API docs, decisions, runbook and changelog match the code; no stub or placeholder data in what was delivered |

Evidence for `security` and `docs` also starts with `Commit: <sha>`, and names what was **not** checked. A scanner that didn't run is not a clean result.

All four must pass on the same code. A fix means judging again.

## fix <epic|release>

1. Read the evidence. Group failures with one cause.
2. Write one small story for each cause with `tracker.js create`: in the same epic (for the release, the epic it belongs to), priority `must`, with a Given/When/Then for the behaviour that is wrong. For a failed holdout, describe the behaviour, not the scenario.
3. `engine fix <epic|release> --story <id,id>`. They need no new signature, because they only make true what was signed. A new feature is not a fix: note it for the user.
4. Go on with `next`. The epic is judged again when they are in.

After three failed rounds the engine parks the epic. Then tell the user which criteria fail, what was tried, and the choices. Dropping or weakening a criterion is theirs.

## After each epic

- **Look at the rest of the backlog.** What did this epic teach? You may reorder or split stories that aren't started, inside the scope. Changing a must story needs a new signature.
- **Learn.** If the same kind of failure came up twice, record it with `skill-observations`: what failed, how it was found, and the check that would have caught it. Propose it; never change a skill, a rule or a lint setting during the run.

## When `next` says done

`engine report` writes `RELEASE CANDIDATE READY`. Then prepare the pull request with `/pr-describe`: coverage, evidence, what was decided without the user, known limits. Push and open it only if the contract says so. **A person reviews and merges it.**
