import { Chess } from 'chess.js';
import { Chessground } from './vendor/chessground.min.js';
import { cancelLines, evaluate, findLines } from './engine.js';
import { LABELS, bookLength, gameAccuracy, review, whiteWin } from './rules.js';

const QUICK_DEPTH = 12, DEEP_DEPTH = 16;
const $ = id => document.getElementById(id);
const openings = fetch('openings.json').then(r => r.json());
let game = null; // the open review
let ply = 0;
let line = null; // an engine line being explored: { moves, evals, at }, where `at` counts the moves played from `ply`
let flipped = false;
let board;

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const tag = label => {
  const [name, symbol, color] = LABELS[label];
  const node = el('span', { className: 'tag', textContent: symbol, title: name });
  node.setAttribute('aria-label', name);
  node.style.background = color;
  return node;
};
const showError = message => { $('error').textContent = message; $('error').hidden = !message; };

// ---- Finding games ----

let months = [];

async function getJson(url) {
  let response;
  try {
    response = await fetch(url);
  } catch {
    throw new Error('Could not reach Chess.com. You can paste the PGN instead.');
  }
  if (response.status === 404) throw new Error('No Chess.com player has that username.');
  if (response.status === 429) throw new Error('Chess.com is busy. Wait a minute and try again.');
  if (!response.ok) throw new Error(`Chess.com returned an error (${response.status}). You can paste the PGN instead.`);
  return response.json();
}

async function loadMonth() {
  $('older').disabled = true;
  try {
    const { games } = await getJson(months.at(-1));
    months.pop();
    for (const g of games.reverse()) {
      if (g.rules !== 'chess' || !g.pgn) continue;
      const date = new Date(g.end_time * 1000).toLocaleDateString();
      const button = el('button', { type: 'button' }, `${g.white.username} (${g.white.rating}) vs ${g.black.username} (${g.black.rating})`,
        el('small', { textContent: `${date} · ${g.time_class} · ${result(g)}` }));
      button.addEventListener('click', () => open(g.pgn));
      $('games').append(el('li', {}, button));
    }
  } finally {
    $('older').disabled = false;
    $('older').hidden = !months.length;
  }
}

const result = g => (g.white.result === 'win' ? 'White won' : g.black.result === 'win' ? 'Black won' : 'Draw');

$('search').addEventListener('submit', async event => {
  event.preventDefault();
  showError('');
  $('games').replaceChildren();
  $('older').hidden = true;
  const username = $('username').value.trim();
  try {
    months = (await getJson(`https://api.chess.com/pub/player/${encodeURIComponent(username.toLowerCase())}/games/archives`)).archives;
    localStorage.setItem('username', username);
    if (!months.length) throw new Error('That player has no finished games yet.');
    await loadMonth();
  } catch (error) {
    showError(error.message);
  }
});
$('older').addEventListener('click', () => loadMonth().catch(error => showError(error.message)));
$('paste').addEventListener('submit', event => {
  event.preventDefault();
  open($('pgn').value);
});

// ---- Saved reviews ----

const KEY = 'review:';

function save(g) {
  const { pgn, title, ratings, quick, deep, saved } = g;
  try {
    localStorage.setItem(KEY + g.id, JSON.stringify({ pgn, title, ratings, quick, deep, saved, at: g.at }));
  } catch {
    showError('This device is out of storage for reviews. Delete some saved ones to keep this one.');
  }
}

function listSaved() {
  const items = Object.keys(localStorage).filter(k => k.startsWith(KEY))
    .map(key => ({ key, ...JSON.parse(localStorage.getItem(key)) })).sort((a, b) => b.at - a.at);
  const kept = items.filter(item => item.saved), recent = items.filter(item => !item.saved);
  $('saved-count').textContent = kept.length;
  $('recent-count').textContent = recent.length;
  $('saved-empty').hidden = kept.length > 0;
  $('recent-section').hidden = !recent.length;
  const entry = item => {
    const button = el('button', { type: 'button', textContent: item.title });
    button.addEventListener('click', () => open(item.pgn));
    // Removing a saved game only moves it back to the recent reviews.
    const verb = item.saved ? 'Remove' : 'Delete';
    const remove = el('button', { type: 'button', textContent: verb });
    remove.setAttribute('aria-label', `${verb} ${item.title}`);
    remove.addEventListener('click', () => {
      const { key, ...review } = item;
      if (item.saved) localStorage.setItem(key, JSON.stringify({ ...review, saved: false }));
      else localStorage.removeItem(key);
      listSaved();
    });
    return el('li', {}, button, remove);
  };
  $('saved').replaceChildren(...kept.map(entry));
  $('recent').replaceChildren(...recent.map(entry));
}

