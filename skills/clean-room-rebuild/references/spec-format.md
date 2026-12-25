# Behaviour spec format

`spec/<area>.md`, one block per behaviour:

```markdown
### B14: Empty input
When the input file is empty, the program prints nothing on standard output and exits with status 2.
Example: `convert empty.csv` -> no output, exit 2
Evidence: casebook E9; cases `empty-file`, `empty-stdin`
Confidence: observed
Compatibility: scripts check the exit status, so it must be exactly 2
```

- **ID**: never reused, so tests, questions and reports can point to it.
- **Statement**: one behaviour, seen from outside. "And" usually means two entries.
- **Confidence**: `observed` (you saw it), `documented` (public documentation says so; cite it), `estimated` (say from what).
- **Compatibility**: only when an exact value matters to something else. This is the one reason to carry over an exact message, field name or number.

Also write `spec/README.md`: what the program is for, who uses it, words used in the spec, what is out of scope, and behaviours you know you did not explore.

## What crosses the wall

| Crosses | Stays in `study/` |
|---|---|
| "Rows are sorted by date, then by name, ignoring case" | "It builds a tree in `sortRows2` and walks it twice" |
| "The third field is the record count, 16-bit, little-endian" | The struct definition with the original's names |
| "Retries three times, waiting 1, 2 and 4 seconds" (seen in a capture) | The decompiled retry loop |
| "Buttons have 8 px corners and 16 px side padding" | The original style sheet |
| A neutral placeholder and its size | The logo or photo |

An algorithm needs care. If only one method gives the same output (a published checksum, say), name the published method and cite its public source. If several would do, specify the result and let the builder choose.

## CROSSINGS.md

```markdown
| Date | Files | Author | Reviewer | Result |
|---|---|---|---|---|
| 2026-01-14 | import.md, B1-B9 | study session 1 | review session 1 | B4 sent back: internal name |
```
