import { Chess } from 'chess.js';
import { Chessground } from './vendor/chessground.min.js';

const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const REPLY_DELAY = 500;
let lessons = [];
let lesson, lineIndex, moves; // the open opening, and the verbose moves of its selected line
let ply = 0;
let practice = null; // { misses, tries } while playing from memory
let board, timer;

const learnedKey = (l, i) => `learned:${l.id}:${l.lines[i].moves}`; // an edited line has to be learned again
const learned = (l, i) => localStorage.getItem(learnedKey(l, i)) !== null;

// A line that ends in the learner's own mistake is only for reading: nobody should practise the mistake.
const drills = l => l.lines.filter(line => line.trap !== 'avoid');

// ---- List ----

function showList() {
  for (const side of ['white', 'black']) {
    $(side).replaceChildren(...lessons.filter(l => l.side === side).map(l => {
      const total = drills(l).length, done = l.lines.filter((_, i) => learned(l, i)).length;
      return el('li', {}, el('a', { className: 'button', href: `#${l.id}` }, l.name,
        el('small', { textContent: `${l.moves} · ${l.level} · ${done} of ${total} lines learned` })));
    }));
  }
}

// ---- Lesson ----

function openLine(i) {
  clearTimeout(timer);
  lineIndex = i;
  const chess = new Chess(), line = lesson.lines[i];
  for (const san of line.moves.split(' ')) chess.move(san);
  moves = chess.history({ verbose: true });
  practice = null;
  ply = 0;
  $('line-name').textContent = line.name;
  $('line-idea').textContent = line.idea;
  $('line-moves').replaceChildren(...moves.map((move, n) => {
    const number = move.color === 'w' ? `${n / 2 + 1}. ` : '';
    const button = el('button', { type: 'button', textContent: number + move.san });
    button.addEventListener('click', () => go(n + 1));
    return button;
  }));
  render();
}

function renderTabs() {
  $('lines-tabs').replaceChildren(...lesson.lines.map((line, i) => {
    const button = el('button', { type: 'button', textContent: (learned(lesson, i) ? '✓ ' : '') + line.name });
    button.setAttribute('aria-pressed', String(i === lineIndex));
    button.addEventListener('click', () => openLine(i));
    return button;
  }));
}

const myTurn = () => ply < moves.length && moves[ply].color === lesson.side[0];

function render(message) {
  const line = lesson.lines[lineIndex], move = moves[ply - 1];
  const note = move && (line.notes[ply] ?? '');
  $('comment').textContent = message ?? (move ? `${move.san}${note ? `: ${note}` : ''}` : 'Starting position. Press ▶ to step through the line.');
  const dests = new Map();
  if (practice && myTurn()) {
    for (const m of new Chess(moves[ply].before).moves({ verbose: true })) dests.set(m.from, [...(dests.get(m.from) ?? []), m.to]);
  }
  const color = lesson.side;
  board.set({
    fen: move?.after ?? new Chess().fen(), orientation: color, turnColor: ply % 2 ? 'black' : 'white',
    lastMove: move && [move.from, move.to], viewOnly: !practice, movable: { free: false, color: practice ? color : undefined, dests },
  });
  board.setAutoShapes(practice?.tries > 1 ? [{ orig: moves[ply].from, dest: moves[ply].to, brush: 'green' }] : []);
  for (const id of ['summary', 'lines-tabs', 'steps', 'notes']) $(id).hidden = Boolean(practice); // the notes would give the answers away
  $('show').hidden = !practice || !myTurn();
  $('practice').hidden = line.trap === 'avoid';
  $('practice').textContent = practice ? 'Stop' : 'Play it from memory';
  [...$('line-moves').children].forEach((b, i) => (i === ply - 1 ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current')));
  renderTabs();
}

function go(n) {
  ply = Math.max(0, Math.min(moves.length, n));
  render();
}

// ---- Playing from memory ----

function nextTurn(message) {
  practice.tries = 0;
  if (ply === moves.length) {
    const { misses } = practice;
    practice = null;
    if (!misses) localStorage.setItem(learnedKey(lesson, lineIndex), Date.now());
    return render(misses ? `Finished with ${misses} missed. Play it again without a miss to mark it learned.` : 'No mistakes. This line is learned.');
  }
  render(message ?? (ply < 2 && myTurn() ? 'Your move. Play the line from memory.' : undefined));
  if (!myTurn()) timer = setTimeout(() => { ply++; nextTurn(); }, REPLY_DELAY);
}

function played(from, to) {
  const move = moves[ply];
  if (move.from === from && move.to === to) {
    ply++;
    return nextTurn();
  }
  if (!practice.tries++) practice.misses++;
  render(practice.tries > 1 ? `This line plays ${move.san} here.` : 'That is not the move in this line. Try once more.');
}

$('practice').addEventListener('click', () => {
  clearTimeout(timer);
  if (practice) { practice = null; return go(0); }
  practice = { misses: 0, tries: 0 };
  ply = 0;
  nextTurn();
  board.redrawAll(); // Chessground only listens for taps if drawn while playable, and the board has just moved up
});
$('show').addEventListener('click', () => {
  if (!practice.tries) practice.misses++;
  ply++;
  nextTurn();
});

const steps = { first: () => go(0), prev: () => go(ply - 1), next: () => go(ply + 1), last: () => go(Infinity) };
for (const button of document.querySelectorAll('[data-go]')) button.addEventListener('click', steps[button.dataset.go]);
document.addEventListener('keydown', e => {
  if (!lesson || practice) return;
  const step = { ArrowLeft: 'prev', ArrowRight: 'next', Home: 'first', End: 'last' }[e.key];
  if (step) { e.preventDefault(); steps[step](); }
});

// ---- Pages: #<opening id>, or the list ----

function route() {
  clearTimeout(timer);
  practice = null;
  lesson = lessons.find(l => l.id === location.hash.slice(1));
  $('list').hidden = Boolean(lesson);
  $('lesson').hidden = !lesson;
  scrollTo(0, 0);
  if (!lesson) return showList();
  $('name').textContent = lesson.name;
  $('summary').textContent = lesson.summary;
  $('structure').textContent = lesson.structure;
  $('more').href = lesson.more;
  for (const id of ['ideas', 'opponent']) $(id).replaceChildren(...lesson[id].map(textContent => el('li', { textContent })));
  board ??= Chessground($('board'), { coordinates: true, drawable: { enabled: false }, premovable: { enabled: false }, movable: { events: { after: played } } });
  board.redrawAll();
  openLine(0);
}

try {
  const response = await fetch('lessons.json');
  if (!response.ok) throw new Error();
  lessons = await response.json();
  addEventListener('hashchange', route);
  route();
} catch {
  $('error').textContent = 'Could not load the openings. Check your connection and reload.';
  $('error').hidden = false;
}
