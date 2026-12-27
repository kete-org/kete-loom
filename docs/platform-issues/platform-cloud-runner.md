# [platform] A cloud runner with separate machines

**Problem.** On one computer the builder, the evaluator and the hidden scenarios share a disk, and generated code runs with the user's rights. Hiding scenarios there is a matter of discipline, not a barrier.

**Want.** The loop of `kete-loom factory run`, with each session on a fresh, isolated machine.

- The builder's machine gets the repository, the story and the plan. It never holds the hidden scenarios, tracker tokens, or anything that shows they exist.
- The evaluator's machine gets the built commit and the scenarios. It can't write to the repository.
- The engine and its record live on neither.
- Network access is closed, apart from the hosts in the signed contract.
- Machines are deleted after each session. Logs are kept for a set time, with secrets removed.

**What exists to build on.** The runner in `scripts/lib/factory-run.js` talks to an agent through a small adapter: `check()` and `run({ prompt, cwd, env, write, model, minutes, usd, allow, domains, signal })`. A cloud adapter would implement the same. The loop has to change in one place: it assumes a session's changes are in a local folder.

**Done when**

1. Given a builder told to search its whole machine, when it looks for hidden scenarios, then it finds neither them nor their path.
2. Given a build script that contacts a host outside the contract, when it runs, then the request fails and the report shows it.
3. Given a runner that dies in the middle of a story, when it starts again, then no finished story is built twice.
4. Given an evaluator, when it tries to push, then it is refused.

**Open questions.** Who pays for idle time, how long logs are kept, and in which regions this runs.
