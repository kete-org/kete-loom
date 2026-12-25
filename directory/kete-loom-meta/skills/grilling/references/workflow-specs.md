# Grilling a recurring chore into a workflow spec

Use when the user wants to hand off something they do again and again. The output is one spec per chore, clear enough that someone could build it without asking a question.

## Find the chore

Ask about an ordinary week before proposing anything: what arrives, what they check, what they copy from one place to another, what they put off. Suggest repeating patterns they didn't name. Pick one, by how often it happens times how much it costs.

Use the user's own names for tools and channels, and keep them the same throughout.

## Settle these

| Question | Notes |
|---|---|
| What starts it? | An event (a message arrives) usually beats a clock, which runs when there is nothing to do |
| What goes in, from where? | Name the system and who has access |
| What comes out, and who uses it? | If nobody would miss it, the chore should be dropped, not automated |
| Which steps need judgement? | Fixed rules become code. Don't put a model where a rule works |
| Where does a person decide? | See below |
| What happens when it fails or runs twice? | Name who finds out and how |
| What may it never do? | Send, pay, delete or publish without approval |

Some workflows need no model, no schedule and no approval. Don't add them to look complete.

## Put the person late

Do all the preparation first and ask once, near the end. Anything irreversible or outward-facing still comes after the approval.

What the person sees is a summary they can decide from in seconds: what was made, why, what is unusual, and a link to the full thing. Not the raw output.

## Spec

Save to the folder the user names, or `workflows/<name>.md`:

```markdown
# <Name>
Outcome: <one sentence>
Starts when: <event or schedule>
Inputs: <system, access needed>
Steps: 1. ... (rule | judgement | person)
Approval: <what is shown, choices, what happens with no reply> | none
Output: <where it goes, who uses it>
On failure or repeat: ...
Never: ...
```

Done means: read it as the builder and you have no question left. Building it is separate work: `agent-harness-design` or `autonomous-loops`.