function renderSave() {
  $('save').textContent = game.saved ? '★ Saved' : '☆ Save game';
  $('save').setAttribute('aria-pressed', String(Boolean(game.saved)));
}
$('save').addEventListener('click', () => {
  game.saved = !game.saved;
  save(game);
  renderSave();
});

// ---- Reviewing ----

async function askRatings(w, b) {
  $('white-rating').value = w || '';
  $('black-rating').value = b || '';
  $('ratings').returnValue = '';
  $('ratings').showModal();
  await new Promise(resolve => $('ratings').addEventListener('close', resolve, { once: true }));
  return $('ratings').returnValue === 'ok' ? { w: Number($('white-rating').value), b: Number($('black-rating').value) } : null;
}

async function open(pgn) {
  showError('');
  const chess = new Chess();
  try {
    chess.loadPgn(pgn);
  } catch {
    return showError('That does not look like a single chess game in PGN format.');
  }
  const moves = chess.history({ verbose: true });
  if (!moves.length) return showError('That game has no moves.');
  const headers = chess.getHeaders();
  const id = moves[0].before + moves.map(m => m.lan).join('') + headers.White + headers.Black + headers.Date;
  const stored = JSON.parse(localStorage.getItem(KEY + id) ?? 'null');
  let ratings = stored?.ratings ?? { w: Number(headers.WhiteElo) || 0, b: Number(headers.BlackElo) || 0 };
  if (!ratings.w || !ratings.b) ratings = await askRatings(ratings.w, ratings.b);
  if (!ratings) return;

  const names = { w: known(headers.White) ?? 'White', b: known(headers.Black) ?? 'Black' };
  const date = known(headers.Date)?.includes('?') ? '' : known(headers.Date);
  const g = game = {
    id, pgn, moves, ratings, names,
    title: `${names.w} vs ${names.b}${date ? ` · ${date}` : ''}`,
    at: Date.now(), quick: stored?.quick ?? [], deep: stored?.deep ?? [], saved: stored?.saved ?? false,
    book: { n: 0, name: '' },
  };
  if (moves[0].before === new Chess().fen()) g.book = bookLength(moves, await openings);
  if (game !== g) return;
  flipped = names.b.toLowerCase() === localStorage.getItem('username')?.toLowerCase();
  ply = 0;
  line = null;
  startScroll = scrollY;
  $('start').hidden = true;
  $('review').hidden = false;
  scrollTo(0, 0);
  // A history entry makes the phone's own back button return to the search too.
  if (!history.state?.review) history.pushState({ review: true }, '');
  renderSave();
  board ??= Chessground($('board'), { viewOnly: true, coordinates: true, drawable: { enabled: false } });
  board.redrawAll();
  render();
  try {
    await analyse(g);
  } catch (error) {
    if (game === g) showError(error.message);
  }
}

let startScroll = 0;
history.scrollRestoration = 'manual'; // the browser restores before the search screen is back

const known = value => (value && value !== '?' ? value : undefined);

async function analyse(g) {
  for (const [list, depth] of [[g.quick, QUICK_DEPTH], [g.deep, DEEP_DEPTH]]) {
    for (let i = list.length; i <= g.moves.length; i++) {
      if (game !== g) return;
      list.push(await assess(g.moves[0].before, g.moves.slice(0, i), depth));
      if (game === g) render();
      if (list === g.deep || i === g.moves.length) save(g);
    }
  }
}

/** Evaluate the position after `moves`, including finished games. */
async function assess(start, moves, depth, first) {
  const chess = new Chess(moves.at(-1)?.after ?? start), whiteToMove = chess.turn() === 'w';
  if (!chess.moves().length) return { score: { win: chess.isCheckmate() ? (whiteToMove ? 0 : 1) : 0.5 } };
  return evaluate(start, moves.map(m => m.lan), depth, whiteToMove, first);
}

