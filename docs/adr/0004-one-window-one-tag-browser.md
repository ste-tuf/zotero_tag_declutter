# The plugin is one separate window built around a single tag browser

The plugin opens in its own window, not as a tab or pane in Zotero's main window, because a library of ~11k tags needs the width of three panes: categories and Projects on the left, the tag table in the middle, the selected tags on the right. Everything else happens in that one window, in place of the tag browser. Right-clicking a category or Project and choosing *Edit category…* turns the table area into its settings while the left pane stays (*Back to tags* returns). *Review queue* in the toolbar replaces the whole browser with one group of Similar Tags at a time (*← Tag browser* returns). Every screen has the same bottom bar: the last change, *Undo*, *Full history*.

## Considered Options

- **Inner tabs (Browse, Similar Tags, Rules, History)**: rejected. It cuts the settings off from the category they belong to. Settings are reached only by right-clicking the category or Project.
- **A tab or side pane in Zotero's main window**: rejected. It is too narrow for the table and the inspector side by side.
- **Showing the selected category's rules in the right pane**: rejected. The right pane is only for the selected tags. Rules belong to *Edit category…*.

## Consequences

- No screen in the window shows rules, History or settings on its own. A new feature goes in the browser, in *Edit category…*, or in the review queue.
- A category's setting *Show top level in sidebar* lists each distinct first level of its tag names under it in the left pane. It is on by default only for Projects, which is how Projects appear nested under the Projects category.
