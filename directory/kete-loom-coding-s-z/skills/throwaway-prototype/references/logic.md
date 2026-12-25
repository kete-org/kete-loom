# Logic prototype

One HTML file that works by double-click: no build, no server, no libraries. A product owner or a customer should be able to use it without help.

## Two parts, kept apart

1. **The logic**: a pure function `next(state, action)` that returns the new state, or a reason the action isn't allowed. No page access, no clock, no randomness; pass the time in as part of the action.
2. **The page**: a thin layer that draws the state and sends actions.

If the logic never mentions the page, it can move into the real code later.

Use the project's own words for states and actions, from `GLOSSARY.md` if there is one.

## The page, from the top

1. The question in plain language, and "Prototype: nothing here is saved".
2. **The state now**, as labelled fields rather than raw JSON, with what just changed marked by more than colour.
3. **A button for every action**, always available. An action that isn't allowed answers with the reason. Hiding it would hide the rule you are testing.
4. **Scenarios**: short stories, each with a reset to a known start and its steps as buttons in order. Include the normal path, two things happening in an awkward order, and something that should be refused.
5. A log of actions, so the user can say exactly how they got somewhere.

Put user-typed text on the page with `textContent`, never `innerHTML`.

## Before handing over

Run every scenario. Then try to break it: the same action twice, actions out of order, a reset halfway. A surprise in the rules is a finding, so show it to the user instead of quietly fixing it.
