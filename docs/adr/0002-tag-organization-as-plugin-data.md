# Categories, projects and hierarchy are plugin data; name patterns are editable rules

Zotero tags are flat strings. We store Tag Categories, Projects, Parent Tags and Synonyms as the plugin's own data, following Calibre's User Categories, Lightroom's keyword lists and SKOS, rather than encoding everything in tag names. Name patterns are only rules that fill in that data, and the user can edit every one of them: a leading `_` puts a tag in Workflow, a Project Prefix `@SR-PrEP/` puts it in a Project, any other pattern (`Methods/`) can define a new category, and a tag no rule matches is a Topic Tag, with no prefix.

A `/` is read as hierarchy in every tag name by default, whatever its category. This includes the roughly 2,000 imported MeSH headings that use `/` for qualifiers, so `HIV Infections/drug therapy` is shown under `HIV Infections`. We accept that, because the user's own tags must be free to use `/` without a prefix (`Methods/RCT`), and a qualifier under its heading is still a meaningful hierarchy. The user can change the separator or switch the rule off.

## Considered Options

- **Encode everything in tag names** (`#topic`, `@project/`, `_workflow`), read back by fixed conventions: rejected. It forces a naming scheme on the user and on 11k existing tags.
- **`/` is hierarchy only in prefixed tags**, to keep MeSH qualifiers flat: rejected, because Topic Tags have no prefix and would get no hierarchy from their names.

## Consequences

- The plugin data lives only in this computer's Zotero data folder, not in the synced library. Moving it to another computer means exporting and importing a JSON file.
- Outside the plugin, only what is in the tag names (prefixes and `/` paths) is visible: in Zotero's tag selector, on other devices and in Better BibTeX exports.
- A Parent Tag may exist only as a path segment and not as a tag of its own (`Methods` when only `Methods/RCT` is used).
