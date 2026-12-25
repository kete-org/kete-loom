# A docs site for a library or tool

For planning or repairing a whole site, not one page.

## Give every fact one home

| Section | Owns | Links to |
|---|---|---|
| Quick start, one per way of using it (CLI, library, each framework) | the shortest path to something working | the ideas and entries it touches |
| Learn | what each idea is, why it exists, the order to meet it | reference entries |
| Guides | the steps of one task, titled as people search for it | Learn for ideas, reference for details |
| Reference | what each public name does | the idea behind it |

Other pages link to a fact's home with at most a short gloss. A change in behaviour is then one edit, and pages can't disagree.

Take guide topics from real questions (issues, support, search terms), not from walking the API.

## Order the Learn section

List the ideas and what each needs first. Put every idea after the ones it leans on. If a page mentions something explained later, reorder, or keep it to a name and a link.

Start each section with something the reader can't do yet, then the idea that solves it, then a short working example. Go broad first and deep later. Edge cases go in a collapsed block or further down.

## Let the build catch what goes stale

Propose the ones the project lacks; adding tools needs the user's agreement.

1. **Examples compile** against the current source. Exempt a block only with an explicit mark.
2. **Coverage both ways**: every public export has an entry, and every entry names something that still exists.
3. **Links and anchors resolve.**
4. **Old addresses keep working**: compare the published address list with the previous one. A moved page needs a redirect. A renamed heading needs its old anchor kept, because servers can't redirect the part after `#`.

Break each check once on purpose to see it fail.

What no build can judge, review by reading: order, whether each section opens on a real problem, and one word per idea throughout.
