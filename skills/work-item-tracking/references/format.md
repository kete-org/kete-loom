# Backlog file formats

## story.md

```markdown
---
id: ST-001
epic: EPIC-01
title: Sign up with email
status: todo
labels: []
priority: must
size: S
requirements: [AUTH-01]
depends_on: []
external_key: "clinic:sign-up"
---

As a visitor, I want an account so that I can book.

## Acceptance criteria

- AC1: Given a new email, when I sign up, then I am signed in.
- AC2: Given a used email, when I sign up, then I see "Already registered".

## Out of scope

Social sign-in
```

- `status`: `todo`, `in_progress`, `in_review`, `done` or `cancelled`.
- `priority`: `must`, `should` or `could`. `size`: `S` or `M`; split anything larger.
- `depends_on`: IDs of stories that have to be integrated first.
- Each criterion is one list item in the form Given, when, then.
- Other fields and sections, such as `assignee` or `## Notes`, are kept but not read. Put anything that must be built in a criterion.
- Put text with a colon or a quote in double quotes: `title: "Sign up: email"`.

`epic.md` has the same fields without `epic` and `size`, and a short goal as its text.

## REQUIREMENTS.md

`tracker.js coverage` reads every table with an `ID` and a `Priority` column in `.planning/REQUIREMENTS.md`. Rows whose `Status` is `dropped` or `deferred` don't count. If there is a `Source` column, it must say `from brief`, `from answer` or `assumed`.

## Items file for `tracker.js create`

```json
[
  { "type": "epic", "externalKey": "clinic:accounts", "title": "Accounts", "description": "People can have an account.", "priority": "must" },
  {
    "type": "story", "externalKey": "clinic:sign-up", "parentKey": "clinic:accounts", "title": "Sign up with email",
    "description": "As a visitor, I want an account so that I can book.",
    "acceptanceCriteria": ["Given a new email, when I sign up, then I am signed in."],
    "outOfScope": "Social sign-in", "priority": "must", "size": "S", "requirementIds": ["AUTH-01"], "dependsOn": []
  }
]
```

`parentKey` and `dependsOn` take an `externalKey` from the same file or the ID of an item that already exists.
