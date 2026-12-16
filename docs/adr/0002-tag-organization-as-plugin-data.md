# Categories, projects and hierarchy are plugin data; name prefixes are optional rules

Zotero tags are flat strings. We store Tag Categories, Projects, Parent Tags and Synonyms as the plugin's own data, following Calibre's User Categories, Lightroom's keyword lists and SKOS, rather than encoding everything in tag names. A Category Prefix (`#`, `@Project/`, `_`) is only a convenient rule that assigns a tag to a category and keeps it readable in Zotero and in exports. A `/` is read as hierarchy only in prefixed tags, because about 2,000 imported MeSH headings already use `/` for qualifiers (`HIV Infections/drug therapy`).

## Consequences

- The plugin data lives only in this computer's Zotero data folder, not in the synced library. Moving it to another computer means exporting and importing a JSON file.
- Outside the plugin, only what is in the tag names (prefixes and `/` paths) is visible: in Zotero's tag selector, on other devices and in Better BibTeX exports.
