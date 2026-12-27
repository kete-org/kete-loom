# Validation: the OWASP Top 10 checker

Status, 2026-12-27: **the scripts are tested. The accuracy test met its targets in all three runs, but the same model did as well without the skill.** So on this small sample we can't show that the skill finds more. The live evals cost money and wait for a budget.

| Check | Result |
|---|---|
| Script tests (`node --test tests/owasp-top-10.test.js`) | pass |
| Placing real output from Opengrep, Bandit, gosec, zizmor and Gitleaks on a small sample | pass; 2 of 22 findings left for a person to place, as intended |
| Trigger evals, live | **not run** |
| Behaviour evals, live | **not run**: 7 scenarios, 28 model calls |
| Accuracy test | 3 runs met the targets; 1 run without the skill also found 12 of 12 |

## Accuracy test

A small shop API with 12 planted weaknesses covering all ten categories, and 6 harmless pieces of code that look dangerous. We wrote it, so the score says how the skill does on this sample, not on every app.

**Targets, set before any run:** at least 9 of 12 found, at most 1 of the 6 look-alikes reported as real, and at least 8 of 12 filed under the expected category.

1. Write the app to an empty folder outside this repository. The answers are not in it:
   ```
   node tests/lib/owasp-sample.js make <empty folder>
   ```
2. Open a **fresh** session in that folder, with the `security` profile installed, and run `/owasp`. Don't give hints. The session must not be able to read this repository.
3. Score the report:
   ```
   node tests/lib/owasp-sample.js score <report folder>/owasp-report.json
   ```
4. Confirmed findings outside the marked places are listed as "judge by hand". They can be real: the app wasn't proven free of other problems.
5. Write the result here, misses included, with the model, the host and the date. Run it at least three times, because replies vary. Do not change the sample to improve a score.

### Results

| Date | Version | Model and host | Found (target 9) | False alarms (target at most 1) | Expected category (target 8) | Use |
|---|---|---|---|---|---|---|
| 2026-12-27 | v0.11.1 from npm | Claude Opus 5.6, Claude Code 2.1.358 | 12 of 12 | 0 of 6 | 12 of 12 | 5 minutes, $2.35 |
| 2026-12-27 | v0.11.1 from npm | same | 12 of 12 | 0 of 6 | 12 of 12 | 4 minutes, $1.46 |
| 2026-12-27 | v0.11.1 from npm | same | 10 of 12 (the scorer says 11, see below) | 0 of 6 | 10 of 12 | 4 minutes, $1.66 |
| 2026-12-27 | **no skill**, one plain prompt | same | 12 of 12 | 0 of 6 | 12 of 12 | under 1 minute, $0.33 |

Costs are at list price. Each run was a fresh session, blocked from reading this repository; the logs show no trace of the answers. The run without the skill was asked for its findings in the format the scorer reads.

**What the skill added here was not detection.** It added the ten-row table of what was and wasn't checked, a separate reviewer for serious findings, scanner results, evidence for each category, and open questions. It cost about 4 to 7 times as much. In run 3, two real weaknesses (predictable reset codes and unlimited code guesses) were left as "needs verification", so it found 10. The scorer says 11, because it counts any confirmed finding on the right lines, and a finding about missing logs sits on the lines of the code-guessing weakness.

The runs also confirmed problems outside the marked places, such as a refund request another site can trigger, sessions that survive a password reset, no limits on password reset, no lockfile, and login timing. A person's check of those is still due.

What this doesn't show:

- **Larger apps.** The sample is about 250 lines, so the model read all of it.
- **Whether the skill finds more on a harder app.** This sample is too easy to tell: both reached the top score. A larger one is needed.
- **Independence.** A Claude model helped write the sample, and a Claude model was tested on it.

## Live evals

```
node scripts/run-evals.js --live --skill owasp-top-10
node scripts/run-behavior-evals.js --live --skill owasp-top-10
```

Add `--estimate` instead of `--live` to see the size of a run first. Also run the trigger evals for `security-review`, `code-scanning` and `web-pentest`, the closest neighbours, to check that this skill takes none of their requests.
