# The Corgi Times, set in type

Five real issues of The Corgi Times rebuilt as live text, in a newspaper you can open, turn and zoom.
An unofficial concept, not affiliated with Corgi.

    node tools/build.mjs     # builds dist/
    node tools/serve.mjs     # serves it locally and prints the address

Needs Node 22 or newer. Nothing to install.

## What it does
- Opens a folded paper in one movement, then turns whole sheets by dragging, clicking or arrow keys
- Zooms into any story with type and photos staying sharp
- Sets the whole issue as plain text with one button
- Reads as a single column on phones
- Keeps every word as real text, so people, search engines and AI tools can read it
- Includes the puzzles, and they work

## Where things are
- `content/`  one file per issue, transcribed from the printed pages
- `skills/issue-to-code/`  how to add the next issue with Claude
- `src/`  the styles and scripts
- `tools/`  build, check and preview
- `SPEC.md`  the content format and design rules
- `site.config.json`  site address, fonts, paper colors, and whether search engines may list it

Photos, artwork and page scans load from corgitimes.com and belong to The Corgi Times.
