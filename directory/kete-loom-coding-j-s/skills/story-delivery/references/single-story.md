# One story without a run

The gates need a run, so make a small one that holds only this story.

1. **Find the story.**
   - Markdown backlog: `node <work-item-tracking folder>/scripts/tracker.js list`.
   - Another tracker: read the item with `jira-integration` or `azure-devops-integration`, show it, and ask whether to copy it into the Markdown backlog with `tracker.js create`. Put its key in the description. Nothing is written back to that tracker unless the user asks.
   - Only a sentence in the chat: write the story with `user-story-writing` and get the user's yes first.
2. **Is it ready?** `tracker.js check` lists what is missing. Show it and ask; don't write criteria the user hasn't seen.
3. **Start the run.** Copy the story's text and criteria to `.planning/briefs/<story>.md` and use that as the brief. Never use `story.md` itself: the engine updates its status, and any change to the brief voids the signature.
   ```
   engine init .planning/briefs/<story>.md --run <story id in lower case>
   engine import --story <STORY-ID>
   engine preflight
   ```
   If the story depends on others that aren't done, `import` says which. Offer to do those first. With several runs in one repository, add `--run <id>` to every command.
4. **Show `contract.md` and ask the user to approve it.** They can sign at a terminal with `engine sign`. If they clearly approve in the chat, use `--how chat`. "Work on ST-004" asks for the work; it is not yet approval of the contract they haven't seen.
5. Continue with step 0 of the skill. At the end, the result is on `factory/<run>/integration`.
6. **Review once, before anything is merged.** Start `spec-reviewer`, `code-reviewer` (or the language's reviewer) and `security-reviewer` at the same time, each on the whole run: `<base>...factory/<run>/integration`. Nothing was reviewed before this. For a missing criterion, a confirmed bug, a stub, a weakened test or a critical or high security finding, don't offer the merge: show it, and offer to build the repair as a story. Otherwise offer `finishing-a-branch` to merge it or open a pull request, then `engine stop`.

If the user changes a must story, the engine asks for a new signature. That is intended.