function labelMoves(g) {
  const old = g.reviews ?? [];
  g.reviews = [];
  let prevLoss = 0;
  for (const [i, move] of g.moves.entries()) {
    // Compare two scores from the same pass, since depths are not comparable.
    const evals = g.deep[i + 1] ? g.deep : g.quick;
    if (!evals[i + 1]) break;
    // This runs after every evaluation, so keep the labels whose scores did not change.
    const input = [evals[i], evals[i + 1], prevLoss];
    const r = old[i]?.input.every((value, n) => value === input[n]) ? old[i]
      : { input, ...review(move, g.moves[i - 1], evals[i], evals[i + 1], g.ratings[move.color], i < g.book.n, prevLoss) };
    prevLoss = r.loss;
    g.reviews.push(r);
  }
}

// ---- Drawing ----

function render() {
  labelMoves(game);
  renderReport();
  renderPosition();
}

function renderReport() {
  const { moves, quick, deep, reviews, names, ratings } = game;
  const total = moves.length + 1;
  const quickDone = quick.length === total, done = deep.length === total;
  $('status').textContent = done ? 'Review complete.' : quickDone ? 'Checking more deeply. Some labels may change.' : 'Quick first pass…';
  $('progress').hidden = done;
  $('progress').max = total;
  $('progress').value = quickDone ? deep.length : quick.length;

  const by = color => reviews.filter((_, i) => moves[i].color === color);
  const accuracy = color => gameAccuracy(by(color).map(r => r.loss))?.toFixed(1) ?? '–';
  const row = (head, ...cells) => {
    const th = el('th', {}, ...[head].flat());
    th.scope = 'row';
    return el('tr', {}, th, ...cells.map(c => el('td', {}, String(c))));
  };
  $('summary').replaceChildren(
    row('', names.w, names.b), row('Rating', ratings.w, ratings.b), row('Accuracy', accuracy('w'), accuracy('b')),
    ...Object.keys(LABELS).map(key => [key, ...['w', 'b'].map(c => by(c).filter(r => r.label === key).length)])
      .filter(([, w, b]) => w || b).map(([key, w, b]) => row([tag(key), ` ${LABELS[key][0]}`], w, b)));

  const evals = Array.from({ length: total }, (_, i) => deep[i] ?? quick[i]).filter(Boolean);
  const x = i => (i / moves.length) * 100, y = i => 30 - 30 * chance(evals[i]);
  const points = evals.map((_, i) => `${x(i)},${y(i)}`).join(' ');
  $('graph').innerHTML = evals.length ? `<polygon fill="#f4f1e8" points="0,30 ${points} ${x(evals.length - 1)},30"/>
    <line x1="0" x2="100" y1="15" y2="15" stroke="#8894a5" stroke-width=".3"/>
    <line id="cursor" y1="0" y2="30" stroke="#f0b35a" stroke-width=".6"/>` : '';

  const rows = [];
  moves.forEach((move, i) => {
    const number = move.before.split(' ')[5];
    if (move.color === 'w' || !i) rows.push(el('li', {}, el('span', { textContent: number }), ...(move.color === 'b' ? [el('span', { textContent: '…' })] : [])));
    const button = el('button', { type: 'button' }, move.san, ...(reviews[i] ? [tag(reviews[i].label)] : []));
    button.addEventListener('click', () => go(i + 1));
    button.dataset.ply = i + 1;
    rows.at(-1).append(button);
  });
  if (moves.at(-1).color === 'w') rows.at(-1).append(el('span'));
  $('moves').replaceChildren(...rows);
}

const chance = e => whiteWin(e.score, (game.ratings.w + game.ratings.b) / 2);

function scoreText({ cp, mate }) {
  if (mate !== undefined) return `M${Math.abs(mate)}`;
  return cp === undefined ? '' : (Math.abs(cp) / 100).toFixed(1);
}

