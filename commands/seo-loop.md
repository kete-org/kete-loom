---
name: seo-loop
description: Run one bounded turn of an SEO routine - audit (snapshot and checked fix list), fix (one finding, with approval), verify (prove it on the live site) or review (what changed since last time, from real data). Never promises rankings.
license: MIT
metadata:
  kete-loom/version: "0.1.0"
  kete-loom/category: business
  kete-loom/risk: writes-files
  kete-loom/argument-hint: "<site URL> [audit | fix [finding id] | verify | review]"
  kete-loom/owner: "Kete-org"
---

Run one turn of the SEO loop with the `seo-audit` skill. One turn ends with something for the user to decide. It never deploys, never schedules itself, and never edits a live site directly. On a timer, only `review` and `audit` may run; `fix` needs a person.

**Start every turn** by reading `log.md` and the newest snapshot in `~/.kete-loom/seo/<host>/` (or the folder the user keeps), and say in one line where things stand: fixes waiting for deployment, fixes to verify, findings the user decided to leave. Don't raise those last ones again.

With no mode given: `verify` if a fix is marked deployed, `audit` if there is no snapshot, `fix` if approved findings are open, otherwise `review`.

## audit

1. Agree the site, the pages that matter, and that the user may have it crawled. Stop there if they don't own or run it.
2. Take a snapshot, save it by date, and work through the skill.
3. Have the `seo-finding-checker` agent check the fix list. Remove what it refutes.
4. Show at most ten findings, highest first, and ask which to fix and which to leave. Log both answers.

## fix

1. Take one finding: the id given, or the highest approved one. The same id on many pages from one template is one fix.
2. Find the cause in the code or settings. Show the change and what it could break, and wait for a yes if it touches robots rules, `noindex`, canonicals, redirects or URLs.
3. Make it on a branch, run the project's own tests, and check it on a local or preview copy where there is one.
4. Log it as `changed, not deployed`. Stop. The user deploys.

## verify

1. Take a new snapshot of the live site with the same start page and limit.
2. Run `snapshot-diff.js <before> <after> --expect <finding-id>`. Exit 0: log `fixed on the site`, with both file names. Anything else: log what it printed.
3. A new high finding comes first: show it and recommend undoing the change.
4. Not fixed: check deployment and caches before touching code. After a second failed attempt at the same finding, stop and explain what you know; the diagnosis is probably wrong.

## review (monthly is plenty)

1. Take a snapshot and compare it with the last one. Show new problems first.
2. Read the Search Console, Bing or answer files the user gives you, for equal periods. No data: write "not measured" and say which export would answer the question.
3. Say what went down as plainly as what went up. A change in the site and a change in traffic at the same time is not proof that one caused the other; name what else changed.
4. Suggest at most three next steps.

End with: what is waiting for the user, what was logged, and what the next turn will pick up.

Site and mode: $ARGUMENTS
