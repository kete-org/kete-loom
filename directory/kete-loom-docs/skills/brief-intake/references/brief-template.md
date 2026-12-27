# Brief template

Copy the headings. Short answers are fine; "you choose" is an answer, an empty line is a question.

```markdown
# <Product name>

Problem and users:        who has what problem today
Core value:               the one thing it must do well
User roles:               and what each may do
Main flows:               numbered, step by step, including what happens when it fails
Data:                     what is stored, what is sensitive, how long it is kept
Integrations:             service, purpose, test account available? (yes/no)
Look and feel:            references, brand, devices
Stack and hosting:        required, preferred, or "you choose"
Quality needs:            load, speed, accessibility, offline, languages, compliance
Out of scope:             what not to build
Done means:               3 to 10 things I will try, and what I should see
Budget and deadline:
```

## What makes a brief work

- **"Done means" does the most.** "Booking works" can't be checked. "I book Tuesday 10:00, a second person can't book it, and I get an email" can.
- **Say what goes wrong.** Each main flow needs its unhappy path: no network, used twice, not allowed, not found.
- **Name the limits.** "Fast" is a wish; "a list of 5,000 rows opens within a second on a mid-range phone" is a requirement.
- **Exclude something.** Work that isn't excluded tends to be built.
- **Never put secrets in the brief.** Name the variable (`STRIPE_KEY`) and who has it.
