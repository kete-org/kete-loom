# Keeping boundaries with a check

A boundary that exists only in a document is crossed within weeks. Once the user has agreed one, make the build enforce it.

1. Use what the project has first: package `exports`, language visibility (`internal` in Go, Kotlin and C#, module declarations in Java), workspace packages, an existing lint plugin.
2. If that isn't enough, use the ecosystem's import checker: `dependency-cruiser` or `eslint-plugin-boundaries` (JavaScript, TypeScript), `import-linter` (Python), ArchUnit (JVM), NetArchTest (.NET). A new dependency needs the user's agreement.
3. Write few rules, from the agreed design: outsiders import only a module's public entry; no cycles; which modules may depend on which.
4. **Prove each rule bites.** Add an import that breaks it, run the check, see it fail with that rule's name, and remove the import. A rule never seen failing may match nothing, often because of a path pattern or an unresolved alias.
5. If existing code breaks a rule, record today's violations as a baseline, with the user's agreement, and fail only on new ones. Don't loosen the rule.
6. Run it where lint runs, locally and in CI.

Report the rules, the proof for each, and the size of the baseline.
