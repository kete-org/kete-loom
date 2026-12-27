---
name: owasp
description: Check a web app or API against the OWASP Top 10:2025, category by category, with proven findings and an honest list of what was not checked.
license: MIT
metadata:
  kete-loom/version: "0.2.0"
  kete-loom/category: security
  kete-loom/risk: runs-commands
  kete-loom/argument-hint: "[folder] [--diff <base>] [A01 A07 ...] [--fail-on <severity>]"
  kete-loom/owner: "Kete-org"
---

Check the app below against the OWASP Top 10:2025. Report only; change code only after the user agrees.

With nothing named, check this whole repository. A folder checks only that folder. `--diff <base>` checks only what changed since that branch or commit. Category numbers check only those. `--fail-on high` (or `critical`, `medium`, `low`) also ends with pass, fail or could not decide; an unchecked category is never a pass. If this is a mobile app, use `/mobsf` or the `mobile-app-security` skill instead.

If the `owasp-top-10` skill is available, follow it. Otherwise:

1. List and count the entry points, and find the sensitive data and the actions that matter. Work from the code; ask only what it can't show.
2. Run the scanners that are already installed. Ask before installing any. Ignore the OWASP label in their rules: most are for 2021.
3. Review each 2025 category by reading the code, in this order:
   - A01 Broken Access Control, including SSRF
   - A07 Authentication Failures
   - A05 Injection
   - A06 Insecure Design
   - A10 Mishandling of Exceptional Conditions: does it refuse when something fails?
   - A04 Cryptographic Failures
   - A08 Software or Data Integrity Failures
   - A02 Security Misconfiguration
   - A03 Software Supply Chain Failures
   - A09 Security Logging and Alerting Failures
4. For each finding, name the attacker, the steps and the harm. If you can't, it is a false alarm (say why) or needs verification (say what is missing). Report each cause once, with every other place it occurs. If you rate a scanner's hit lower than it did, or dismiss a serious one, say why.
5. Ask in one message what code can't show: what must never happen in the business flows, who is alerted, and settings kept outside the repository.
6. Report a table with all ten categories: `issues found`, `none found`, `partly checked`, `not checked`, `not applicable` or `not in scope`, with what was checked and what was not. `none found` needs the files and lines you read, and for A01 and A07 how many entry points you read out of how many; a quiet scanner is not enough. Then list findings by harm, with `file:line` and a fix.
7. Keep the report outside the repository. Never show a whole secret. Never write "OWASP compliant", "passes the OWASP Top 10" or "secure".

Scope: $ARGUMENTS
