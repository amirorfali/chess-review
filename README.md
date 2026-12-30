# Move Check

Reviews chess games in the browser with Stockfish. Not affiliated with Chess.com. Licensed under GPL-3.0-or-later.

- `npm install && npm run build` copies the libraries into `site/vendor`. `site/` is then a static site that any web server can host.
- `npm test` checks the label rules.
- `npm run compare` runs the engine over your own games in `test/games/` (not in this repo) and lists labels that differ from the expected ones (about 40 seconds a game).

Cloudflare Pages settings: build command `npm run build`, output folder `site`.

Label rules are in `site/rules.js`. The cut-offs from Best to Blunder start from the ones Chess.com publishes. Brilliant, Great, Miss, Tricky, the steepness of the win-chance curve, the Inaccuracy and Blunder cut-offs below 1200 and the accuracy score are our own, tuned on eight reviewed games played near 700. The Brilliant and Great rules were also checked for false alarms on 270 Lichess games from every rating range.

`site/learn.html` teaches 30 openings from `site/lessons.json`. The move lines were checked with Stockfish and start from positions in the Lichess openings list. The explanations are our own. `npm test` checks that every line is legal. A line whose `trap` is `avoid` ends in the learner's own mistake, so it cannot be practised.
