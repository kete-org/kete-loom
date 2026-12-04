# Platform gaps implementation plan

Goal: close the defects, quality-gate holes, catalogue gaps and ecosystem gaps found in the 2026-12-04 platform review and the comparison with ECC, superpowers, wshobson/agents, claude-code-templates and skills.sh.
Architecture: five releases. A fixes safety and correctness bugs as a patch. B reworks how the installer writes host config and records what it owns, and puts shell parsing in one shared hook library. C tightens CI and the quality gates. D fixes profiles and categories and adds the missing content. E covers distribution and platform features: a CI Action, published scorecards, pinning and learning.
Tech stack: Node 18+ (no runtime dependencies), `node:test`, GitHub Actions, Markdown items with YAML frontmatter.
Source: platform review and competitor comparison in the 2026-12-04 session; review export of `main` at `bf3da12`.
Constraints:
- No new npm dependencies in `bin/` or `scripts/lib/`.
- Tests never write to the real home folder: use `--home`, `KETE_LOOM_STATE_DIR` and `KETE_LOOM_OBSERVATIONS_DIR` pointing at temp folders.
- Every item change bumps its `kete-loom/version`. After a description or item change, run `npm run catalog` and commit `catalog.json`, `README.md`, `.claude-plugin/plugin.json` and `.cursor-plugin/plugin.json`.
- `SKILL.md`, `AGENT.md` and command files stay under 300 lines.
- A release bumps `package.json`, `package-lock.json` and all six plugin manifests together (`docs/RELEASING.md`).
- `pre-*` hooks stay pure: no child processes, no network.
Baseline: `npm run check` on `main` -> green (143/143 tests, 0 lint errors, 8 i18n warnings, offline evals clean).
Execution: checkbox tasks. Release A runs with the implementation-plans or subagent-driven-development skill. Releases B-E each get their own task-level plan (`docs/plans/<date>-<release>.md`) before execution, written from the workstreams below.

---

## Release A: safety and correctness fixes

Branch: `fix/platform-review-a` from `main`, in a worktree.

### Task A1: Uninstall keeps the hook runtime when a settings file has comments

Files: modify `scripts/lib/hooks-install.js` (`registered`, `unregister`); test `tests/hooks.test.js`
Problem: `readJson` throws `CommentedFileError` for a settings file with `//` comments. `registered()` and `unregister()` catch it and return `[]`, so `uninstallHooks` (`bin/kete-loom.js:216`) decides nothing is registered and deletes `~/.kete-loom/hooks`. The entries left in the settings file then point at a missing `run.js`. Copilot and Kete Code deny every tool call when a hook crashes.

- [x] Write the failing test:
  ```js
  test('uninstall keeps the runtime when a settings file has comments it cannot rewrite', () => {
    const home = tmp();
    run(['install', '--home', home, '--target', 'claude', '--hook', HOOK]);
    const settings = path.join(home, '.claude', 'settings.json');
    fs.writeFileSync(settings, '// mine\n' + fs.readFileSync(settings, 'utf8'));
    const out = spawnSync(process.execPath, [CLI, 'uninstall', '--home', home, '--target', 'claude'], { encoding: 'utf8' });
    assert.ok(fs.existsSync(path.join(home, '.kete-loom', 'hooks', 'run.js')), 'runtime kept');
    assert.match(out.stdout + out.stderr, /comments/);
  });
  ```
- [x] Run `node --test tests/hooks.test.js`. Expect: the new test fails at "runtime kept".
- [x] Implement: in `registered()`, when `readJson` throws `CommentedFileError`, read the raw text and run `RUNNER_RE` over it (the match is string-based, so comments do no harm). In `unregister()`, rethrow `CommentedFileError` so the CLI reports "skipped: has comments" for that file and keeps the runtime. Other parse errors keep their current behaviour.
- [x] Run the same command. Expect: all pass.
- [x] Commit: `fix(hooks): keep the runtime when a settings file can't be rewritten`

