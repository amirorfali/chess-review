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

const ready = ask('uci', 'uciok').then(() => ask('isready', 'readyok'));

// One engine does everything, to spare phones. Lines for the position on screen interrupt the game analysis.
const jobs = [];
let current = null;
let working = false;

// Next in line, but behind a waiting search for lines.
const putFirst = job => jobs.splice(!job.onUpdate && jobs[0]?.onUpdate ? 1 : 0, 0, job);

async function work() {
  if (working) return;
  working = true;
  await ready;
  while ((current = jobs.shift())) {
    const job = current, lines = [];
    worker.postMessage(`setoption name MultiPV value ${job.count}`);
    worker.postMessage(`position fen ${job.fen}${job.moves.length ? ' moves ' + job.moves.join(' ') : ''}`);
    await ask(`go depth ${job.depth}`, 'bestmove', text => {
      const m = text.match(/ depth (\d+) .* multipv (\d+) score (cp|mate) (-?\d+) (?!lowerbound|upperbound).* pv (.+)/);
      if (!m) return;
      lines[m[2] - 1] = { depth: Number(m[1]), score: { [m[3]]: Number(m[4]) * (job.whiteToMove ? 1 : -1) }, moves: m[5].trim().split(' ') };
      if (!job.stopped && Number(m[2]) === job.count) job.onUpdate?.(lines.slice());
    });
    if (!job.stopped) job.resolve(lines);
    else if (!job.onUpdate) putFirst({ ...job, stopped: false });
  }
  working = false;
}

function add(job, first) {
  return Promise.race([broken, new Promise(resolve => {
    if (first) putFirst({ ...job, resolve });
    else jobs.push({ ...job, resolve });
    work().catch(() => {});
  })]);
}

function stop() {
  if (!current || current.stopped) return;
  current.stopped = true;
  worker.postMessage('stop');
}

/** Evaluate the position after `moves` (UCI) from `fen`. Scores are from White's side. `first` skips ahead of other evaluations. */
export async function evaluate(fen, moves, depth, whiteToMove, first = false) {
  const lines = await add({ fen, moves, depth, whiteToMove, count: 2 }, first);
  return { score: lines[0].score, best: lines[0].moves[0], second: lines[1]?.score };
}

/** Stop looking for lines, if a search is waiting or running. */
export function cancelLines() {
  const waiting = jobs.findIndex(job => job.onUpdate);
  if (waiting >= 0) jobs.splice(waiting, 1);
  if (current?.onUpdate) stop();
}

/** Find the best `count` lines, at most the number of legal moves. `onUpdate` gets them at each depth. Replaces any earlier search for lines. */
export function findLines(fen, moves, depth, whiteToMove, count, onUpdate) {
  cancelLines();
  stop();
  return add({ fen, moves, depth, whiteToMove, count, onUpdate }, true);
}
