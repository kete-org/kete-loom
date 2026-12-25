---
name: linkedin-post
description: Turn an idea into an approved, copy-ready LinkedIn post in the user's own voice - find one specific true fact, source any claims, offer three hooks, draft, check it against the user's notes, have an independent critic review it, and log it once approved. Never publishes.
license: MIT
metadata:
  kete-loom/version: "0.2.0"
  kete-loom/category: business
  kete-loom/risk: writes-files
  kete-loom/argument-hint: "<the idea, or what happened>"
  kete-loom/owner: "Kete-org"
---

Write a LinkedIn post for the idea below with the `linkedin-content` skill, in this order. Stop where a step needs the user.

1. **Voice.** Load the voice profile, rules and newest approved posts (`~/.kete-loom/linkedin/` or the folder the user keeps). If there is none, ask for three of the user's posts and propose one; don't draft in an invented voice.
2. **Objective and reader.** Say in one line who the post is for and what they should do or think after it. Check the profile's off-limits list.
3. **The true thing.** Make sure the idea has one specific fact the user owns. Look in the story bank first; if it isn't there, ask. Save their words to a notes file. Never fill the gap with an invented number; use `{{your number}}` or `{{your take on X}}`.
4. **Sources.** For any claim about the world, verify it with the `fact-checking` skill (or `deep-research`), keep the link and its date, or drop the claim.
5. **Hooks.** Three opening lines, each on a different fact or moment (one, if the notes hold only one); recommend one.
6. **Draft** on the chosen hook, shaped for the feed.
7. **Check.** Run `ai-prose-cleanup`'s `prose-scan.js` (tier 1 must be zero) `post-check.js` (zero errors) and `draft-evidence.js source` (clean), fix, and report the results.
8. **Review.** Send the draft and notes to the `linkedin-critic` agent and let `review-gate.js` decide: pass, revise only the listed issues, or stop after three rounds and show what is still open.
9. **Approval.** Show the copy-ready block and the readiness summary. Only on an explicit "yes", log it as `approved` and save the text. The user publishes it; mark it `published` only when they confirm, with the URL, then learn from anything they changed.

If the user's own app publishes through the official API, hand the approved text to the `social-media-publishing` queue with the approver recorded. Never post, schedule or automate LinkedIn from here.

Idea: $ARGUMENTS
