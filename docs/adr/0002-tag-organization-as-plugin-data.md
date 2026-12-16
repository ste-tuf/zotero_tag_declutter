# Categories and projects are plugin data; name patterns are editable rules

Amended by ADR 0005: a Parent Tag is no longer plugin data; it is only the `/` path in the name.

Zotero tags are flat strings. We store Tag Categories, Projects and Synonyms as the plugin's own data, following Calibre's User Categories, Lightroom's keyword lists and SKOS, rather than encoding everything in tag names. Name patterns are only rules that fill in that data, and the user can edit every one of them: a leading `_` puts a tag in Workflow, a leading `@` puts it in the Project category with its top level naming the Project (`@SR-PrEP/…`), any other pattern (`Methods/`) can define a new category, and a tag no rule matches has no category.

A `/` is read as hierarchy in every tag name by default, whatever its category. A Project is the top level of its tags' hierarchy (`@SR-PrEP/Outcomes` is under `@SR-PrEP`). This also includes the roughly 2,000 imported MeSH headings that use `/` for qualifiers, so `HIV Infections/drug therapy` is shown under `HIV Infections`. We accept that, because the user's own tags must be free to use `/` without a prefix (`Methods/RCT`), and a qualifier under its heading is still a meaningful hierarchy. The user can change the separator or switch the rule off.

## Considered Options

- **Encode everything in tag names** (`#topic`, `@project/`, `_workflow`), read back by fixed conventions: rejected. It forces a naming scheme on the user and on 11k existing tags.
- **`/` is hierarchy only in prefixed tags**, to keep MeSH qualifiers flat: rejected, because most of the user's own tags have no prefix and would get no hierarchy from their names.

## Consequences

- The plugin data lives only in this computer's Zotero data folder, not in the synced library. Moving it to another computer means exporting and importing a JSON file.
- Outside the plugin, only what is in the tag names (prefixes and `/` paths) is visible: in Zotero's tag selector, on other devices and in Better BibTeX exports.
- A Parent Tag may exist only as a path segment and not as a tag of its own (`Methods` when only `Methods/RCT` is used).
