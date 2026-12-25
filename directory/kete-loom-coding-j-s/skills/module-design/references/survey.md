# Architecture survey

Find the few places where a better shape would pay back. Read only: propose, don't change.

## 1. Pick where to look

If the user named an area, use it. Otherwise find where people work, because tidy structure in code nobody touches pays nothing:

```bash
git log --since=6.months --no-merges --name-only --format= | grep . | sort | uniq -c | sort -rn | head -30
```

Leave out lockfiles, generated files and snapshots. Say which period you used. If the history is short or was squashed, say so and ask for an area.

Read the glossary and the ADRs. A recorded decision isn't a finding. Raise it again only when the friction is real, and say that you are reopening it.

## 2. Read as someone making a change

Follow two or three real recent changes through the code. Note where you had to:

- open many small files to understand one idea,
- pass the same three values through several layers,
- learn a module's insides to call it safely,
- mock a neighbour to test simple logic,
- make the same edit in several places.

Apply the deletion test to each suspect. "It feels complicated" isn't a finding. A path and an example are.

## 3. Report candidates

At most five, best first:

```
### 1. <short name>                       strength: strong | worth a look | speculative
Where: <files>
Problem: <what it costs, with the change you followed>
Today: <a small diagram or list of who calls what>
Instead: <the same, after>
Gains: <what gets easier to change, find or test>
Cost and risk: <size, callers affected, public API or data touched>
```

Describe the new shape, not the exact interface; that comes when the user picks one. If the user wants something to show others, offer the same content as one self-contained HTML page saved outside the repo.

If nothing is worth doing, say so. A survey that always finds five problems can't be trusted.

## 4. Go deeper on one

Ask which candidate to take. Settle its constraints with the `grilling` skill if installed, then follow "Designing one". If the user turns one down for a lasting reason, offer to record it as an ADR so the next survey doesn't raise it again.
