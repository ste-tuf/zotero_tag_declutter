# A Parent Tag is the `/` path in the tag's name, at most three levels

A tag's parent is read only from its name: `HIV/PrEP/adherence` is under `HIV/PrEP`, which is under `HIV`. To give a tag a parent is to rename it: setting `HIV/PrEP` as the parent of `adherence` renames it `HIV/PrEP/adherence`, and the UI shows the parent path. A name has at most three levels. This replaces the Parent Tag as plugin data in ADR 0002. A hierarchy kept outside the name would be invisible in Zotero's tag selector, on other devices and in exports, and it could disagree with the name.

## Considered Options

- **Parent Tag stored as plugin data, overriding the name** (ADR 0002 as first written): rejected for the reasons above.

## Consequences

- Setting or changing a parent is a rename. It goes through Zotero's API, syncs, and is recorded in History and can be undone, unlike a change to plugin data.
