---
name: human-setup-wizard
description: Writes a re-runnable terminal script that walks a person through the setup steps only they can do, such as creating accounts, making API keys in a web dashboard, pasting secrets without showing them and approving irreversible steps, detecting what is already done, filling a git-ignored env file and reporting what is missing. Use when a project needs manual setup that an agent can't or shouldn't perform, when a README's setup section keeps being done wrong, when secrets must reach .env or GitHub Actions without passing through the chat, or for a one-off migration someone must click through.
license: MIT
compatibility: Any Agent Skills host. The generated script needs bash 3.2 or later (macOS, Linux, WSL) and, for repository secrets, the gh CLI.
metadata:
  kete-loom/version: "0.1.0"
  kete-loom/category: devops
  kete-loom/risk: writes-files
  kete-loom/owner: "Kete-org"
---

# Human setup wizard

Some steps belong to a person: signing up, accepting terms, creating a key, paying. Give them a script that opens the right page, says what to click, takes the value safely and checks the result. You write it; they run it.

Neighbours: `reproducible-dev-environments` automates everything a machine can do. `runbook-writing` documents operations for an on-call engineer. Automate first, and use this for what is left.

## 1. List the steps

1. Read the README, `.env.example`, CI workflows, deploy files and the code that reads configuration. Search for each variable's use; a stale example file is a common cause of broken setup.
2. Sort every step: **automatic** (put it in the project's existing setup command), **human** (this script) or **not needed** (tell the user).
3. For each human step, find out: the exact page, the least access that works, the value's format, how to check that it is done, and whether it can be undone.
4. Check every web address and button name against the provider's current documentation. If you can't confirm one, describe the goal ("create a read-only key") instead of inventing a menu path.
5. Show the user the list and order before writing.

## 2. Write the script

Read `scripts/wizard-template.sh` when you start writing and copy it to where the project keeps its scripts, named for example `setup.sh`. It is a template: don't run it from this skill. Keep its helpers and replace the example stages.

Every stage has two functions:

- `has_x` checks the real thing: the variable is set, the CLI is signed in, the remote answers. It changes nothing and prints no secrets.
- `do_x` guides the person. The wizard runs `has_x` before it, to skip finished work, and again after it, to prove the step worked.

There is no progress file to go stale. Set `STAGES` to the number of stages, put the ones that can fail early first, and explain each in a sentence or two: what to do, why it's needed, which access to pick.

| Need | Helper |
|---|---|
| Open a page | `open_url "https://..."` |
| Wait while they do something | `pause "Create the project."` |
| Ordinary value | `ask KEY "Prompt" 'pattern'` |
| Secret | `ask_secret KEY "Prompt" 'pattern'` |
| Copy a stored value to GitHub Actions | `github_secret KEY`, checked with `github_has KEY` |
| Anything that can't be undone or costs money | `confirm_irreversible "What will happen" "word"` |

## 3. Keep secrets out of reach

- Secrets go from the person's keyboard to the env file. Never ask for one in the chat, and never put one in the script, an example, a commit or your reply.
- Never pass a secret as a command argument; other programs can read those. Use stdin, as `github_secret` does.
- Don't add `set -x`, and don't print a value to "confirm" it.
- The template refuses to write to a file git would commit. Leave that check in.
- Default to test-mode keys and the narrowest access.

## 4. Check it without doing it

You can't finish the setup, and you shouldn't try to. Do these instead:

1. `bash -n <script>`, and `shellcheck` if the project has it.
2. `./setup.sh --check` in a temporary copy: it must list the missing stages, change nothing and exit 1.
3. Read each `do_x` once as a newcomer: is there any step where you would have to guess?

Then hand over the command and say which stages nobody has run yet.

## Never

- Never run the wizard's real stages for the user, sign up on their behalf or accept terms for them.
- Never put a machine's job into a prompt: "now run `npm install`" belongs in the setup command.
- Never delete or overwrite values the person already has without asking.

## Report

Script path; stages in order; what each variable is for; what you checked (`bash -n`, `--check`); what only a real run can prove.
