# Zotero Tag Declutter

A local tool, running inside Zotero, for understanding and cleaning the tags of a personal Zotero library, where imported subject headings, personal topic tags, project tags and screening markers are currently mixed together.

## Language

### Tag organization

**Tag Category**:
A user-defined group of tags that share a role in the library. The user creates, names and edits categories; none are fixed, and Zotero's manual/automatic flag plays no part.
_Avoid_: Tag type (that is Zotero's manual/automatic flag)

**Category Rule**:
A prefix or pattern that assigns matching tags to a Tag Category automatically. A manual assignment of a single tag always wins over a rule.
_Avoid_: Filter, auto-category

**Category Prefix**:
A leading mark in a tag's name (e.g. `#`, `@`, `_`) that tells the reader its Tag Category at a glance, in Zotero and in exports.
_Avoid_: Sigil, namespace

**Protected Category**:
A Tag Category whose tags can be renamed but never merged or deleted, and are never offered as Similar Tags.
_Avoid_: Locked, read-only

**Project**:
A user-defined research project or review that a tag can belong to (at most one), optionally linked to a Zotero collection. A tag with no Project applies to the whole Library.
_Avoid_: Scope, sub-library, collection (a collection is only what a Project may link to)

**Parent Tag**:
The broader Topic Tag directly above a Topic Tag. For prefixed tags, a `/` in the name (`#HIV/PrEP`) also expresses it.
_Avoid_: Broader term, folder

### Default categories

**Topic Tag**:
A tag about what an item is about. It is the default: every tag is a Topic Tag unless a Category Rule or the user puts it in another Tag Category.
_Avoid_: Uncategorised, subject tag, keyword

**Imported Tag**:
A tag that arrived with a record's metadata from a bibliographic database (e.g. MeSH, Emtree, author keywords), not chosen by the user. The default Imported category is recognised by rules, not only by Zotero's automatic flag.
_Avoid_: Automatic tag, auto tag, keyword

**Workflow Tag**:
A tag that records a screening or appraisal decision on an item (e.g. `exclu_titre`, `⭕`, `Niveau de preuve 4`). Its default category is a Protected Category.
_Avoid_: Status tag, screening label

### Cleaning

**Similar Tags**:
Tags the tool suggests may mean the same thing, based on spelling, meaning (embeddings) and co-occurrence on the same items. Only a suggestion; the user decides.
_Avoid_: Duplicates (they are not proven duplicates)

**Merge**:
Replacing one or more tags by a single Preferred Label on every item that carries them.
_Avoid_: Combine, dedupe

**Preferred Label**:
The single name a set of merged tags is kept under, written in Title Case by default.
_Avoid_: Canonical tag, main tag

**Synonym**:
A former name recorded against a Preferred Label after a Merge, so that if it reappears the tool suggests merging it again.
_Avoid_: Alias, alt label

**History**:
The record of every change the tool made to tags, from which a change can be undone.
_Avoid_: Log, journal

### Scope

**Library**:
The user's personal Zotero library. Group libraries and feeds are out of scope.