### Task A2: The backup holds the user's original file

Files: modify `scripts/lib/hooks-install.js` (`writeAtomic`); check `scripts/lib/mcp-install.js` and `scripts/lib/rules-install.js` for their own copies; test `tests/hooks.test.js`

- [x] Write the failing test: install three hooks into a home whose `settings.json` is `{"theme":"dark"}`. Assert that `readJson(settings + '.kete-loom-backup')` deep-equals `{"theme":"dark"}`. The existing check at `tests/hooks.test.js:66` only checks that the backup exists.
- [x] Run `node --test tests/hooks.test.js`. Expect: the new test fails because the backup holds kete-loom entries.
- [x] Implement: `writeAtomic` copies to `<file>.kete-loom-backup` only when the backup does not already exist. Uninstall that empties all kete-loom entries leaves the backup in place (the user deletes it). Make the MCP and rules writers use the same `writeAtomic` instead of their own copies (`mcp-install.js` `writeState`).
- [x] Run the full suite: `npm test`. Expect: all pass.
- [x] Commit: `fix(install): back up the user's config once, before the first change`

### Task A3: block-no-verify runs in linear time

Files: modify `hooks/block-no-verify/hook.js`; test `hooks/block-no-verify/cases.json`, `tests/hooks.test.js`
Problem: the `GIT` prefix regex `(?:(?:-C|-c)\s+\S+\s+|--?[\w-]+(?:=\S+)?\s+)*` backtracks exponentially: `"git " + "-c -c ".repeat(16) + "status"` takes 0.8 s, and n=22 takes 50 s.

- [x] Write the failing test:
  ```js
  test('block-no-verify answers a long run of git options quickly', () => {
    const { check } = require('../hooks/block-no-verify/hook.js');
    const start = process.hrtime.bigint();
    check({ event: 'pre-shell', command: 'git ' + '-c -c '.repeat(40) + 'status', cwd: '/tmp' });
    assert.ok(Number(process.hrtime.bigint() - start) / 1e6 < 50);
  });
  ```
- [x] Run `node --test tests/hooks.test.js`. Expect: the test times out or fails the 50 ms bound.
- [x] Implement: replace the `GIT` regex with a `gitSubcommand(segment)` function. It splits the segment on whitespace, skips `-C <v>` and `-c <v>` as pairs and any other `-`/`--` token on its own, and returns `{ sub, rest }`. Rewrite the first rule to use it. Keep the `unquote` step.
- [x] Run `node --test` and `npm run lint` (which runs `cases.json`). Expect: all pass, and every existing `should_block`/`should_allow` case still holds.
- [x] Commit: `fix(hooks): parse git options without a backtracking regex`

### Task A4: block-dangerous-commands catches the everyday forms of its targets

Files: modify `hooks/block-dangerous-commands/hook.js`; test `hooks/block-dangerous-commands/cases.json`

- [x] Add to `should_block`: `rm -Rf /`, `rm -fR ~`, `/bin/rm -rf /`, `command rm -rf ~`, `true & rm -rf ~`, `bash -c "rm -rf ~"`, `sh -c 'rm -rf /'`, `sudo -u root rm -rf /`, `rm -rf $HOME/`, `git -C . push -f origin main`.
- [x] Add to `should_allow`: `rm -rf ./build`, `rm -Rf node_modules`, `git push -f origin feature/main-fix`, `echo "rm -rf /"`, `git push --force-with-lease origin main`.
- [x] Run `npm run lint`. Expect: errors listing the new `should_block` cases as allowed.
- [x] Implement:
  - Match rm flags case-insensitively (`r`/`R`).
  - Normalise the program to its basename and strip `command`, `builtin`, `env` and `exec` prefixes.
  - Make `SUDO` accept options that take values (`-u <user>`, `-g <group>`).
  - Add a single `&` and a `|` to `SEGMENT_SPLIT` (keeping `&&` and `||`).
  - Recurse into the quoted argument of `sh|bash|zsh -c` (any short-flag cluster containing `c`).
  - Accept a trailing `/` after `$HOME` in `ROOTISH`.
  - Skip `git` global options the same way as A3 (share the function by copying it into this hook for now; Release B moves it into `hooks/lib.js`).
  - Bare `git push -f` / `--force` with no refspec is **not** blocked: the hook is pure and can't read the current branch. Document this limit in `HOOK.md`.
