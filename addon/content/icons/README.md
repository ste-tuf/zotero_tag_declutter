# Icon

The plugin icon is the "bookmark tabs" emoji (U+1F4D1) from
[OpenMoji](https://openmoji.org/library/emoji-1F4D1/), the open-source emoji
and icon project. License: [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

`icon.svg` is the original OpenMoji SVG. The PNGs were rendered from it with
Inkscape:

```sh
for s in 16 32 48 96; do
  inkscape icon.svg --export-type=png --export-filename=icon-$s.png -w $s -h $s
done
```
