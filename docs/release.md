# Rebuilding a release

The XPI is reproducible: building the same commit with the same Node version
gives the same bytes. You can rebuild a published release from source and
check that it is the file attached to the GitHub release.

## What makes the build reproducible

- **No build info in the files.** No build time, no commit SHA.
- **Pinned Node.** `.nvmrc` holds the exact Node version CI uses. zlib output
  can change between Node releases, so another version can give different
  compressed bytes.
- **Re-packed XPI.** The last step of `npm run build`,
  `scripts/repack-xpi.mjs`, re-packs `.scaffold/build/tag-declutter-vX.Y.Z.xpi`
  with entries sorted by name, every entry dated with `SOURCE_DATE_EPOCH`,
  fixed permissions and fixed compression. When `SOURCE_DATE_EPOCH` is unset,
  it uses the commit date (`git log -1 --format=%ct`), as CI does.
- **update.json hash.** The same script then writes `update_hash`
  (`sha512:…`) in `.scaffold/build/update.json` from the re-packed XPI.
- **Checked in CI.** Every push and pull request builds twice and fails if
  the two XPIs differ.

## Rebuild a release and compare

1. Get the source at the release tag (a git checkout, so the commit date can
   be read):

   ```sh
   git clone https://github.com/ste-tuf/zotero_tag_declutter.git
   cd zotero_tag_declutter
   git checkout vX.Y.Z
   ```

2. Use the Node version in `.nvmrc` (for example `nvm install && nvm use`, or
   `fnm use`). Check with `node --version`.

3. Build:

   ```sh
   npm ci
   npm run build
   ```

4. Compare with the published XPI:

   ```sh
   curl -LO https://github.com/ste-tuf/zotero_tag_declutter/releases/download/vX.Y.Z/tag-declutter-vX.Y.Z.xpi
   sha256sum tag-declutter-vX.Y.Z.xpi .scaffold/build/tag-declutter-vX.Y.Z.xpi
   ```

   The two hashes must match. GitHub also shows each release asset's SHA-256
   digest on the release page.

## Building without git

A source tarball (for example GitHub's "Source code" download) has no `.git`,
so the commit date cannot be read. Set `SOURCE_DATE_EPOCH` by hand to the
commit date of the tag, in Unix seconds. From any clone:

```sh
git log -1 --format=%ct vX.Y.Z
```

Then build with it:

```sh
SOURCE_DATE_EPOCH=<that number> npm run build
```
