---
name: linkedin-loop
description: Run one bounded turn of a LinkedIn routine from the files on disk - today (answer comments, draft a few outbound), week (learn from edits, plan, draft and review posts) or review (what worked, one thing to test). Drafts only; the user publishes everything.
license: MIT
metadata:
  kete-loom/version: "0.1.0"
  kete-loom/category: business
  kete-loom/risk: writes-files
  kete-loom/argument-hint: "today | week | review [notes, comments or an export]"
  kete-loom/owner: "Kete-org"
---

Run one turn of the LinkedIn loop with the `linkedin-content` skill. One turn ends with something for the user to decide; it never schedules itself, publishes, likes, comments or opens linkedin.com. If the user puts this on a timer, each run still only drafts.

**Start every turn** by reading `voice.md`, `rules.md`, `plan.md` and `log.md` in `~/.kete-loom/linkedin/` (or the folder the user keeps), and say in one line where things stand: drafts waiting for a yes, approved but not confirmed published, experiments due. Pick up from there; don't start again. If there is no voice profile, set it up first and stop there.

With no mode given: `review` if an experiment is due or an export is attached, `week` if the plan has ended, otherwise `today`.

## today (about 15 minutes of the user's time)

1. Ask once for what is waiting: comments under their posts, replies to their comments, and up to five posts they want to comment on, all pasted. Nothing pasted: list who from the plan to look at, and stop.
2. Inbox first. Triage and draft replies (the skill's engagement reference), then threads that need a follow-up.
3. Outbound: at most five comments, never two to the same author.
4. One approval block for the lot. The user can drop or change any line. Log what they approve.

## week

1. **Learn.** For each post published since the last turn, ask for the final text if it may have changed, then follow the skill's learning reference: save it, diff it, propose rules. Wait for the yes before writing any.
2. **Collect.** Ask what happened this week: a conversation, a number, a mistake, a decision. New facts go to the story bank.
3. **Plan** the slots the user can really keep (the skill's planning reference), each with an angle and where its facts are. No material for a slot: leave it empty and say so.
4. **Draft one post at a time**, with the check and critic loop from the skill (three rounds at most). Show it and wait before starting the next. Stop when the week is covered, the user stops, or three posts have been drafted.

## review

1. Run `post-metrics.js` on the export, with `--previous` when there is an older one.
2. Judge the experiment that was running: kept, dropped or not enough posts, by the measure written down beforehand.
3. Give at most three actions, and start at most one new experiment. Write both to `plan.md`.

## Stop

- The user hasn't answered something this turn needs. Ask it once, save the state, stop.
- The critic loop stopped on a post: hand it over with the open issues and leave that post there.
- Two posts in a row stopped that way: the rules, the notes or the angle are wrong. Say which you think it is instead of drafting a third.

End with: what is waiting for the user, what was logged, `learned: <rule ids or nothing new>`, and what the next turn will pick up.

Mode and input: $ARGUMENTS