function renderPosition() {
  const { moves, reviews, quick, deep, names, ratings, book } = game;
  const played = playedMoves(), move = played.at(-1);
  const evals = line ? line.evals : deep[ply] ? deep : quick;
  const at = line ? line.at : ply;
  const r = line ? lineReview(at) : reviews[ply - 1];
  const here = evals[at] ?? linesFound.get(move?.after ?? moves[0].before)?.[0];
  const shapes = [];
  let comment = move ? move.san : 'Starting position.';
  if (r) {
    const [name, symbol, color] = LABELS[r.label];
    comment = `${move.san}: ${name}.`;
    shapes.push({ orig: move.to, label: { text: symbol, fill: color } });
    const best = evals[at - 1].best;
    if (r.label === 'book') comment += ` ${book.name}`;
    else if (r.label !== 'best' && move.lan !== best) {
      shapes.push({ orig: best.slice(0, 2), dest: best.slice(2, 4), brush: 'green' });
      comment += ` The engine preferred ${new Chess(move.before).move(best).san}.`;
    }
  }
  $('comment').textContent = comment;
  board.set({ fen: move?.after ?? moves[0].before, orientation: flipped ? 'black' : 'white', lastMove: move && [move.from, move.to] });
  board.setAutoShapes(shapes);

  for (const [id, color] of [['top', flipped ? 'w' : 'b'], ['bottom', flipped ? 'b' : 'w']]) {
    $(id).replaceChildren(el('b', { textContent: names[color] }), ` (${ratings[color]})`);
  }
  $('bar').classList.toggle('flipped', flipped);
  if (here) {
    $('bar').firstElementChild.style.height = `${chance(here) * 100}%`;
    $('bar').lastElementChild.textContent = scoreText(here.score);
    $('bar').setAttribute('aria-label', `White's winning chance ${Math.round(chance(here) * 100)}%`);
  }
  const cursor = $('cursor');
  if (cursor) for (const a of ['x1', 'x2']) cursor.setAttribute(a, (ply / moves.length) * 100);

  document.querySelector('#moves [aria-current]')?.removeAttribute('aria-current');
  document.querySelector(`#moves [data-ply="${ply}"]`)?.setAttribute('aria-current', 'true');
  renderLine();
  showLines();
}

// ---- Engine lines ----

const SHOWN_MOVES = 12; // the tail of an engine line is mostly noise
const linesFound = new Map(); // position -> best lines, kept while the page is open
let lineCount = 3;
let linesWanted = '';

const playedMoves = () => [...game.moves.slice(0, ply), ...(line ? line.moves.slice(0, line.at) : [])];
const moveNumber = (move, first) => {
  const number = move.before.split(' ')[5];
  return move.color === 'w' ? `${number}. ` : first ? `${number}… ` : '';
};

function lineReview(at) {
  const move = line.moves[at - 1], before = line.evals[at - 1], after = line.evals[at];
  if (!before || !after) return undefined;
  const prevLoss = at > 1 ? lineReview(at - 1).loss : game.reviews[ply - 1]?.loss ?? 0;
  return review(move, line.moves[at - 2] ?? game.moves[ply - 1], before, after, game.ratings[move.color], false, prevLoss);
}

function renderLine() {
  $('line').hidden = !line;
  if (!line) return;
  const reviews = line.moves.map((_, i) => lineReview(i + 1));
  const key = JSON.stringify([line.at, line.moves.map(m => m.after), reviews.map(r => r?.label)]);
  if ($('line-moves').dataset.key === key) return;
  $('line-moves').dataset.key = key;
  $('line-moves').replaceChildren(...line.moves.map((move, i) => {
    const r = reviews[i];
    const button = el('button', { type: 'button' }, moveNumber(move, !i) + move.san, ...(r ? [' ', tag(r.label)] : []));
    button.addEventListener('click', () => stepLine(i + 1));
    if (i + 1 === line.at) button.setAttribute('aria-current', 'true');
    return button;
  }));
}

/** Search the position on screen, unless that is already done or under way. */
function showLines() {
  const played = playedMoves(), start = game.moves[0].before, fen = played.at(-1)?.after ?? start;
  const chess = new Chess(fen), count = Math.min(lineCount, chess.moves().length);
  const wanted = `${fen} ${count}`;
  if (wanted === linesWanted) return;
  linesWanted = wanted;
  const found = linesFound.get(fen) ?? [];
  drawLines(fen, found.slice(0, count), count);
  if (found.length >= count) return cancelLines();
  const update = lines => { if (linesWanted === wanted) drawLines(fen, lines, count); };
  findLines(start, played.map(m => m.lan), DEEP_DEPTH, chess.turn() === 'w', count, update)
    .then(lines => { linesFound.set(fen, lines); if (linesWanted === wanted) renderPosition(); }, () => {}); // analyse() reports a broken engine
}

