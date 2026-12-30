import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Chess } from 'chess.js';

const read = name => JSON.parse(readFileSync(new URL(`../site/${name}`, import.meta.url)));
const lessons = read('lessons.json'), openings = read('openings.json');
const play = text => {
  const chess = new Chess();
  for (const san of text.split(' ')) chess.move(san); // throws on an illegal move
  return chess.history({ verbose: true });
};

test('15 openings for each side, with unique ids', () => {
  for (const side of ['white', 'black']) assert.equal(lessons.filter(l => l.side === side).length, 15);
  assert.equal(new Set(lessons.map(l => l.id)).size, 30);
});

for (const lesson of lessons) {
  test(`${lesson.name}: legal lines that match the opening database`, () => {
    const start = play(lesson.moves.replace(/\d+\. /g, '')).map(m => m.san).join(' ');
    for (const line of lesson.lines) {
      const moves = play(line.moves);
      assert.equal(moves.map(m => m.san).join(' '), line.moves);
      assert.ok(!moves.some(m => m.promotion), 'the board has no promotion picker');
      for (const ply of Object.keys(line.notes)) assert.ok(moves[ply - 1], `${line.name}: note on ply ${ply}`);
      if (line.trap) {
        assert.equal(line.trap, moves.at(-1).color === lesson.side[0] ? 'punish' : 'avoid');
        continue; // a mistake is not in the database
      }
      const known = moves.findLastIndex(m => m.after.split(' ').slice(0, 3).join(' ') in openings) + 1;
      assert.ok(line.moves.startsWith(start) && known >= start.split(' ').length, `${line.name} leaves the database after ${known} half-moves`);
    }
  });
}