- [x] Run `npm run lint && node --test`. Expect: all pass.
- [x] Bump `kete-loom/version` in `hooks/block-dangerous-commands/HOOK.md`.
- [x] Commit: `fix(hooks): block uppercase, prefixed and nested forms of rm -rf and force-push`

### Task A5: block-secret-reads closes bypasses and stops false blocks

Files: modify `hooks/block-secret-reads/hook.js`; test `hooks/block-secret-reads/cases.json`

- [x] Add to `should_block`: `bash -lc "cat .env"`, `eval "cat .env"`, `cat /proc/self/environ`.
- [x] Add to `should_allow`: `ssh -i ~/.ssh/id_ed25519 host`, `scp -i ~/.ssh/id_rsa f host:`, `git -c core.sshCommand="ssh -i ~/.ssh/k" fetch`, `openssl x509 -in cert.pem -noout -text`, `cat ~/.ssh/known_hosts`, `cat ~/.ssh/config`, `cat ~/.ssh/id_ed25519.pub`.
- [x] Run `npm run lint`. Expect: the new cases fail.
- [x] Implement:
  - Treat any short-flag cluster containing `c` after `sh|bash|zsh` as `-c`.
  - Unwrap `eval "<cmd>"`.
  - Add `/proc/*/environ`.
  - Narrow the `.ssh/` pattern to private keys (`id_*` without `.pub`, `*.pem`/`*.key` under `.ssh`).
  - Treat `-i <file>` as harmless for `ssh`, `scp`, `sftp` and `git`.
  - Treat `openssl x509` (public certificates) as harmless.
- [x] Run `npm run lint && node --test`. Expect: all pass.
- [x] Bump the hook version. Commit: `fix(hooks): catch nested secret reads and allow ssh -i and public files`

### Task A6: verify-before-stop finishes inside its host timeout

Files: modify `hooks/verify-before-stop/hook.js`; test `tests/hooks.test.js`
Problem: up to 4 checks at 75 s each (300 s total), against a 180 s stop-gate timeout (`hooks-install.js:16`).

- [x] Write the failing test: inject check commands that each sleep longer than the per-check budget (`node -e "setTimeout(()=>{},1e6)"`). Run with an overall budget lowered through an exported option (`check(event, { budgetMs: 300 })`). Assert that it returns within 1.5 s and that the reason names the check that timed out.
- [x] Run `node --test tests/hooks.test.js`. Expect: fail (it waits for each check in turn).
- [x] Implement: one shared deadline, `budgetMs` defaulting to 165000. Each check gets `min(75000, remaining)`. Skip the remaining checks once the budget is spent and say so in the reason.
- [x] Run the tests. Expect: all pass. Bump the hook version.
- [x] Commit: `fix(hooks): give verify-before-stop one deadline inside the host timeout`

### Task A7: The weekly behaviour evals can run

Files: modify `.github/workflows/live-evals.yml`; `CONTRIBUTING.md`; `docs/SKILL_SPEC.md`

- [x] Add `--max-calls 400` to the "Behaviour of everything" step (`live-evals.yml:58`). The current need is 248 calls (`node scripts/run-behavior-evals.js --estimate`).
- [x] Fix the doc text:
  - `CONTRIBUTING.md:31` says "under 100 calls"; the actual figure is 128.
  - `CONTRIBUTING.md:8`: live evals are run by maintainers, because fork PRs have no secrets.
  - `SKILL_SPEC.md:66`: the thresholds are 90% overall and 75% per item.
  - `docs/RELEASING.md:50`: add `package-lock.json`.
