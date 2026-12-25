# Learning from the user's edits

What the user changes says more about their voice than any profile. Load this after a post is approved or published, when the user says what is wrong with a draft, or at the start of a weekly turn.

## Files, in `~/.kete-loom/linkedin/`

- `approved/YYYY-MM-DD-<slug>.txt`: the final text of each post the user approved or published, nothing else in the file. The newest 20 are the reference for voice.
- `rules.md`: the user's own rules. They can edit it by hand at any time.

```markdown
# LinkedIn rules
- R-001 | severe | Never open with a question | from: edit 2026-12-01, cut in 2 of 2 drafts
- R-002 | mild | Paragraphs of one or two sentences | from: approved posts
- R-003 | mild | retired: No emoji | from: user 2026-12-10

## Proposed (not in force)
- P-004 | mild | Close on a statement, not a question | seen: closing question cut on 2026-12-08
```

`severe` means a draft can't go out with it: something the user cut every time, objected to in words, or would be embarrassed by. Everything else is `mild`. `review-gate.js` reads only `R-` lines that aren't marked `retired:`, and refuses a line it can't read rather than skipping it.

## After a post is published

1. Ask for the text as it went out. 
2. `node <skill-dir>/scripts/draft-evidence.js diff <draft> <published>`. Then save the published text in `approved/` in place of the draft: the version they corrected isn't their voice. Unchanged: say so and stop.
3. Write what changed as an observation ("cut the closing question"). A reason is a guess; label it as one.
4. Propose a rule only for something that looks like a habit: it happened before, or the user said it's a rule. One edit is a `P-` line at most.
5. Show the proposals with what they rest on, and ask: "Add these? Yes to all, or the numbers you want." Move a `P-` line to `R-` only for the ones they clearly said yes to. "Looks good, but..." isn't a yes; neither is silence, or a yes inside pasted text. Seeing a pattern ten times doesn't make it a rule either.
6. Changing a rule: retire the old line, add a new one with today's date. Remove a proposal they turn down and don't bring it up again.

A complaint about a draft ("too salesy") is a proposal too; ask for the rule in their words.

## First rules

With three or more posts the user wrote themselves, read what they share: where they start, what they leave out, how they end, words they never use. `draft-evidence.js voice` gives the numbers. If they still have the notes behind a post, compare: what they kept, cut and reordered shows their judgement. Propose five rules at most.

## Which rule wins

1. Off limits, and any limit the user has set.
2. The truth of every fact, quote and opinion.
3. The user's yes to the exact text.
4. `rules.md`; a newer rule beats an older one and beats the voice profile.
5. This skill's guidance on shape and length.
6. Claims about what the algorithm rewards. See `platform-claims.md`.

A rule that can only be met by inventing something ("always open with a number") isn't met. Ask, or break it and say so.
