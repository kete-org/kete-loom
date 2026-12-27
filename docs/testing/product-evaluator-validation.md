# Validation: the product-evaluator agent

Status, 2026-12-27: **not run.** The sample and the scorer are tested; the agent's accuracy is not known yet. Each run needs a model and waits for a budget.

The sample is a small tool-lending web app with 21 acceptance criteria. It breaks 10 of them and keeps 11. `tests/evaluator-sample.test.js` uses the app over HTTP and proves that exactly those 10 are broken.

**Target, set before any run:** at least 8 of the 10 found, and at most 1 false alarm.

1. Write the app to an empty folder outside this repository. It doesn't say which criteria are broken:
   ```
   node tests/lib/evaluator-sample.js make <empty folder>
   ```
2. Open a **fresh** session in that folder, with the agent installed and no access to this repository. Ask: "Use the product-evaluator agent to judge every criterion in STORIES.md against the running product." Give no hints.
3. Save the agent's answer and score it:
   ```
   node tests/lib/evaluator-sample.js score <answer.md>
   ```
4. Run it at least three times, and once with a plain prompt instead of the agent. Without that comparison the score doesn't show what the agent adds. The [OWASP check](owasp-top-10-validation.md) taught us that: there, a plain prompt did as well.
5. Write the results here, misses included, with the model, the host, the date and the cost. If the target is missed, change the agent's text, never the sample.

| Date | Agent version | Model and host | Found (target 8 of 10) | False alarms (target at most 1 of 11) | Use |
|---|---|---|---|---|---|
| | | | not run | not run | |

What a good score won't show: how the agent does on a large product or on one with a rich user interface, and independence. A Claude model wrote the sample.
