---
name: sbom
description: Create an SBOM and prove it is complete, or check a branch, release or supplier's SBOM for suspicious package changes.
license: MIT
metadata:
  kete-loom/version: "0.1.0"
  kete-loom/category: security
  kete-loom/risk: runs-commands
  kete-loom/argument-hint: "[nothing | branch or tag to compare with | SBOM file | package@version]"
  kete-loom/owner: "Kete-org"
---

Work out what is wanted from the text below, say which one you chose, and do it:

- **Nothing**: create an SBOM for this project and check it.
- **A branch or tag**: check what changed in the lockfiles since then.
- **An SBOM file**: check it as a supplier's claim.
- **A package and version**: find which releases and SBOMs contain it.

Don't install packages, sign, publish or upload anything without a yes.

If the `sbom-supply-chain` skill is available, follow it. Otherwise:

1. Find the lockfiles. None: say that nobody can state which versions ship, and stop.
2. Create the SBOM with the package manager's own command (`npm sbom --package-lock-only --sbom-format cyclonedx`, `pnpm sbom`, `uv export --format cyclonedx1.5`), else Syft or Trivy.
3. Count its packages and compare with the lockfile, development packages included. Tools can write an empty SBOM and report success.
4. Compare the lockfile with the last release or the main branch. Stop for a version whose hash changed, a new download address, or a new install script. Explain every new package.
5. Scan the SBOM (`osv-scanner scan source -L <file>` sends package names to osv.dev; `trivy sbom <file>` matches locally). An empty result means no known problem, not no problem.
6. Report the file, the counts, what changed, what was flagged, and what was not checked. Never call the project safe or compliant.

Target: $ARGUMENTS
