# [runtime] A Factory view in Kete Code

**Problem.** A factory run can take hours. Today people follow it through `factory status`, a Markdown board and log files.

**Want.** One view, in the desktop app and in VS Code, with:

- a board of the stories by state, grouped by epic
- the story in progress: its state, round, last line of output, and the time since its last sign of life
- each gate with its result and a link to its evidence
- parked questions, with a box to answer them
- sessions, hours and dollars used, next to their limits
- pause, resume and stop

**What it reads.** `<git common dir>/kete-loom/factory/<run>/state.json` for the state, and `events.jsonl` for the history. Story text and comments come from the tracker. `.planning/factory/<run>/report.md` is the result.

**What it writes.** Nothing directly. Every action calls the engine (`kete-loom factory answer|pause|resume|stop --json`), so the rules stay in one place. The files carry hashes, and an edit by hand stops the run.

**Signing.** The engine accepts a signature from a terminal, or one marked as given in a chat. A button would need a third kind that an agent cannot press. Agree on that with Kete Loom before building it.

**Done when**

1. Given a run in progress, when a story changes state, then the board shows it within two seconds without a reload.
2. Given a parked story, when I answer in the view, then `factory status` shows it as ready.
3. Given a run from a newer engine, when the view doesn't know a field, then it shows the rest and says so.
4. Given story text with HTML or a script in it, when it is shown, then it is plain text.

**Not included.** Editing stories or the contract.
