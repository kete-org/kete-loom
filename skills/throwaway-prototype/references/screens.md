# Screen prototype

Three versions that disagree about structure, seen in place.

## Where

Put the versions **on the existing page**, with its real header, navigation and amount of content. A blank page makes everything look good. Use a separate prototype route only when there is no page this could live in, and follow the project's routing conventions.

## The versions

- Three by default, five at most.
- Each has a different idea of what matters most: a dense table, one item at a time, a summary with drill-down. Write that idea in one line before building it.
- Different colours or spacing on the same layout is one version, not three. If two come out alike, redo one and rule out the layout they share.
- Use the project's components and tokens. Share data loading, not layout.
- Try them with real-looking extremes: no items, one, hundreds, a very long name, a phone width.

## Switching

- Choose the version from the address (`?variant=b`), so a link opens the right one and a reload keeps it.
- Add a small bar fixed to the bottom: previous, the version's name, next. Left and right arrow keys do the same, except while typing in a field.
- Make the bar look unlike the product, and leave it out of production builds with the project's own development flag.
- Keep existing data fetching and permission checks. Point every write at a stub.

## Choosing

Give the user the links and the one-line idea behind each. Ask what they would take from each version, not only which wins. If they mix two, build the mix once and show it before recording the decision.
