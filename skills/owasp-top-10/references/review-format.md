# `review.json`

You write this file. `owasp-report.js report` checks it and refuses it with a list of what is wrong.

```json
{
  "v": 1,
  "edition": "2025",
  "repo": "shop-api",
  "commit": "<git rev-parse HEAD>",
  "mode": "full",
  "categories": {
    "A01": {
      "status": "issues found",
      "checkedBy": ["Opengrep"],
      "coverage": { "what": "routes read", "read": 41, "total": 41 },
      "evidence": [{ "file": "src/routes/orders.js", "line": 18, "note": "owner is not checked" }],
      "notChecked": ["rules in the API gateway"]
    },
    "A06": {
      "status": "partly checked",
      "reason": "nobody said which refunds must never happen",
      "evidence": [{ "file": "src/refunds.js", "line": 7, "note": "refund flow read" }]
    }
  },
  "findings": [
    {
      "id": "F1",
      "category": "A01",
      "alsoTouches": ["A06"],
      "title": "Any customer can read another customer's order",
      "severity": "high",
      "verdict": "TRUE_POSITIVE",
      "file": "src/routes/orders.js",
      "line": 18,
      "alsoAt": [{ "file": "src/routes/orders.js", "line": 19 }],
      "cwe": ["CWE-639"],
      "placedBy": "cwe",
      "scannerIds": [],
      "attacker": "any signed-in customer",
      "steps": ["open their own order", "change the id in the address"],
      "impact": "names, addresses and purchases of every customer",
      "fix": "load the order by id and the signed-in customer's id",
      "secondLook": "independent"
    }
  ],
  "questions": [{ "category": "A09", "ask": "Who is alerted when logins fail in bulk?", "answer": null }],
  "tools": ["opengrep-rules f1d2b56"]
}
```

## Categories

All ten, `A01` to `A10`, every time. The example shows two to stay short.

- `evidence`: files and lines you **read**, in the repository being checked. Needed for `none found` and `partly checked`.
- `coverage`: `what`, `read` and `total`, as whole numbers. A01 and A07 always need it when they are `none found` or `issues found`.
- `reason`: needed for `partly checked`, `not checked`, `not applicable` and `not in scope`, unless `notChecked` says it.
- `notChecked`: what is left. `none found` can't have any, nor a `coverage` that is short of its total.

## Findings

- `mode` is `full`, `diff` or `categories`. `diff` also needs `base`, the branch or commit it was compared with. The script compares with the point where this branch left it. To cite a line the change deleted, add `"at": "base"` to the finding or evidence.
- `scannerIds`: the ids from `owasp.json` that this finding settles. Put hits with the same cause, or dismissed for the same reason, in one finding. Each id belongs to one finding.
- `alsoAt`: every other place with the same mistake.
- `severityWhy`: needed when a scanner rated one of its hits higher than your `severity`.
- `placedBy`:
  - `cwe`: all its CWEs belong to this category.
  - `tool type`: the script put it there because the tool gives no CWE, or because it is a vulnerable package.
  - `reviewer`: you decided. Add `placedWhy`. Use this to move a finding, or to place one the CWE lists don't cover, such as NoSQL injection (CWE-943) in A05.
- `TRUE_POSITIVE` needs `attacker`, `steps`, `impact` and `fix`. Critical and high also need `secondLook`: `independent`, `self` or `none`.
- `FALSE_POSITIVE` and `NEEDS_VERIFICATION` need `reason`: what stops it, or which step is unproven. Dismissing a critical or high scanner hit also needs `secondLook`.

## Questions

`answer` is what the user said, in their words, or `null`. The report prints it, marked as not checked.

Secrets are cut to their first 4 characters in the report, but don't paste a whole one here either.
