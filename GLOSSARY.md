# Zotero Tag Declutter

A local tool, running inside Zotero, for understanding and cleaning the tags of a personal Zotero library, where imported subject headings, personal topic tags, project tags and screening markers are currently mixed together.

## Language

### Tag organization

**Tag Category**:
A group of tags that share a role in the library, such as Workflow, Project or a user's own Methods category. The user creates, names and edits categories, and Zotero's manual/automatic flag plays no part. A tag is in every category whose rules match its name, so it can be in several; a tag that no Category Rule or manual assignment places has no Tag Category.
_Avoid_: Tag type (that is Zotero's manual/automatic flag), Topic, Uncategorised

**Category Rule**:
A pattern on a tag's name (e.g. starts with `_`, starts with `Methods/`, or any regular expression) that assigns matching tags to a Tag Category automatically. It is matched against the whole name: with the default Workflow rule `^_`, `@SR-PrEP/_exclu_outcome` is only a Project Tag, while a rule matching `_` anywhere would make it a Workflow Tag too. The user can edit every rule, including the default ones. A manual assignment of a single tag always wins over a rule.
_Avoid_: Filter, auto-category

**Category Prefix**:
The start of a tag's name that a Category Rule matches (e.g. `_` for Workflow, `@` for Project, `Methods/` for a user's Methods category), so the reader sees the Tag Category at a glance, in Zotero and in exports.
_Avoid_: Sigil, namespace

**Protected Category**:
A Tag Category whose tags can be renamed but never merged or deleted, and are never offered as Similar Tags.
_Avoid_: Locked, read-only

**Project**:
A research project or review, written as the top level of a tag hierarchy whose name starts with `@` (`@SR-PrEP`), optionally linked to a Zotero collection. A tag belongs to at most one Project: a tag of one Project is not reused in another (`@SR-PrEP/_exclu_outcome` and `@PhD2/_exclu_outcome` are two tags), and a tag with no Project applies to the whole Library and can be used in any project.
_Avoid_: Scope, sub-library, collection (a collection is only what a Project may link to)

**Parent Tag**:
The broader tag directly above a tag in the hierarchy, written only as the path before the last `/` in its name: `Methods/RCT` is under `Methods`, `@SR-PrEP/Outcomes` is under `@SR-PrEP`, `HIV Infections/drug therapy` is under `HIV Infections`. A name has at most three levels. Giving a tag a parent renames it: with parent `HIV/PrEP`, `adherence` becomes `HIV/PrEP/adherence`.
_Avoid_: Broader term, folder

### Default categories

**Project Tag**:
A tag whose name starts with `@`, which places it in the Project category and, through its top level, in one Project (`@SR-PrEP/adherence-outcome` is in SR-PrEP). It is the one category whose Project is also shown in its own column.
_Avoid_: Scoped tag

**Imported Tag**:
A tag that arrived with a record's metadata from a bibliographic database (e.g. MeSH, Emtree, author keywords), not chosen by the user. The default Imported category is recognised by rules, not only by Zotero's automatic flag.
_Avoid_: Automatic tag, auto tag, keyword

**Workflow Tag**:
A tag that records a screening or appraisal decision on an item (e.g. `_exclu_titre`, `_⭕`, `_Niveau de preuve 4`). Its Category Prefix is `_`, and its category is a Protected Category.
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
