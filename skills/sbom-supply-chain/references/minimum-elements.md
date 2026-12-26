# What an SBOM should contain

Read this when `sbom-check` lists empty fields, or when someone asks what a customer or regulator expects. This is not legal advice; send questions about obligations to a qualified person.

## 2026 minimum elements

CISA, the NSA, the FBI and partner agencies from other countries published [2026 Minimum Elements for an SBOM](https://www.ic3.gov/CSA/2026/260729.pdf) in July 2026. It replaces the 2021 NTIA list and says it creates no new requirements by itself.

| About the document | About each component |
|---|---|
| Author (who ran the tool, not the tool) | Producer (who made it) |
| Author signature | Name |
| Data format name and version | Version |
| Generation context (before, during or after build) | Identifiers (a purl or CPE) |
| Timestamp | Hash value and algorithm |
| Tool name and version | Licence |
| SBOM version | Dependency relationship |

Practices that change how you work:

- **Coverage**: all components, including indirect ones, with no minimum depth. The 2021 list accepted top-level only.
- **Unknown information**: say whether a value is unknown or deliberately withheld.
- **Frequency**: a new SBOM for each build or release, and a corrected one when an error is found.

## Filling the gaps

| Field | How |
|---|---|
| Author | Generators leave it empty. Set it before signing: `jq '.metadata.authors = [{"name": "<organisation>"}]' sbom.cdx.json > sbom.final.cdx.json`. Ask the user for the name. |
| Generation context | CycloneDX: `.metadata.lifecycles = [{"phase": "pre-build"}]` for one made from a lockfile, `"build"` or `"post-build"` otherwise. SPDX 2.3 has no field for it; use the creation comment. |
| Producer | Rarely known by tools. Leave it empty and report it as unknown. The npm publisher is not always the producer. |
| Hash | Choose a generator that writes it (see `generators.md`). The definition is the hash of the component's file; npm's is the hash of the package archive. |
| Licence | Leave unknowns unknown and list them. |
| Signature | `sign-and-automate.md`. |

Change only these document fields. Adding or removing components by hand makes the file untrue.

## EU Cyber Resilience Act

Regulation (EU) 2024/2847, Annex I Part II asks manufacturers of products with digital elements for a machine-readable SBOM in a commonly used format, covering at least top-level dependencies. The main obligations apply from 11 December 2027; reporting of exploited vulnerabilities has applied since 11 September 2026. Publishing the SBOM is not required, but authorities can ask for it. Check the regulation's text before relying on this.
