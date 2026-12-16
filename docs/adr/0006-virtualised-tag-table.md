# The tag table is virtualised; search, filters and counts run on the data

With ~11k tags, the tag table renders only the visible rows plus about a screen of buffer above and below (~50 rows), and reuses row elements while scrolling. In Zotero it reuses the `virtualized-table` component of the main items list. Search, filters, sorting and counts never read the rendered rows. They run on the backend's in-memory index or a read-only SQL query, so the counts in the sidebar and status bar stay correct for rows that are not drawn.

## Consequences

- Every UI feature that needs "all matching tags" (select all, counts, *Unused* → select all → Delete) must ask the backend and never collect them from the DOM.
