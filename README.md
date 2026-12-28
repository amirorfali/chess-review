# Move Check

Reviews chess games in the browser with Stockfish. Not affiliated with Chess.com. Licensed under GPL-3.0-or-later.

- `npm install && npm run build` copies the libraries into `site/vendor`. `site/` is then a static site that any web server can host.
- `npm test` checks the label rules.
- `npm run compare` runs the engine over your own games in `test/games/` (not in this repo) and lists labels that differ from the expected ones (about 40 seconds a game).

Cloudflare Pages settings: build command `npm run build`, output folder `site`.

Label rules are in `site/rules.js`. The cut-offs from Best to Blunder are the ones Chess.com publishes. The rules for Brilliant, Great, Miss and Tricky are our own guesses.
