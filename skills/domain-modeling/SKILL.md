---
name: domain-modeling
description: Builds and maintains a project's shared vocabulary in a GLOSSARY.md, with one agreed name per concept, a short definition, the synonyms to avoid and the relationships between terms, by challenging fuzzy or conflicting words, testing them on concrete situations and checking them against the code. Use when a team or codebase uses several names for one thing or one name for several, when someone asks what "account" or "order" really means here, wants a ubiquitous language, a domain glossary or bounded contexts, or needs terms settled before naming modules, tables or APIs.
license: MIT
compatibility: Any Agent Skills host. Reads the repository and writes Markdown glossary files.
metadata:
  kete-loom/version: "0.1.0"
  kete-loom/category: coding
  kete-loom/risk: writes-files
  kete-loom/owner: "Kete-org"
---

# Domain modeling

One word per concept, one concept per word, the same in conversation, code and docs. An agent that shares the project's vocabulary reads less, guesses less and names things so the next reader finds them.

Neighbours: `prose-translation` keeps glossaries for translating between human languages. `architecture-decision-records` holds the reasons for decisions; the glossary only holds meanings.

## 1. Find what exists

Look for `GLOSSARY.md`, `GLOSSARY-MAP.md`, `CONTEXT.md` or a glossary under `docs/`. Use it, in its own format and place. If there is none, create `GLOSSARY.md` at the root when the first term is settled, not before.

Then gather the words in use: type and table names, routes, UI labels, docs, and what the user says. Look for:

- one thing with several names (`client`, `customer`, `account`),
- one name for several things ("order" as a basket, a purchase and a shipment),
- a general word doing a specific job ("item", "status", "process"),
- a definition the code contradicts.

## 2. Settle terms one at a time

For each problem, show the evidence with paths, propose the name and definition, and let the user decide:

> `Account` in `billing/` is the company that pays. In `auth/` it's one person's login. I'd call them **Customer** and **User**. Agree?

Test the boundary with a real situation: "Ama pays for a team of five. How many Customers, how many Users?" If the definition can't answer it, it isn't finished.

When the user uses a word against its definition, say so at once: either the sentence or the glossary is wrong.

When the user says how something works, check the code. If they differ, report both and ask which is right. Don't quietly write down either.

## 3. Write it down as it is settled

```markdown
# Glossary

## Billing

**Customer**: The company or person that pays us. Has one or more **Users**.
_Avoid_: account, client

**Invoice**: A request for payment for one billing period, sent to a **Customer**. Never edited after it is sent.
_Avoid_: bill, receipt
```

- One or two sentences on what the thing *is*. How it is stored or computed belongs in the code.
- Bold other glossary terms, so relationships are visible. State counts where they matter ("exactly one").
- `_Avoid_` lists the words people really use for it, not every synonym.
- Only terms with a meaning special to this project. "Timeout" and "retry" don't belong.
- Group under headings once there are more than about ten.

Update the file as each term is settled. Saving it all for the end loses the ones settled first.

## 4. Several contexts

If one word rightly means different things in different parts of the business, don't force one meaning. Give each part its own `GLOSSARY.md` beside its code, and add a root `GLOSSARY-MAP.md`:

```markdown
# Glossary map
- Ordering (`src/ordering/`): takes and tracks purchases
- Shipping (`src/shipping/`): moves parcels

## Between them
- Ordering → Shipping: `OrderPlaced` creates a **Parcel**. Shipping knows the order's id and nothing else about it.
```

Start with one file. Split only when a real conflict shows up.

## 5. Put it to use

- Use the glossary's terms in names, tests, commits, tickets and replies.
- Point to it in one line of `AGENTS.md` (or the project's agent instructions), with the user's agreement, so later sessions read it.
- List code that uses an avoided word. Renaming is separate work for `refactoring-safely`; public names, columns and API fields need a migration.
- Suggest an ADR only when a choice is hard to undo, would surprise a later reader and had a real alternative.

## Never

- Never settle a term yourself when people use it in two ways. That is the user's decision.
- Never rename code while modeling.
- Never fill the glossary with every noun in the code. An unread glossary is worse than a short one.

## Report

Terms added, changed and removed; conflicts still open and who can settle them; code that uses avoided words, by path.
