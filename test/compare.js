// Runs the real engine and rules over test/games/*.json and lists labels that differ from the expected ones.
// Only marked moves are known, so an unmarked move should not get a label that Chess.com would mark.
import { spawn } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';

const at = path => fileURLToPath(new URL(path, import.meta.url));
let engine;
globalThis.Worker = class {
  constructor() {
    engine = spawn(process.execPath, [at('../node_modules/stockfish/bin/stockfish-19-lite-single.js')]);
    createInterface({ input: engine.stdout }).on('line', data => this.onmessage({ data }));
  }
  postMessage(line) { engine.stdin.write(line + '\n'); }
};
const { evaluate } = await import('../site/engine.js');
const { bookLength, gameAccuracy, review } = await import('../site/rules.js');
const openings = JSON.parse(readFileSync(at('../site/openings.json')));
const MARKED = ['brilliant', 'great', 'miss', 'mistake', 'blunder', 'tricky'];

for (const file of readdirSync(at('games'))) {
  const expected = JSON.parse(readFileSync(at(`games/${file}`)));
  const chess = new Chess();
  chess.loadPgn(expected.pgn);
  const moves = chess.history({ verbose: true }), { WhiteElo, BlackElo } = chess.getHeaders();
  const evals = [];
  for (let i = 0; i <= moves.length; i++) {
    const position = new Chess(moves[i]?.before ?? moves[i - 1].after), white = position.turn() === 'w';
    evals.push(position.isGameOver() ? { score: { win: position.isCheckmate() ? Number(!white) : 0.5 } }
      : await evaluate(moves[0].before, moves.slice(0, i).map(m => m.lan), 16, white));
  }
  const book = bookLength(moves, openings).n;
  let prevLoss = 0, matched = 0;
  const accuracy = { w: [], b: [] };
  moves.forEach((move, i) => {
    const r = review(move, moves[i - 1], evals[i], evals[i + 1], Number(move.color === 'w' ? WhiteElo : BlackElo), i < book, prevLoss);
    prevLoss = r.loss;
    accuracy[move.color].push(r.accuracy);
    const key = `${move.before.split(' ')[5]}${move.color === 'w' ? '.' : '...'}${move.san.replace(/[+#]/, '')}`;
    const want = expected.marked[key];
    if (want ? want === r.label : !MARKED.includes(r.label)) matched++;
    else console.log(`  ${key}: ours ${r.label}, theirs ${want ?? 'unmarked'} (lost ${r.loss.toFixed(2)})`);
  });
  console.log(`${file}: ${matched}/${moves.length} consistent, accuracy ${['w', 'b'].map(c => gameAccuracy(accuracy[c]).toFixed(1))} vs ${expected.accuracy}`);
}
engine.kill();
