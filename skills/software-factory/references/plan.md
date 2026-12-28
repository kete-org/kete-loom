# From brief to signed contract

Read this for `/factory plan`, or when a run has no signed contract. Nothing is built here.

1. **Brief.** `brief-intake` finds the gaps and asks everything in one message. In `guided` mode you may ask as you go.
2. **Settings.** Write `.planning/factory.json` with `references/config.md`. Ask about the budget, the tracker and whether the factory may push. Set `parallel` to 2 or 3 when several stories don't depend on each other: it is the biggest saving of time. Leave it at 1 when the tests need a fixed port or one shared database, because stories test at the same time. Use the defaults for the rest, and say so.
3. **Requirements.** The `product-owner` agent writes `.planning/REQUIREMENTS.md`, epics and stories. Each requirement is marked `from brief`, `from answer` or `assumed`.
4. **Architecture.** The `architect` agent proposes the structure and the decisions that are hard to undo (language, storage, hosting, sign-in). Keep it to what the brief needs. Record each as an ADR with `architecture-decision-records`.
5. **First story:** a walking skeleton. The thinnest version that runs from end to end, with build, lint and test commands, setup and a README that gets a stranger started. Everything else depends on it.
6. **Backlog.** Cut stories so that they can be built side by side: different files where you can, and `dependsOn` only where one really needs the other. The longest chain decides how long the run takes. Create the items with `work-item-tracking`, then `engine init <brief>`, `engine import` and `engine preflight`. Fix what preflight reports; don't explain it away.
7. **Contract.** Show the user `contract.md`, and with it: every assumption, every requirement left out, the architecture decisions, and what they still have to provide (accounts, keys, a paid service). In `auto` mode this is the last question of the run, so ask what you can foresee now.
8. **Sign.** The user runs `engine sign` at a terminal, or clearly approves in the chat and you add `--how chat`. "Looks nice" about the plan isn't an approval; ask.
