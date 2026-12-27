# A01 to A05

Read one section when you reach that category. Names and numbers are from the [OWASP Top 10:2025](https://owasp.org/projects/top-ten) (OWASP Foundation, CC BY-SA 4.0); the text here is our own.

## A01 Broken Access Control

Covers who may do what, to which record. Also covers SSRF, CSRF, open redirects and path traversal.

**Do**
1. List every route, resolver, queue consumer, scheduled job and file download. Count them; the report says "41 of 41 routes read".
2. For each, find the line that proves who is calling, and the line that proves **this** caller may touch **this** record. Middleware counts only if you saw it applied to this route.
3. Compare siblings. If five of six order routes filter by owner, read the sixth twice.
4. For every address the server fetches that a user can influence, run the SSRF bypass list in `security-review`'s `references/checklist.md`. Do the same for redirects.
5. For cookie logins, check that requests which change something need a CSRF token or a strict `SameSite` cookie.
6. GraphQL and WebSockets have one address and many doors. Check each resolver and each message type, including nested fields.

**Ask:** Is a role, user id, tenant or price read from the request instead of the session? Can a list, export or search return other people's rows? Are admin routes protected on the server, or only hidden in the menu?

**Proof:** the route, the missing check, and two accounts: what the first can read or change that belongs to the second.

**False alarms:** public data by design; ownership enforced in the query (`where owner_id = ?`), a policy layer or row-level security; an unguessable id is **not** a control, but it does lower the likelihood.

**Fix:** deny by default, and load records through the signed-in user (`user.orders.find(id)`) rather than checking afterwards.

**Code can't show:** rules in an API gateway or proxy.

**Deeper:** `auth-patterns`, `security-review`.

## A02 Security Misconfiguration

**Do**
1. Find what production really uses: environment files, framework settings, container and infrastructure files. Defaults count when nothing overrides them.
2. Check debug mode, sample accounts and pages, directory listings, stack traces, CORS with credentials, cookie flags, security headers, public storage, open ports, and XML parsers that resolve external entities.
3. Triage the hits from infrastructure and Dockerfile scanners here.

**Ask:** Does the safe setting hold if the environment variable is missing? Is the same configuration used for test and production?

**Proof:** the setting, the line that shows production uses it, and what an outsider gets from it.

**False alarms:** settings used only in development; headers added by a proxy you can see in the repository; hardening advice with no attacker, such as a missing `HEALTHCHECK`.

**Fix:** put the safe value in the default and make the unsafe one an explicit development choice.

**Code can't show:** what is live in the cloud account or on the server.

**Deeper:** `docker-patterns`, `terraform-patterns`, the `infra-reviewer` agent.

## A03 Software Supply Chain Failures

Wider than "outdated packages": it covers everything that can put code into the product.

**Do**
1. Known-vulnerable packages, from `dependency-audit`. File them here even when the bug inside is XSS or injection.
2. Is every dependency locked, with hashes? Is anything downloaded at build time (`curl | sh`, remote scripts, unpinned base images)?
3. CI: actions pinned to a commit, least-privilege tokens, and untrusted pull requests kept away from secrets.
4. Who can publish a package or deploy? What is unmaintained?

**Ask:** Would anyone notice if a dependency changed its contents or a new one ran an install script?

**Proof:** the package and version with its advisory, and whether the vulnerable part is reachable; or the workflow line and who can trigger it.

**False alarms:** advisories for functions the project never calls (say so, still list them); development-only packages, though those can still steal secrets from build machines.

**Fix:** upgrade or replace, pin, and check changes before merging.

**Code can't show:** branch protection, registry permissions, who holds deploy rights.

**Deeper:** `dependency-audit`, `sbom-supply-chain`, `github-actions-ci`.

## A04 Cryptographic Failures

**Do**
1. List the sensitive data first: passwords, tokens, payment and health data, identity documents. Follow each from arrival to storage, backups and logs.
2. Passwords: a slow password hash (argon2id, scrypt, bcrypt), never a plain digest.
3. Encryption: an authenticated mode, a fresh nonce each time, keys outside the code, no home-made schemes.
4. Tokens, reset codes and session ids come from a cryptographic random source. Signatures are verified with a fixed algorithm.
5. Nothing sensitive travels over plain HTTP, including calls between services.

**Ask:** Did this data need to be stored at all? What happens when a key must be replaced?

**Proof:** the data, the weak step, and how an attacker gets close enough to use it.

**False alarms:** MD5 or SHA-1 used for a cache key or checksum with no security role; `Math.random` for display or sampling; test keys.

**Fix:** the platform's vetted library with its safe defaults.

**Code can't show:** the TLS setup as deployed, or key rotation. Certificate checking switched off belongs in A07 by OWASP's list (CWE-295).

**Deeper:** `auth-patterns`, `security-review`.

## A05 Injection

Untrusted text that ends up being run or interpreted: SQL, NoSQL, shell, templates, HTML (XSS), LDAP, headers.

**Do**
1. Trace from the entry point to the place it is interpreted, naming each `file:line`. Check raw queries, ORM escape hatches, query objects built from the request body, shell calls, template strings and unescaped HTML.
2. Include stored input: a name saved today and printed in an admin page tomorrow.
3. Templates: is user text ever part of the template itself, not just a value in it?
4. Read the filters, then look for a path that avoids them.

**Ask:** Where does the code build a query, command or page out of strings? Which table, column or sort order comes from the user? Those can't be bound as parameters and need a fixed list.

**Proof:** the full path and an input that changes the meaning, not only the content.

**False alarms:** values bound as parameters; templates that escape by default; fixed strings; ORMs used normally.

**Fix:** parameters, argument arrays without a shell, automatic escaping, and a fixed list for names.

**Not in OWASP's CWE list, but belongs here:** NoSQL injection (CWE-943) and template injection (CWE-1336). Place them yourself, with the reason.

**Code can't show:** filters in front of the app. They lower the likelihood; they don't fix the hole.

**Deeper:** `security-review`, `references/triage-guide.md` in `code-scanning`.
