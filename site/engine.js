// The threaded build was three times slower to reach the same depth in testing.
const worker = new Worker('vendor/stockfish-19-lite-single.js');

let onLine = () => {};
let failed;
const broken = new Promise((_, reject) => { failed = reject; });
broken.catch(() => {});
worker.onmessage = e => onLine(String(e.data));
worker.onerror = () => failed(new Error('The chess engine could not start in this browser.'));

function ask(command, until, each = () => {}) {
  return Promise.race([broken, new Promise(resolve => {
    onLine = line => (line.startsWith(until) ? resolve(line) : each(line));
    worker.postMessage(command);
  })]);
}

let queue = ask('uci', 'uciok').then(() => {
  worker.postMessage('setoption name MultiPV value 2');
  return ask('isready', 'readyok');
});

/** Evaluate the position after `moves` (UCI) from `fen`. Scores are from White's side. */
export function evaluate(fen, moves, depth, whiteToMove) {
  const job = queue.then(async () => {
    const lines = {};
    worker.postMessage(`position fen ${fen}${moves.length ? ' moves ' + moves.join(' ') : ''}`);
    await ask(`go depth ${depth}`, 'bestmove', line => {
      const m = line.match(/ multipv (\d) score (cp|mate) (-?\d+) (?!lowerbound|upperbound).* pv (\S+)/);
      if (m) lines[m[1]] = { score: { [m[2]]: Number(m[3]) * (whiteToMove ? 1 : -1) }, best: m[4] };
    });
    return { score: lines[1].score, best: lines[1].best, second: lines[2]?.score };
  });
  queue = job.catch(() => {});
  return job;
}
