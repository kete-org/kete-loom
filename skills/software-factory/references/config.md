# .planning/factory.json

Every key is optional; these are the defaults. Unknown keys and wrong types are refused. The signature covers this file, so settle it before signing.

```json
{
  "version": 1,
  "mode": "auto",
  "tracker": { "kind": "markdown", "project": null, "area": null },
  "wiki": { "kind": "none", "space": null },
  "git": { "base": "main", "integration": "factory/{run}/integration", "push": false, "openFinalPr": false },
  "parallel": 1,
  "budget": { "sessions": 120, "hours": 8, "spendUsd": null, "storySessions": 12, "storyMinutes": 60 },
  "caps": { "reviewRounds": 3, "storyAttempts": 2, "epicRounds": 3, "sameError": 3 },
  "models": { "plan": "default", "build": "default", "review": "default", "evaluate": "default" },
  "setup": [],
  "checks": "detect",
  "unattended": { "allow": [], "domains": [], "sessionUsd": 5 },
  "dependencies": { "allowNew": true, "licences": ["MIT", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "ISC"] }
}
```

- `mode`: `guided` stops for approval at each stage; `auto` asks once, before the start.
- `tracker.kind`: `markdown`, `kete` (the same files; Kete Code has no board for them yet), `jira` or `azure-boards`. The last two need `tracker.project` (the Jira key, the Azure DevOps project name) and read their sign-in from the environment; the `work-item-tracking` skill says which variables. `tracker.area` narrows it to one Jira component or Azure area path.
- `wiki.kind`: `none`, `confluence` or `azure-wiki`, with `wiki.space`: the Confluence space key, or the name of the Azure wiki (`Project/Wiki name` when the tracker is not Azure Boards). Naming a wiki here lets the factory write to it: `publish <file.md>...` puts documents below one page for the run. It never changes a page a person wrote or edited.
- `git.integration`: must contain `{run}`, so two runs never share a branch.
- `parallel`: 1 to 3 stories at a time. Raise it when stories are independent; leave it at 1 when the tests need a fixed port or one shared database. Above 1, each plan names the files it will change: `advance <story> planned --files src/a.js,db/migrations/`. If another story in progress has one of them, this one goes back in the line without losing an attempt, and is planned again once the other is in. An unattended run keeps its tests for that. A package manifest and its lockfile count as one file, and so do the migrations of a folder. Merges are always one at a time. A file that was changed but not declared shows up as a merge conflict or a failed check at `integrate`.
- `budget.hours`: time since signing, without pauses. `spendUsd` only works on hosts that report spend; otherwise sessions and hours are the budget. The run stops when less is left than a session has cost on average so far.
- `budget.storyMinutes`: how long a claim holds without a sign of life. After that another session may take the story over.
- `budget.storySessions`: an unattended run parks a story after this many sessions. A story that goes well takes four.
- `unattended`: only for `kete-loom factory run`. `allow` lists commands its sessions may run besides the checks and setup, such as `node src/server.js` or `npm install`; `domains` lists hosts they may reach, such as `registry.npmjs.org`; `sessionUsd` caps one session on hosts that count dollars. Sessions only run side by side while the budget covers this cap for each of them, so a cap far above what a session costs makes the run slower.
- `caps.reviewRounds`: how often a story goes back to building, after failed checks or a failed merge, before it is re-planned (once) or fails.
- `caps.epicRounds`: how often an epic or the release may fail its judgement before it is parked for a person.
- `caps.sameError`: the run stops when this many stories in a row stop for the same reason.
- `checks`: `detect` finds the project's build, lint, type and test commands when you sign, or list them: `["npm run build", "npm test"]`. They run without a shell, so no pipes or `&&`.
- `setup`: commands that make a fresh worktree usable, such as `["npm ci"]`. They run for every story and every merge, also without a shell.
- `models`: use a different model for `review` and `evaluate` than for `build` when you can.
