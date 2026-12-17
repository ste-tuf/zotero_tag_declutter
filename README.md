# Tag Declutter

A Zotero 8+ plugin for understanding and cleaning the tags of a personal
Zotero library: sort tags into categories by rule (Imported, Workflow,
Projects…), find similar tags by spelling or meaning, and merge, rename or
delete them, with undo.

## Why

Zotero has plugins for tagging items automatically and for renaming tags in
bulk, but none for managing a library's tags over the long term: keeping
categories apart, catching duplicates as they appear, and cleaning up safely.
Tag Declutter is meant to fill that gap.

## Preview

**Tag browser:** every tag with its category, project, item count and
similar tags.

![Tag browser](docs/images/tag-browser.png)

**Review queue:** go through groups of similar tags and merge them, keep
them separate, or skip.

![Review queue](docs/images/review-queue.png)

**Category rules:** assign tags to a category by prefix or regular
expression.

![Edit category](docs/images/edit-category.png)

**Dark theme:** follows Zotero's light or dark appearance.

![Dark theme](docs/images/dark-theme.png)

## Features

- **Tag categories** set by editable rules (prefix or regular expression),
  with defaults for Imported, Workflow (`_`) and Project (`@`) tags.
- **Similar tags** by spelling and co-occurrence. **Optional:**
  similar tags by meaning, with a local
  [Transformers.js](https://huggingface.co/docs/transformers.js) model. No
  data leaves your computer.
- **Review queue** to merge, keep separate or skip each group of similar
  tags, keeping one preferred label.
- **Rename, merge, delete** and set a parent tag, each previewed with the
  items it touches before it runs.
- **History tracking:** every change can be undone.
- **Filters** for unused tags and automatically imported tags.
- **Import and export** of categories and settings as JSON.

## Install

Download `tag-declutter-vX.Y.Z.xpi` from the
[latest release](https://github.com/ste-tuf/zotero_tag_declutter/releases/latest),
then in Zotero open **Tools > Plugins**, click the gear icon and choose
**Install Plugin From File…**.

## Development

```sh
npm install
npm start            # run in Zotero with hot reload
npm run build        # build the .xpi into .scaffold/build
npm test             # unit tests
npm run screenshots  # refresh docs/images/*.png (needs Chrome or Chromium)
```

`npm run screenshots` takes the README images from the browser preview, on a
sample library.

To publish a release, set the version with
`npm version 0.1.1 --no-git-tag-version` (it updates both `package.json` and
`package-lock.json`), commit both files, then push a matching tag (`git tag v0.1.1 && git push origin main v0.1.1`). GitHub
Actions builds the XPI and attaches it, with its `update.json`, to a new
release. Installed copies (v0.1.1 and later) find the new version there and
update themselves.

## Support

If this plugin is useful to you, you can
[buy me a coffee on Ko-fi](https://ko-fi.com/stetuf).

## Made with AI

> [!WARNING]
> This plugin was written largely with AI coding assistants, with no
> guarantee of quality. Treat it as experimental and back up your Zotero
> library before you use it.

## License

AGPL-3.0-or-later
