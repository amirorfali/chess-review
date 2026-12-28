import { Chess } from 'chess.js';

export const LABELS = {
  brilliant: ['Brilliant', '!!', '#8b5cf6'],
  great: ['Great', '!', '#2563eb'],
  best: ['Best', '◆', '#0f766e'],
  excellent: ['Excellent', '●', '#0d9488'],
  good: ['Good', '○', '#64748b'],
  book: ['Book', '≡', '#92704f'],
  forced: ['Forced', '→', '#64748b'],
  tricky: ['Tricky', '~', '#c026d3'],
  inaccuracy: ['Inaccuracy', '?!', '#b7791f'],
  mistake: ['Mistake', '?', '#d9581c'],
  miss: ['Miss', '∅', '#be185d'],
  blunder: ['Blunder', '??', '#b91c1c'],
};

// [Chess.com rating, slope of the win-chance curve]. Interpolated between rows, flat outside them.
// Fitted to 26,099 analysed Lichess rapid and classical games (Nov 2026), one logistic curve per 200-point band.
// Lichess ratings converted with https://chessgoals.com/rating-comparison/
const SLOPES = [[510, 0.00196], [815, 0.00233], [1140, 0.0024], [1490, 0.00281], [1870, 0.00285], [2280, 0.00331]];

export function slope(rating) {
  const hi = SLOPES.findIndex(([r]) => r >= rating);
  if (hi === 0) return SLOPES[0][1];
  if (hi < 0) return SLOPES.at(-1)[1];
  const [r0, k0] = SLOPES[hi - 1], [r1, k1] = SLOPES[hi];
  return k0 + (k1 - k0) * (rating - r0) / (r1 - r0);
}

// Scores are from White's side: {cp}, {mate} (moves to mate, negative if Black mates) or {win} for a finished game.
export function whiteWin(score, rating) {
  if (score.win !== undefined) return score.win;
  if (score.mate !== undefined) return score.mate > 0 ? 1 : 0;
  return 1 / (1 + Math.exp(-slope(rating) * score.cp));
}

const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };

// Material the side to move wins by capturing on `square`, if both sides trade sensibly.
function exchange(chess, square) {
  const captures = chess.moves({ verbose: true }).filter(m => m.to === square && m.captured);
  if (!captures.length) return 0;
  const m = captures.reduce((a, b) => (VALUE[b.piece] < VALUE[a.piece] ? b : a));
  chess.move(m);
  const gain = VALUE[m.captured] - exchange(chess, square);
  chess.undo();
  return Math.max(0, gain);
}

export function isSacrifice(move) {
  const chess = new Chess(move.after);
  const targets = new Set(chess.moves({ verbose: true }).filter(m => m.captured).map(m => m.to));
  const lost = Math.max(0, ...[...targets].map(sq => exchange(chess, sq)));
  const gained = (move.captured ? VALUE[move.captured] : 0) + (move.promotion ? VALUE[move.promotion] - 1 : 0);
  return lost - gained >= 2;
}

function threatensMate(move) {
  const chess = new Chess(move.after);
  if (chess.isCheck()) return false;
  const fen = move.after.split(' ');
  fen[1] = move.color;
  fen[3] = '-';
  return new Chess(fen.join(' ')).moves().some(san => san.endsWith('#'));
}

// A checking fork is too easy to spot to count as tricky.
function forks(move) {
  const chess = new Chess(move.after);
  if (chess.isCheck()) return false;
  const mine = VALUE[move.promotion ?? move.piece];
  const enemy = move.color === 'w' ? 'b' : 'w';
  return chess.board().flat().filter(p => p && p.color === enemy && p.type !== 'p'
    && chess.attackers(p.square, move.color).includes(move.to)
    && (VALUE[p.type] > mine || !chess.attackers(p.square, enemy).length)).length >= 2;
}

const threat = move => (move.sacrifice ??= isSacrifice(move)) ? 'sacrifice'
  : threatensMate(move) ? 'mate' : forks(move) ? 'fork' : null;

function isTricky(move, prev, bestUci) {
  const forward = move.color === 'w' ? move.to[1] >= move.from[1] : move.to[1] <= move.from[1];
  if (!forward || isRecapture(move, prev)) return false;
  const kind = threat(move);
  return kind !== null && kind !== threat(new Chess(move.before).move(bestUci));
}

const isRecapture = (move, prev) => Boolean(move.captured && prev?.captured && move.to === prev.to);

/** `openings` maps each known position to its name, or '' when it is only on the way to a named one. */
export function bookLength(moves, openings) {
  let n = 0, name = '';
  for (; n < moves.length; n++) {
    const found = openings[moves[n].after.split(' ').slice(0, 3).join(' ')];
    if (found === undefined) break;
    name = found || name;
  }
  return { n, name };
}

/** Label one move. `before`/`after` are {score, second, best} evaluations; `prevLoss` is what the opponent just gave away. */
export function review(move, prev, before, after, rating, inBook, prevLoss) {
  const mine = score => (move.color === 'w' ? whiteWin(score, rating) : 1 - whiteWin(score, rating));
  const was = mine(before.score), now = mine(after.score);
  const isBest = move.lan === before.best;
  const loss = isBest ? 0 : Math.max(0, was - now);
  // Accuracy curve published by Lichess: https://lichess.org/page/accuracy
  const accuracy = Math.min(100, Math.max(0, 103.1668 * Math.exp(-4.354 * loss) - 3.1669));
  return { loss, accuracy, label: label() };

  function label() {
    if (inBook) return 'book';
    if (!before.second) return 'forced';
    const other = mine(before.second);
    // Cut-offs up to "blunder" are Chess.com's published ones. The rest below are our own guesses.
    if (loss < 0.02 && now >= 0.5 && other < 0.9 && (move.sacrifice ??= isSacrifice(move))) return 'brilliant';
    const onlyMoveGap = rating < 1200 ? 0.1 : 0.15;
    if (isBest && was >= 0.4 && other < 0.7 && was - other >= onlyMoveGap && !isRecapture(move, prev)) return 'great';
    if (loss === 0) return 'best';
    if (loss < 0.02) return 'excellent';
    // Gave back what the opponent's error had just offered, without ending up worse than before it.
    if (loss >= 0.1 && prevLoss >= 0.1 && now >= was - prevLoss - 0.05) return 'miss';
    if (loss < 0.1 && isTricky(move, prev, before.best)) return 'tricky';
    if (loss < 0.05) return 'good';
    if (loss < 0.1) return 'inaccuracy';
    return loss < 0.2 ? 'mistake' : 'blunder';
  }
}

/** Game accuracy: mean of the plain and harmonic means, so that one terrible move still counts. */
export function gameAccuracy(values) {
  if (!values.length) return null;
  const mean = values.reduce((a, b) => a + b) / values.length;
  const harmonic = values.length / values.reduce((a, b) => a + 1 / Math.max(b, 1), 0);
  return (mean + harmonic) / 2;
}
