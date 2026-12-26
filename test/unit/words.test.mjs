import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from '../../web/vendor/chess.js';
import { sayMove, moveDetail, sayScore, sayEnd } from '../../web/js/words.js';

const move = (fen, id) => new Chess(fen).move({ from: id.slice(0, 2), to: id.slice(2, 4), promotion: id[4] });

test('moves are said in words', () => {
  assert.equal(sayMove(move(undefined, 'g1f3')), 'Knight to f3');
  assert.equal(sayMove(move('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1', 'e1c1')), 'Castle queenside');
  assert.equal(moveDetail(move('8/4P1k1/8/8/8/8/6K1/8 w - - 0 1', 'e7e8r')), 'make it a rook, from e7');
  assert.equal(moveDetail(move('7k/8/5KQ1/8/8/8/8/8 w - - 0 1', 'g6g7')), 'from g6, checkmate');
});

test('scores are always from your side', () => {
  assert.equal(sayScore({ kind: 'cp', value: 20 }, 'w', 'w').text, 'Even game');
  assert.match(sayScore({ kind: 'cp', value: 300 }, 'w', 'w').text, /^You’re winning/);
  assert.match(sayScore({ kind: 'cp', value: 300 }, 'b', 'w').text, /^They’re winning/);
  assert.equal(sayScore({ kind: 'mate', value: 3 }, 'b', 'b').text, 'You have mate in 3');
  assert.equal(sayScore({ kind: 'mate', value: -2 }, 'w', 'w').text, 'They have mate in 2');
  assert.ok(sayScore({ kind: 'cp', value: -300 }, 'w', 'w').share < 0.3);
});

test('the end of the game is explained', () => {
  const g = new Chess();
  for (const m of ['f3', 'e5', 'g4', 'Qh4']) g.move(m);
  assert.equal(sayEnd(g, 'b'), 'Checkmate. You won!');
  assert.equal(sayEnd(g, 'w'), 'Checkmate. They won.');
  assert.equal(sayEnd(new Chess(), 'w'), null);
});
