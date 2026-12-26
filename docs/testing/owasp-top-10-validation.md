# Validation: the OWASP Top 10 checker

Status, 2026-12-26: **the scripts are tested. How well a model finds problems with this skill is not measured.** The live runs below cost money and wait for a budget.

| Check | Result |
|---|---|
| Script tests (`node --test tests/owasp-top-10.test.js`) | pass |
| Placing real output from Opengrep, Bandit, gosec, zizmor and Gitleaks on a small sample | pass; 2 of 22 findings left for a person to place, as intended |
| Trigger evals, live | **not run** |
| Behaviour evals, live | **not run**: 6 scenarios, 24 model calls |
| Accuracy test | **not run** |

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

## Live evals

```
node scripts/run-evals.js --live --skill owasp-top-10
node scripts/run-behavior-evals.js --live --skill owasp-top-10
```

Add `--estimate` instead of `--live` to see the size of a run first. Also run the trigger evals for `security-review`, `code-scanning` and `web-pentest`, the closest neighbours, to check that this skill takes none of their requests.
