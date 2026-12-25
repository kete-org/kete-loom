# Story bank and interview

The voice profile holds how the user sounds. The story bank holds what they have to say. Load this when an idea has no concrete fact, when the user says they have nothing to post about, or when they ask to be interviewed.

Save as `~/.kete-loom/linkedin/stories.md`. It holds career details, money and other people's names: tell the user where it is, and never put it in a repository.

## Interview

One question at a time. Ask about **one moment**, not a category: a category gets a summary back, and a summary can't be posted.

| Ask | Instead of |
|---|---|
| "When did this last actually happen to you?" | "What are your main challenges?" |
| "What was it before, what was it after, and how did you measure it?" | "What were the results?" |
| "What did you believe a year ago that you no longer do? What did it take?" | "What have you learned?" |
| "Which part was yours, and which was the team's?" | "What did you achieve?" |
| "What do you check now that you never used to?" | "What was your biggest failure?" |
| "Who in your field would argue with you about this, and what would they say?" | "What makes you different?" |
| "What story do you already tell at dinner?" | "Any other stories?" |

- Press a vague answer once ("which month?", "roughly how many?"), then take what you get. Twice is an interrogation.
- "I'd rather not say" ends that subject. Write it under Off limits in the voice profile so nobody asks again.
- Keep their words. A tidy paraphrase loses the part worth posting.
- Ask directly who can be named. Never infer it.
- Never fill a gap with something plausible. A guess in the bank becomes a false claim in a post.
- A CV or a profile lists roles. It doesn't replace asking.

**For one post**, five answers are enough: the moment and its date; the number and how it was measured; what they had wrong; who disagrees; what the reader should do differently. Read them back and let the user correct them: the correction is often the best line. An empty answer stays empty and is labelled empty.

## File

```markdown
# Story bank: <name>    updated <date>

## Moments
- S-001 | <date> | <what happened, their words> | number: <figure, how measured> | name: free / ask first / never | used: <log dates>

## Changed my mind
- S-00N | <what I believed> -> <what I believe now> | <what it took>

## Went wrong
- S-00N | <what broke> | <what it cost> | <what I do now>

## I'd defend this
- S-00N | <position> | who disagrees: <who> | what it costs me: <...>

## Stories I already tell
- S-00N | <two lines> | <the point>
```

When a draft uses an entry, add the date to `used`. Plans pick unused entries first. A story can come back after a few months from another angle, never as a reworded copy.