- [x] Check: `node scripts/run-behavior-evals.js --estimate --max-calls 400` exits 0.
- [x] Commit: `ci: let the weekly behaviour evals run, and correct the eval docs`

### Task A8: Releases publish only from main, without install scripts

Files: modify `.github/workflows/release.yml`

- [x] Check out with `fetch-depth: 0`. Add a step: `git merge-base --is-ancestor "$GITHUB_SHA" origin/main || { echo "tag is not on main"; exit 1; }`.
- [x] Replace `npm ci` with `npm ci --ignore-scripts` (the check needs no install scripts). Add `npm audit signatures`.
- [x] Check: `actionlint .github/workflows/release.yml` if installed; otherwise review by reading.
- [x] Commit: `ci(release): publish only tags on main and skip dependency install scripts`

### Task A9: The check-tools test stays out of the real home and PATH

Files: modify `tests/skill-scripts.test.js:348-361`

- [x] Run the test with `HOME` set to a temp folder and list the folder afterwards. Expect: `.semgrep/`, `.opengrep/` or `.cache` appear when those scanners are installed.
- [x] Pass `env: { PATH: <empty temp bin>, HOME: tmp, USERPROFILE: tmp }` to the spawn. Assert the "not installed" output for every tool.
- [x] Run `node --test tests/skill-scripts.test.js`. Expect: pass, and the temp HOME stays empty.
- [x] Commit: `test: run check-tools with an empty PATH and a temp home`

### Task A10: Governance files

Files: new `SECURITY.md`, new `CODE_OF_CONDUCT.md`; modify `README.md` (link both). Both stay out of the npm package.

- [x] `SECURITY.md` covers:
  - supported versions (latest minor)
  - private reporting through GitHub Security Advisories
  - scope: installer, hooks, the MCP configs it ships
  - the statement that hooks are guardrails, not a sandbox
- [x] `CODE_OF_CONDUCT.md`: Contributor Covenant 2.1, with the contact address from `package.json` `author`.
- [x] Commit: `docs: add security policy and code of conduct`

### Task A11: Release

- [x] `npm run check`. Result: 147/147 tests, offline evals 0 problems, lint 0 errors on a clean export (8 i18n warnings, as at baseline).
- [ ] Release: not done on this branch. `main` already has `feat` commits since v0.7.0, so `scripts/release-bump.js` picks 0.8.0, not 0.7.1, and the fortnightly `release-prep.yml` does the bump. The repo has no changelog file; release notes come from the commit messages.

### Release A deviations

- A4 and A5: the cases were added after the fix in A4, then run against the `HEAD` version of the hook to confirm all 12 new block cases failed before the fix. A5 followed the plan's order.
- A3: the failing run was confirmed by timing the old hook directly (18 pairs: 5.5 s; new: 0 ms), because macOS has no `timeout` command for the test run.
- A4: a bare `git push -f` with no refspec stays allowed, as planned; the limit is documented in `HOOK.md`. `|` is not a segment split, so `curl ... | sh` is still seen whole.
- A6: when the budget runs out, the hook allows the stop rather than naming the skipped check, because a non-blocking verdict carries no message to the agent.
- A9: the test also asserts that nothing is found on an empty PATH.

### Outside the repo (owner action, not a code task)

