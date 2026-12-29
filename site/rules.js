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
// STRICTER makes every slip cost more: the plain fit was too lenient against eight games reviewed on Chess.com.
const STRICTER = 1.25;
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
  return 1 / (1 + Math.exp(-STRICTER * slope(rating) * score.cp));
}

const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };

const enemyPieces = chess => chess.board().flat().filter(p => p && p.color !== chess.turn()).map(p => p.square);

// attackers() ignores pins to the king, so a capture may turn out to be illegal.
function capture(chess, from, to) {
  try {
    return chess.move({ from, to, promotion: 'q' });
  } catch {
    return null;
  }
}

// Material the side to move wins by capturing on `square`, if both sides trade sensibly.
function exchange(chess, square) {
  const attackers = chess.attackers(square, chess.turn()).sort((a, b) => VALUE[chess.get(a).type] - VALUE[chess.get(b).type]);
  for (const from of attackers) {
    const taken = capture(chess, from, square);
    if (!taken) continue;
    const gain = VALUE[taken.captured] - exchange(chess, square);
    chess.undo();
    return Math.max(0, gain);
  }
  return 0;
}

export function isSacrifice(move) {
  const chess = new Chess(move.after), enemy = chess.turn();
  const gained = (move.captured ? VALUE[move.captured] : 0) + (move.promotion ? VALUE[move.promotion] - 1 : 0);
  const attacked = {};
  for (const p of chess.board().flat()) if (p?.color === enemy) attacked[p.square] = chess.attackers(p.square, move.color);
  // Count replies the capture opens up, since a pinned piece may leave its queen hanging, and replies by the moved piece,
  // which may be attacking something of equal value. Other captures were already there and do not pay for this one.
  const opened = square => chess.attackers(square, move.color).some(from => from === move.to || !attacked[square]?.includes(from));
  return enemyPieces(chess).some(to => VALUE[chess.get(to).type] - gained >= 2 && chess.attackers(to, enemy).some(from => {
    const taken = capture(chess, from, to);
    if (!taken) return false;
    const reply = Math.max(exchange(chess, to), ...enemyPieces(chess).filter(square => square !== to && opened(square)).map(square => exchange(chess, square)));
    chess.undo();
    return VALUE[taken.captured] - reply - gained >= 2;
  }));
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
  if (!forward || move.piece === 'k' || isRecapture(move, prev)) return false;
  const kind = threat(move);
  return kind !== null && kind !== threat(new Chess(move.before).move(bestUci));
}

// Had a mate in three or less, and either lost it while still winning or made it much longer.
const slowsMate = (before, after) => Math.abs(before.mate) <= 3 && after.win === undefined
  && (after.mate === undefined ? Math.sign(after.cp) === Math.sign(before.mate)
    : after.mate * before.mate > 0 && Math.abs(after.mate) >= Math.abs(before.mate) + 3);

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
  return { loss, label: label() };

  function label() {
    if (inBook) return 'book';
    if (!before.second) return 'forced';
    const other = mine(before.second);
    // Cut-offs up to "mistake" are Chess.com's published ones, except good/inaccuracy for beginners. The rest are our own, tuned on eight reviewed games.
    // shortcut: those games were all played near 700, retune the `beginner` numbers when stronger games are added
    const beginner = rating < 1200;
    // A king step that leaves a piece hanging is nearly always an escape, not a sacrifice.
    if (loss < 0.05 && now >= 0.45 && other < 0.85 && (move.piece !== 'k' || move.san.startsWith('O')) && (move.sacrifice ??= isSacrifice(move))) return 'brilliant';
    // Punishing a big mistake turns the game around, which Chess.com also counts as great.
    if (loss === 0 && was >= 0.4 && prevLoss >= 0.28) return 'great';
    const onlyMoveGap = beginner ? 0.08 : 0.15;
    if (isBest && !move.san.endsWith('#') && was >= 0.4 && other < 0.7 && was - other >= onlyMoveGap && !isRecapture(move, prev)) return 'great';
    if (!isBest && slowsMate(before.score, after.score)) return 'miss';
    if (loss === 0) return 'best';
    if (loss < 0.02) return 'excellent';
    // Let a clear advantage slip, but the game is still close.
    if (loss >= 0.13 && was >= 0.62 && now >= 0.3) return 'miss';
    if (loss < 0.05 && isTricky(move, prev, before.best)) return 'tricky';
    if (loss < (beginner ? 0.04 : 0.05)) return 'good';
    if (loss < 0.1) return 'inaccuracy';
    return loss < (beginner ? 0.3 : 0.2) ? 'mistake' : 'blunder';
  }
}

/** Game accuracy from the win chance lost on each move. Both numbers are fitted to eight reviewed games. */
export function gameAccuracy(losses) {
  if (!losses.length) return null;
  // One terrible move counts as a loss of 0.3 at most, so it cannot sink a whole game.
  return 100 * Math.exp(-9.3 * losses.reduce((sum, loss) => sum + Math.min(loss, 0.3), 0) / losses.length);
}
