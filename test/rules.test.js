import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Chess } from 'chess.js';
import { bookLength, gameAccuracy, isSacrifice, review } from '../site/rules.js';

const START = new Chess().fen();
const mv = (fen, san) => new Chess(fen).move(san);
const cp = n => ({ cp: n });
const label = (move, { from, to, second = from, best = 'a1a1', rating = 1500, prev, prevLoss = 0, book = false }) =>
  review(move, prev, { score: cp(from), second: second === null ? undefined : cp(second), best }, { score: cp(to) }, rating, book, prevLoss).label;

test('published cut-offs, for both colours', () => {
  const e4 = mv(START, 'e4'), e5 = mv(e4.after, 'e5');
  for (const [to, expected] of [[-10, 'excellent'], [-50, 'good'], [-100, 'inaccuracy'], [-200, 'mistake'], [-400, 'blunder']]) {
    assert.equal(label(e4, { from: 0, to }), expected);
    assert.equal(label(e5, { from: 0, to: -to }), expected);
  }
  assert.equal(label(e4, { from: 0, to: -300, best: 'e2e4' }), 'best');
  assert.equal(label(e4, { from: 0, to: 0, book: true }), 'book');
  assert.equal(label(e4, { from: 0, to: 0, second: null }), 'forced');
});

test('sacrifices are real material offers, not trades', () => {
  // Greek gift: Bxh7+ gives a bishop for a pawn.
  assert.ok(isSacrifice(mv('rnbq1rk1/pppn1ppp/4p3/3pP3/1b1P4/2NB1N2/PPP2PPP/R1BQK2R w KQ - 0 7', 'Bxh7+')));
  // Ruy Lopez exchange: bishop for knight.
  assert.ok(!isSacrifice(mv('r1bqkbnr/1ppp1ppp/p1n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4', 'Bxc6')));
  assert.ok(!isSacrifice(mv(START, 'e4')));
  // The knight on g4 can be taken, but the h4 pawn then takes a bishop.
  assert.ok(!isSacrifice(mv('k7/8/8/7p/6n1/6BP/8/K7 b - - 0 1', 'h4')));
  // Bd5 can be taken by the f6 knight, but that knight is pinned to the queen.
  assert.ok(!isSacrifice(mv('1rbqr1k1/5pbp/2n2np1/1p4B1/p7/1BNP1N1P/PPP2PP1/R2Q1RK1 w - - 0 18', 'Bd5')));
});

test('brilliant needs a sound sacrifice in a game that is not already won', () => {
  const gift = mv('rnbq1rk1/pppn1ppp/4p3/3pP3/1b1P4/2NB1N2/PPP2PPP/R1BQK2R w KQ - 0 7', 'Bxh7+');
  const best = gift.lan;
  assert.equal(label(gift, { from: 250, to: 250, second: 50, best }), 'brilliant');
  assert.notEqual(label(gift, { from: 2500, to: 2500, second: 2000, best }), 'brilliant');
  assert.notEqual(label(gift, { from: -400, to: -400, second: -500, best }), 'brilliant');
});

test('great is an only move, but not an obvious recapture', () => {
  const e4 = mv(START, 'e4');
  assert.equal(label(e4, { from: 0, to: 0, second: -300, best: 'e2e4' }), 'great');
  assert.equal(label(e4, { from: 0, to: 0, second: -20, best: 'e2e4' }), 'best');
  const d5 = mv('rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2', 'exd5');
  const back = mv(d5.after, 'Qxd5');
  assert.equal(label(back, { from: 0, to: 0, second: 300, best: back.lan, prev: d5 }), 'best');
});

test('punishing a big mistake is great, letting a quick mate slip is a miss', () => {
  const e4 = mv(START, 'e4');
  assert.equal(label(e4, { from: 200, to: 200, second: 190, best: 'e2e4', prevLoss: 0.3 }), 'great');
  assert.equal(label(e4, { from: 200, to: 200, second: 190, best: 'e2e4', prevLoss: 0.1 }), 'best');
  const mates = (from, to) => review(e4, undefined, { score: { mate: from }, second: { mate: from }, best: 'a1a1' }, { score: { mate: to } }, 1500, false, 0).label;
  assert.equal(mates(2, 8), 'miss');
  assert.equal(mates(2, 2), 'best');
  assert.equal(mates(5, 9), 'best');
});

test('miss lets a clear advantage slip, blunder ends up worse', () => {
  const e4 = mv(START, 'e4');
  assert.equal(label(e4, { from: 300, to: 0 }), 'miss');
  assert.equal(label(e4, { from: 300, to: -500 }), 'blunder');
  assert.equal(label(e4, { from: 0, to: -100, rating: 700 }), 'inaccuracy');
});

test('tricky is a second-rate move with a threat the best move lacks', () => {
  // Nb6 forks two rooks.
  const start = 'r1r5/7k/8/3N4/8/8/7P/4K3 w - - 0 1', fork = mv(start, 'Nb6');
  assert.equal(label(fork, { from: 100, to: 65, best: 'h2h3' }), 'tricky');
  assert.equal(label(mv(start, 'h4'), { from: 100, to: 60, best: 'd5b6' }), 'good');
});

test('opening book and accuracy', () => {
  const openings = JSON.parse(readFileSync(new URL('../site/openings.json', import.meta.url)));
  const book = pgn => { const c = new Chess(); c.loadPgn(pgn); return bookLength(c.history({ verbose: true }), openings); };
  assert.equal(book('1. Nf3 Nc6 2. e4 e5 3. Bb5 h5').name, 'C60 Ruy Lopez');
  assert.equal(book('1. Nf3 Nc6 2. e4 e5 3. Bb5 h5').n, 5);
  assert.equal(gameAccuracy([0, 0]), 100);
  assert.ok(gameAccuracy([0, 0.5]) < 50);
  assert.equal(gameAccuracy([]), null);
});
