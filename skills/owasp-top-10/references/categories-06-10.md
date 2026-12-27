# A06 to A10

Read one section when you reach that category. Names and numbers are from the [OWASP Top 10:2025](https://owasp.org/projects/top-ten) (OWASP Foundation, CC BY-SA 4.0); the text here is our own.

## A06 Insecure Design

The code does what was planned, and the plan is the problem. No scanner finds this.

**Do**
1. Pick the flows that move money, access or data: sign-up, checkout, refunds, coupons, invitations, exports, password reset, tenant switching.
2. For each, try to break the order: skip a step, repeat one, run two at once, go back, use an expired link, send a negative or huge number.
3. Look for limits: attempts, amounts, uploads, invitations, expensive searches.
4. Look for trust in the client: prices, totals, roles or "verified" flags sent by the browser or app.
5. File uploads: type checked by content, size limited, stored where they can't run or be served as pages.
6. Check then use: two requests at once must not both pass the check. Look for a read followed by a write without a lock, a transaction or a unique rule in the database.
7. Private pages must not end up in a shared cache, secrets must not travel in addresses, and other sites must not be able to frame pages that change something.
8. Follow one tenant's data and ask what keeps it apart from the next one.

**Ask the user:** What must never happen here? Who could profit from abusing this? The status stays at best `partly checked` until they answer.

**Proof:** the steps, in order, and what the attacker ends up with.

**False alarms:** a rule the business chose on purpose. Ask before calling it a flaw.

**Fix:** enforce the rule on the server, at the point where the state changes, with a test for the abuse case.

**Deeper:** `threat-modeling`, and `payments-reviewer` or `billing-reviewer` for money.

## A07 Authentication Failures

**Do**
1. Read login, sign-up, reset, email change, MFA, "remember me", logout and token refresh from start to end.
2. Check limits on guessing passwords and codes, per account and per address.
3. Sessions: a new id after login, ended on the server at logout and password change, with a sensible lifetime.
4. Tokens: signature, algorithm, issuer, audience and expiry are all checked. Certificate checks are never switched off.
5. WebSockets that rely on cookies check the `Origin` header (CWE-1385).
6. Triage the hits from secret scanners here. A real credential must be rotated by the user.

**Ask:** Do login and reset answer differently for accounts that exist? Can a reset link be used twice? Is there a second door, such as an old API or a support login, without the same rules?

**Proof:** how an attacker becomes someone else, step by step.

**False alarms:** publishable keys meant for the browser; example and test values; limits enforced by an identity provider you can see configured.

**Fix:** use the framework's or provider's flow rather than your own.

**Code can't show:** the identity provider's settings, such as MFA rules and lockout.

**Deeper:** `auth-patterns`.

## A08 Software or Data Integrity Failures

Trusting code or data without checking that it is what it claims to be. A03 is about where code comes from; this is about accepting it, or data, unverified.

**Do**
1. Unsafe deserialisation of anything a user can reach: `pickle`, native Java serialization, unsafe YAML loaders.
2. Webhooks: the signature is checked on the raw body, with a constant-time comparison, before anything happens. Replays are refused.
3. Scripts from another host have an integrity hash. Updates and plugins are signed and checked.
4. Fields a user should not set (`isAdmin`, `balance`) can't be filled from the request body. In JavaScript, merging user objects must refuse `__proto__` (CWE-1321).

**Ask:** What data comes back to the server from the client (cookies, hidden fields, tokens) and is believed?

**Proof:** the unverified input, who can send it, and what it changes.

**False alarms:** deserialising data only the server can write (show why); signature checks done in a library or middleware you read.

**Fix:** a plain data format with a schema, signature checks, and a fixed list of fields that may be set.

**Code can't show:** artifact signing outside the repository.

**Deeper:** `security-review`, the integration skill for the provider, `payments-reviewer`.

## A09 Security Logging and Alerting Failures

**Do**
1. Check that these leave a record with who, what, when and result: logins and failures, denied access, password and role changes, payments, exports, admin actions.
2. Check what must **not** be there: passwords, tokens, card or health data, whole request bodies.
3. Text from users can't forge log lines, and log viewers escape it.
4. Look for an alert rule, and for someone who receives it.

**Ask the user:** Who is alerted when logins fail in bulk or an export is unusually large? When did an alert last reach a person? The status stays at best `partly checked` until they answer.

**Proof:** the event that leaves no trace, and what an attacker could do unnoticed; or the secret and the log line that writes it.

**False alarms:** logging added by middleware or the platform; masked values.

**Fix:** structured events from one place, with fields to mask by name, and an alert that has an owner.

**Deeper:** `observability`, `error-handling-patterns`.

## A10 Mishandling of Exceptional Conditions

New in 2025. The question is what happens when something goes wrong: does the code **fail closed**?

**Do**
1. Start with authorization, payment, signature checks and rate limits. Follow the error path of each. If the call throws or times out, is the answer "no"?
2. Look for defaults set before the check (`let allowed = true`), empty or broad catches, ignored return values, and missing `else` or default branches.
3. Steps that belong together: if the third fails, are the first two undone?
4. Files, locks and connections are released on the error path too.
5. Missing, empty, extreme or unexpected values are handled. One bad request can't stop the process.
6. Errors shown to users hide queries, paths and stack traces.

**Ask:** What does an attacker gain by causing this error on purpose?

**Proof:** how to trigger the error, and the state it leaves behind.

**False alarms:** an optional feature that fails open by choice (analytics, recommendations); a catch that logs and rethrows; a global handler that already refuses.

**Fix:** start from "refused" and grant only on proven success; use a transaction for steps that belong together.

**Not in OWASP's CWE list, but often raised here:** unlimited use of memory, time or requests (CWE-400, CWE-770) and slow regular expressions (CWE-1333). Place it by its cause: a missing business limit in A06, a crash on bad input here.

**Code can't show:** behaviour under real load.

**Deeper:** `error-handling-patterns`, the `silent-failure-hunter` agent.
