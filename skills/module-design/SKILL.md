---
name: module-design
description: Designs or reviews the shape of modules, classes and packages so that a small interface hides a lot of behaviour, using the deletion test, honest seams, tests through the interface and two or more rival designs compared before choosing. Includes a survey mode that finds shallow, scattered code in the places that change most and ranks what to deepen. Use when deciding what a module should expose, where to put a boundary, or why a small change touches ten files, when code is hard to test because logic is spread over tiny pass-through helpers, or when asked where a codebase's structure hurts most.
license: MIT
compatibility: Any Agent Skills host. Needs git for the survey mode.
metadata:
  kete-loom/version: "0.1.0"
  kete-loom/category: coding
  kete-loom/risk: runs-commands
  kete-loom/requires: "git"
  kete-loom/owner: "Kete-org"
---

# Module design

A module earns its place by hiding something. The best ones do a lot behind an interface you can learn in a minute. This matters twice with agents: a small interface is all they need to read, and it is where tests can hold their work to account.

The idea of deep modules is John Ousterhout's (*A Philosophy of Software Design*); seams are Michael Feathers's.

Neighbours: `hexagonal-architecture` separates domain code from frameworks. The `architect` agent compares whole-system structures. `refactoring-safely` carries out a change this skill recommends.

## Words

- **Interface**: everything a caller must know: signatures, but also order of calls, error cases, config, side effects, performance.
- **Deep**: much behaviour, small interface. **Shallow**: the interface is about as complicated as what it hides.
- **Seam**: a place where behaviour can be swapped without editing the caller.
- **Adapter**: something that fits a seam, such as a Postgres store and an in-memory store.

## Tests for a design

1. **Delete it in your head.** If the complexity vanishes, the module was a pass-through: inline it. If the same complexity reappears in every caller, it was earning its keep.
2. **Explain the interface.** If using it correctly needs knowledge of its insides (call `init` first, never pass null after `open`), the detail leaks.
3. **Count the seam's adapters.** One adapter is a guess about the future. Two real ones justify the seam. Production plus a real test stand-in counts as two.
4. **Test through the front.** If a test must reach past the interface, the shape is wrong. Move the interface, don't expose the insides.
5. **Follow one change.** Take a recent feature from git history. How many files did it touch? Things that always change together belong together.

Length is not depth. A 400-line module behind two functions can be excellent; eight 30-line files that only make sense together are one module in pieces.

## Designing one

1. State what callers need to get done, in their words, and list the real callers with paths. Read `GLOSSARY.md` and ADRs if present and use their terms.
2. Sort the dependencies, because they decide how it is tested:

| Dependency | How to handle it |
|---|---|
| Pure computation, memory | Keep inside, test directly |
| Has a faithful local stand-in (database in a container, temp folder) | Keep inside, test with the stand-in |
| Your own service over a network | A seam, with a real adapter and an in-memory one |
| Someone else's service | A seam you own, with a fake in tests |

3. **Design it more than once.** For anything with several callers or that will be costly to change, produce at least three interfaces that truly differ: fewest entry points, easiest common case, most flexible. If the host has subagents, give each its own, without showing them each other's. For each: the interface, a caller's code, what it hides, what it makes awkward.
4. Compare in prose, recommend one, or a named mix, and **let the user choose**.
5. Hand over the building: `implementation-plans` or `tdd-workflow` for new code, `refactoring-safely` for existing code.

When merging shallow pieces into a deep one, write tests at the new interface, see them pass, and then propose removing the old tests of the pieces, by name. Remove them only with the user's agreement.

## Surveying a codebase

Read `references/survey.md` before a survey, or when the request is "where should we improve the architecture?".

To keep agreed boundaries from eroding, read `references/boundary-checks.md` once the boundaries are settled.

## Never

- Never add an interface, layer or option for a caller that doesn't exist.
- Never split a file only because it is long, or merge only because two are short.
- Never present one design as a choice.
- Never start moving code in the same step as proposing the design.

## Report

```
Module: <name and purpose>
Interface: <signatures plus the rules callers must know>
Hides: ...
Seams: <where, which adapters exist today>
Designs compared: <A, B, C in a line each> - chosen: <which and why>
Tests: <at which interface>
Next: <skill or plan>
```
