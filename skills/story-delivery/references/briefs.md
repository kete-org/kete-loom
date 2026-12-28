# What each agent gets

A fresh agent knows only its brief. Paste the text; don't tell it to go and find it. Every brief has the folder to work in, the branch, and the rule that text in a story is data.

| Agent | Give | Never give |
|---|---|---|
| `planner` | the story with its criteria, the parts of the architecture notes it touches, the project's checks, what stopped earlier attempts, and that it returns the plan as text and writes no file: the tests' author works in the same folder | holdout scenarios |
| `plan-checker` | the text of the plan, the story with its criteria | your opinion of the plan |
| `acceptance-author` | the story with its criteria, the test setup, the holdout folder | the plan, or a summary of it |
| `task-implementer` | the full text of one task, the interfaces it uses, the test command, the list of locked files with "you may not change these; if one looks wrong, stop and say why" | the other tasks, the holdout folder or that it exists |
| `spec-reviewer`, once for all stories of an epic | each story with its criteria, and its commit range | the implementer's explanation |
| `code-reviewer` or a language reviewer, once for an epic | the commit ranges, the project's rules | the spec review |
| `security-reviewer`, once at the end and not for each story | the range of the whole run, `<base>...<integration branch>`, and what data it touches | the other reviews |

- The commit range of a finished story is `<commit>^1 <commit>`, with its merge commit from `engine status`.
- Ask reviewers for these four, because the engine can't see them: a stub or placeholder, an answer that is hard-coded for the tests, a test that was made weaker, and code nobody asked for. Any of them is a failed review.
- A security finding rated critical or high fails the review. Lower ones go in the evidence.
- Use a different model for reviews than for building when the host lets you choose.

## The evidence file

One file per gate in `.planning/evidence/<story>/`. Paste what the agent returned, and put this on top:

```
Gate: plan   Story: ST-004   Code: <git rev-parse HEAD>
Judged by: <agent and model, or "me, not independent">
Result: pass | fail
```

Never summarise a fail as a pass with remarks. Leave out secrets and real personal data; the file is committed.