function drawLines(fen, lines, count) {
  $('lines-depth').textContent = !count ? 'Game over' : lines.length ? `Depth ${lines[0].depth}` : 'Thinking…';
  const list = $('line-list');
  while (list.children.length > count) list.lastChild.remove();
  while (list.children.length < count) list.append(el('li'));
  [...list.children].forEach((row, i) => {
    const found = lines[i], key = JSON.stringify([fen, found?.score, found?.moves.slice(0, SHOWN_MOVES)]);
    if (row.dataset.key === key) return; // redrawing would lose a tap in progress
    row.dataset.key = key;
    if (!found) return row.replaceChildren();
    const chess = new Chess(fen), moves = found.moves.slice(0, SHOWN_MOVES).map(uci => chess.move(uci));
    const { cp, mate } = found.score, white = (mate ?? cp) >= 0;
    const buttons = moves.map((move, n) => {
      const button = el('button', { type: 'button', textContent: moveNumber(move, !n) + move.san });
      button.addEventListener('click', () => enterLine(moves, n + 1));
      return button;
    });
    row.replaceChildren(el('span', { className: white ? 'score white' : 'score', textContent: (white ? '+' : '−') + scoreText(found.score) }),
      el('div', { className: 'pv' }, ...buttons));
  });
}

/** Follow an engine line from the position on screen, and review its moves like the game's own. */
function enterLine(moves, at) {
  const evals = line ? line.evals.slice(0, line.at + 1) : game.deep[ply] ? [game.deep[ply]] : [];
  line = { moves: [...(line ? line.moves.slice(0, line.at) : []), ...moves], evals, at: (line?.at ?? 0) + at };
  renderPosition();
  reviewLine(game, line).catch(() => {});
}

async function reviewLine(g, l) {
  const before = g.moves.slice(0, ply);
  for (let i = l.evals.length; i <= l.moves.length; i++) {
    const found = await assess(g.moves[0].before, [...before, ...l.moves.slice(0, i)], DEEP_DEPTH, true);
    if (game !== g || line !== l) return;
    l.evals.push(found);
    renderPosition();
  }
}

function stepLine(n) {
  if (n <= 0) line = null;
  else line.at = Math.min(line.moves.length, n);
  renderPosition();
}

$('leave-line').addEventListener('click', () => stepLine(0));
$('more-lines').addEventListener('click', () => {
  lineCount = lineCount === 3 ? 10 : 3;
  $('more-lines').textContent = lineCount === 3 ? 'Show 10 lines' : 'Show 3 lines';
  $('more-lines').setAttribute('aria-expanded', String(lineCount === 10));
  showLines();
});

function go(n) {
  line = null;
  ply = Math.max(0, Math.min(game.moves.length, n));
  renderPosition();
  // Scroll the list only, never the page: phones would jump away from the board.
  const current = document.querySelector('#moves [aria-current]');
  $('moves').scrollTop = current ? current.offsetTop - $('moves').clientHeight / 2 : 0;
}

const steps = { first: () => go(0), prev: () => (line ? stepLine(line.at - 1) : go(ply - 1)),
  next: () => (line ? stepLine(line.at + 1) : go(ply + 1)), last: () => (line ? stepLine(Infinity) : go(Infinity)) };
for (const button of document.querySelectorAll('[data-go]')) button.addEventListener('click', steps[button.dataset.go]);
$('flip').addEventListener('click', () => { flipped = !flipped; renderPosition(); });
$('graph').addEventListener('click', e => {
  const box = $('graph').getBoundingClientRect();
  go(Math.round(((e.clientX - box.left) / box.width) * game.moves.length));
});
document.addEventListener('keydown', e => {
  if (!game || $('ratings').open) return;
  const step = { ArrowLeft: 'prev', ArrowRight: 'next', Home: 'first', End: 'last' }[e.key];
  if (step) { e.preventDefault(); steps[step](); }
});
for (const id of ['home', 'back']) $(id).addEventListener('click', () => { if (game) history.back(); });
addEventListener('popstate', () => {
  if (!game) return;
  game = null;
  line = null;
  linesWanted = '';
  cancelLines();
  showError('');
  $('review').hidden = true;
  $('start').hidden = false;
  listSaved();
  scrollTo(0, startScroll);
});

$('username').value = localStorage.getItem('username') ?? '';
listSaved();
// Disabled in the HTML, so a click before this file loads cannot reload the page.
for (const button of document.querySelectorAll('form button')) button.disabled = false;