- [ ] Submit `.claude-plugin/marketplace.json` to the official Claude plugin directory (https://claude.com/docs/plugins/submit). Do the same for the Codex and Cursor reviewed directories.
- [ ] Check whether `Kete-org/kete-loom` is indexed on skills.sh and cursor.directory, and claim the listings.

---

## Release B (0.8.0): installer architecture

Write `docs/plans/<date>-release-b.md` with task-level detail before starting. Workstreams:

**B1. Shared hook library.**
- New `hooks/lib.js`, copied into `~/.kete-loom/hooks/` with `run.js`. It exports:
  - `segments(cmd)`: split on `&&`, `||`, `;`, `&`, `|` and newline, respecting quotes.
  - `words(segment)`.
  - `program(words)`: strips `sudo`/`doas` with options, `env`, `command`, `exec` and `VAR=x` prefixes, and takes the basename.
  - `nested(words)`: the `sh -c`/`eval` payload, recursed.
  - `gitSubcommand(words)`.
  - `onPath(name)`.
  - `stateFile(name)`: load, expire and save atomically.
- Move `block-dangerous-commands`, `block-no-verify`, `block-secret-reads`, `block-foreground-servers`, `validate-commit-message` and `stay-in-worktree` onto it.
- Delete the copies: `onPath` exists three times, and the state-file pattern is repeated in four hooks.
- Test: one table-driven test of `lib.js` covering quoting, nesting and prefixes. Every existing `cases.json` must still pass.

**B2. One read-modify-write per config file per run.**
- Today hooks, MCP and rules each read and rewrite `settings.json`, and so does every single hook.
- Add `scripts/lib/config-plan.js`: collect changes per file, then write each file once with `writeAtomic`.
- Fixes the backup churn and shrinks half-installed states.
- Test: an install of 5 hooks, 2 MCP servers and rules writes each file exactly once (count the writes by checking the inode or mtime once per file).

**B3. Installed-items manifest.**
- `~/.kete-loom/installed.json` records, per host, every item, hook entry, MCP entry and rule kete-loom wrote: name, version, destination and content hash.
- Ownership checks use it instead of four separate methods: a command regex, exact JSON equality, marker files and the Claude state file. This fixes MCP entries stranded after a release changes `mcp/*.json`.
- Keep the old detectors as a fallback for installs made before 0.8.0.
- Adds `kete-loom list --installed`.

**B4. Atomic, failure-isolated copies.**
- Skills, agents and commands copy to `<dest>.kete-loom-tmp`, then rename.
- Each item gets its own try/catch: the run reports failures and continues.
- A half-copied folder can no longer get stuck as "not ours".

**B5. Respect symlinks and file modes.**
- `writeAtomic` resolves `realpath` before writing and keeps the original mode.
- Test: a symlinked `settings.json` stays a symlink after install.

**B6. Stop swallowing failures.**
- `claudeUserUnregister` (`mcp-install.js:245`) keeps the state entry on errors other than not-found.
- `uninstallRules` (`rules-install.js:103`) reports the reason `sync()` returns instead of "removed".

**B7. Windows.**
- `format-on-edit` prefers `<bin>.cmd` on win32 and runs it the way `needsShell` does.
- It logs formatter failures to stderr instead of a bare `catch`.

**B8. Claude MultiEdit.**
- Add `MultiEdit` to the Claude edit matcher.
- `run.js` joins `edits[].new_string` into the content.
- First check that current Claude Code still emits `MultiEdit`; drop the task if not.

**B9. Hook switches at runtime.**
- `run.js` reads `KETE_LOOM_DISABLED_HOOKS=a,b` and `KETE_LOOM_HOOK_PROFILE=minimal|standard|strict`. Each `HOOK.md` gets a `kete-loom/profile` level.
- Hooks can be turned off without reinstalling, which closes an ECC gap.
- Document both in the README hooks section.

**B10. More lifecycle events.**
- Add `pre-compact` (Claude PreCompact): save a session handoff note before compaction.
- Add `post-tool-failure` where hosts support it: feed failures into `capture-lessons`.
- Check each host's docs first; ship only on hosts that document the event.

**B11. Hooks fail safe, by declaration.**
- Each hook declares `kete-loom/on-error: allow|block`.
- `run.js` applies it to runner errors and timeouts on every host, instead of each host's default.
- Security hooks stay `allow` (seatbelts), with that choice stated in `SECURITY.md`.

---

## Release C (0.8.x): CI and quality gates

Write `docs/plans/<date>-release-c.md` before starting. Workstreams:

**C1. Enforce version bumps.**
- New `scripts/check-version-bumps.js` (in CI only, not shipped): for each item folder or command file changed against `origin/main`, fail if its `kete-loom/version` did not increase.
- Add it to `ci.yml` on pull requests.
- Test with fixture folders in `tests/`.

**C2. CI on the release-prep PR.**
- `release-prep.yml` pushes with a GitHub App token, or runs `gh workflow run ci.yml --ref release/v$VERSION` after adding `workflow_dispatch` to `ci.yml`.

**C3. Node and OS matrix.**
- Test on Node `[20, 22, 24]` on Ubuntu, plus Node 22 on macOS and Windows.
- Add a `pwsh` step that runs `install.ps1 --dry-run` with a temp `USERPROFILE`.
- Decision needed: raise `engines` to `>=20` (Node 18 has been end of life since April 2025). If yes, update the 12 skill `compatibility` lines that say "Node 18+".

**C4. Supply chain.**
- Merge the Dependabot config from `feat/cursor-plugin`.
- Add `npm audit --audit-level=high` to CI.
- Gate `pages.yml` on `npm run check`.

**C5. Stricter eval gates.**
- `run-behavior-evals.js --item-min 0.6` fails any item below it.
- Fail (not just print) when an item scores no better than the no-item baseline.
- `run-evals.js`: when any description changes, route the full prompt set on the PR (about 128 calls), and report false hits across every item.

**C6. Offline evals that catch something.**
- Warn when a `should_not_trigger` prompt shares no 4+-letter word with the item's description; it is probably not a near miss (627 of 1,624 today).
- Catch duplicates inside `should_not_trigger`.
- Add a cheap keyword-ranking router as an offline regression smoke test.

**C7. Lint the spec rules that nothing enforces yet.**
- Reject unquoted metadata values that YAML reads as a boolean, a number or null.
- Validate `kete-loom/requires` against `^[a-z0-9._+-]+$`.
- Fail when a `pre-*` hook requires `child_process`, `http`, `https` or `net`.
- Require each `skills/*/scripts/*` path to appear in `tests/skill-scripts.test.js`.
- Check that `package-lock.json` matches the version in `lintManifests`.
- **Profile completeness:** every command in a profile has the skills and agents its body names (see D1).

**C8. Keep translations current.**
- The release-prep PR body lists translations that are behind.
- Lint turns the warning into an error once a translation is more than one release behind.

---

## Release D (0.9.0): catalogue

Write `docs/plans/<date>-release-d.md` before starting. Items follow `docs/SKILL_SPEC.md` and need `triggers.json` with 3+3 prompts; discipline skills also need `behavior.json` with 2+ scenarios.

**D1. Profiles install what their commands call.**
- `core`: add `pr-test-analyzer`, `test-coverage-improvement`, `code-tour`, `systematic-debugging` and `/debug`.
- `project`: add `agent-failure-debugging`.
- `business`: add `jira-integration`, `linear-integration`, `azure-devops-integration`, `user-story-writing`, `social-media-publishing` and `deep-research`.
- `method`: add the `capture-lessons` and `load-session-context` hooks.
- C7's lint keeps this true.

**D2. Profiles stop pulling whole categories.**
- List `security`, `business` and `data` items explicitly.
- `security` drops `patent-research`, `clinical-decision-support`, `contract-drafting`, `customs-trade-compliance` and `quality-nonconformance`.
- `business` drops the engineering docs commands.
- `data` drops `bioinformatics-workflows`, `scientific-simulation`, `jpa-hibernate` and `unicode-text-processing`.

**D3. Add a `devops` profile and detection rules.**
- New `devops` profile: core, the devops category, `infra-reviewer`, `network-config-reviewer` and `mcp-cloud`.
- New `DETECT` rules in `scripts/lib/profiles.js`:

  | Detected | Installs |
  |---|---|
  | `Chart.yaml` or k8s manifests | `kubernetes-patterns` |
  | a `stripe` dependency | `stripe-integration`, `payments-reviewer` |
  | `pg`, `psycopg`, `mongodb`, `mongoose`, `redis` or `ioredis` | the matching DB skill and `database-reviewer` |
  | SwiftUI, Compose or KMP | the matching skill |
  | AWS, GCP or Azure SDKs | the matching cloud skill |

**D4. Categories.**
- Add `design`, `media` and `planning` to `SKILL_SPEC.md`, and re-file about 20 items out of `coding`.
- Group ORMs under `data` and git items under `devops`.
- File `/hookify` under `meta`.
- Re-run `npm run catalog`.

**D5. Clearer boundaries between overlapping items.**
- Add a "Not for X (use Y)" clause to each item in the overlapping groups:
  - payments vs billing
  - the 5 UI-quality items
  - the 3 cleanup items
  - the ~12 planning items
- Copy siblings' typical prompts into each `should_not_trigger`.
- `payments-reviewer` drops the subscription and billing wording.

**D6. Merge overlapping commands (decision needed).**
- `/pr-describe` becomes `/pr --describe-only`.
- `/save-session`, `/resume-session` and `/sessions` become `/session save|resume|list`.
- Keep the old names as one-line shims for one minor release, then remove them.

**D7. New content, in priority order:**

| # | Item | Type | Why |
|---|---|---|---|
| 1 | `shell-scripting` + `shell` rule + `shell-reviewer` agent | skill, rule, agent | Missing; in wshobson and VoltAgent; ShellCheck, `set -euo pipefail`, quoting, PowerShell section |
| 2 | `incident-response` + `/incident` | skill, command | Live incident handling; only the postmortem exists today |
| 3 | `load-testing` | skill | k6/Locust/Gatling, SLO-based thresholds; SRE gap |
| 4 | `slo-error-budgets` | skill | Today it is only a section inside `observability` |
| 5 | `framework-upgrades` | skill | Version and framework migrations, codemods, legacy modernisation |
| 6 | `event-driven-messaging` | skill | Kafka, queues, outbox, idempotent consumers |
| 7 | `mobile-release` | skill | Signing, fastlane, store review, phased rollout |
| 8 | `mlops` | skill | Model registry, serving, drift, fine-tuning pipelines |
| 9 | `project-scaffolding` | skill (used by `/project-init`) | Templates for API, CLI and library projects |
| 10 | Framework rule packs: `react`, `vue`, `angular`, `nextjs`, `django`, `rails`, `spring-boot` | rules with `kete-loom/paths` | ECC has framework packs; ours stop at languages |
| 11 | Framework checklists in `references/` that language reviewers load when they detect Rails, Laravel, Spring Boot, Next.js, NestJS or ASP.NET Core | references | Instead of 15 new agents |
| 12 | `graphql` reference under `api-design`; `chaos-testing` section in `load-testing` | references | Lower priority |

**D8. Behaviour evals where corners get cut.**
- Add `behavior.json` to:
  - all 14 build-resolvers ("smallest diff, re-run to prove")
  - `security-reviewer`
  - `database-migrations`
  - `deployment-strategies`
  - `threat-modeling`
  - `incident-postmortem`
  - `test-coverage-improvement`
  - `git-workflow`
- Target: 40+ items, up from 20.

**D9. Out-of-date version pins.**
- `e2e-testing-playwright/references/config-and-ci.md:92-95` and `python-app-distribution/references/pypi-trusted-publishing.md:21` use older checkout and setup-node versions and Node 20. Update them, and check Playwright's minimum Node version.

**D10. MCP packs.**
- New `mcp-data` pack (`clickhouse`), used by the `data` profile.
- Decide what to do with `memory` and `time`: add them to a pack or remove them.

---

## Release E (1.0): distribution and platform

Write `docs/plans/<date>-release-e.md` before starting. Workstreams:

**E1. `kete-loom audit` as a GitHub Action.**
- New `action.yml` at the repo root that runs `npx @ketecode/loom audit --format sarif` and uploads SARIF.
- It scans `.claude/`, `.cursor/`, `.codex/`, MCP config, hook registrations and permissions.
- This answers ECC's AgentShield.
- Add a README badge and a usage example.

**E2. Publish quality numbers.**
- The weekly live-evals job writes `site/evals.json`. `build-site.js` renders per-item trigger precision and recall and behaviour uplift over the baseline, with run date and model.
- Add a host support matrix page: what each host gets (skills, agents, commands, rules, hooks by event, MCP), generated from `scripts/lib/targets.js` and `hooks-install.js` `EVENTS`.

**E3. Project lockfile and pinning.**
- `kete-loom install --lock` writes `kete-loom.lock.json` in the project, holding the item, version, content hash and package version.
- `kete-loom install --frozen` installs exactly that and fails on drift.
- This matches `gh skill` and `npx skills` pinning. It builds on B3's manifest.

**E4. Turn observations into skills.**
- Extend `scripts/lib/observations.js` with a confidence score: how often it recurred, the sessions where it recurred, and whether the user confirmed it.
- `/skill-review` proposes promoting high-confidence observations to:
  - a rule (always-on)
  - a skill section (procedural)
  - a hook (enforceable)
- It writes a draft only; the user approves.

**E5. Handoff between hosts.**
- `session-handoff` writes one host-neutral file (`.kete-loom/handoff.md`), which `load-session-context` reads on every host that has a session-start event.
- Any host can resume another's work. The file is treated as data, not instructions.

**E6. More hosts (decision needed).**
- Evaluate Antigravity, Qwen Code, Pi, Devin and Droid: each one's skill, agent, command and hook surface.
- Add the two with the largest overlap to `scripts/lib/targets.js` and `render.js`.

**E7. Supply-chain review of contributions.**
- A CI job on PRs that touch `skills/**/scripts`, `hooks/**` or `mcp/**`. It flags network calls, `eval`, obfuscated strings, new outbound hosts and `curl | sh` patterns, and requires a maintainer label to merge.

**E8. Marketplace upkeep.**
- After A's submission, add the listing checks to `docs/RELEASING.md`: marketplace versions match `package.json`, and the listing description matches the catalog.

---

## Decisions for the owner

1. Raise `engines` to Node `>=20` (C3)? Recommended: yes, in 0.8.0.
2. Merge the overlapping commands (D6)? Recommended: yes, with one release of shims.
3. Which new hosts to add (E6)? Decide after the evaluation.
4. Usage telemetry like superpowers and skills.sh? Recommended: no. Keep the local-only observation log and rely on marketplace install counts.
5. GitHub App token for release-prep (C2), or `workflow_dispatch`? An App token is cleaner but needs an org-level App.

## Acceptance criteria

1. Every finding in the 2026-12-04 review has a task above, or is listed under "Not planned".
2. Release A: each fixed bug has a test that failed before the fix. `npm run check` is green on Ubuntu, macOS and Windows.
3. After Release B, each host config file is written at most once per install run, and uninstall removes everything kete-loom installed, including after a release that changed an MCP entry.
4. After Release C, a PR that changes an item without bumping its version fails CI.
5. After Release D, every command in every profile has the items it names. The `coding` category holds under 40% of skills. 40+ items have behaviour evals.
6. After Release E, the eval scorecard and host matrix are live on the catalog site, and `kete-loom audit` runs as a GitHub Action.

## Not planned

- Paid tiers (ECC Pro, wshobson Verified): out of scope for an MIT library.
- Matching competitors' item counts. CONTRIBUTING.md prefers fewer, tested items, and new content in D7 must clear the same bar.
- A shell parser as a dependency. `hooks/lib.js` stays a small tokeniser, and the hooks stay seatbelts, not a sandbox.
