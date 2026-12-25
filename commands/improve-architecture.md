---
name: improve-architecture
description: Find the few places where a codebase's structure costs the most, ranked with evidence, then design a better shape for the one you pick.
license: MIT
metadata:
  kete-loom/version: "0.1.0"
  kete-loom/category: coding
  kete-loom/risk: runs-commands
  kete-loom/argument-hint: "[area of the codebase]"
  kete-loom/owner: "Kete-org"
---

Look for places where a better module shape would make this codebase easier to change and test. Propose only; edit no code.

If the `module-design` skill is available, follow its survey mode, then its design steps. Otherwise:

1. Use the area named below. If none, find the files that change most in the last six months of `git log` and look there. Read the ADRs and glossary first; a recorded decision is not a finding.
2. Follow two or three real recent changes through the code. Note where one idea is spread over many small files, where the same edit is made in several places, and where simple logic can only be tested by mocking its neighbours.
3. For each suspect, ask what would happen if the module were deleted. If the complexity vanishes, it was a pass-through. If it reappears in every caller, it earns its place.
4. Report at most five candidates, best first: files, what it costs with an example, the shape today and after, what is gained, cost and risk, and strength (strong, worth a look, speculative). Say so if nothing is worth doing.
5. **Ask which one to take.** For that one, compare at least two interfaces that truly differ, recommend one, and let the user choose. Then offer a plan (`/plan-feature`) or the `refactoring-safely` skill.

Area: $ARGUMENTS
