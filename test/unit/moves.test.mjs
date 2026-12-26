import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from '../../web/vendor/chess.js';
import { START_FEN, placementFromFen, fenFromPlacement, squareIndex, squareName } from '../../web/js/pieces.js';
import { candidatesFor, pairsFor, asMove } from '../../web/js/moves.js';
import { game } from '../sim/games.mjs';

test('positions survive a round trip', () => {
  for (const fen of [START_FEN, 'r3k2r/pp3ppp/8/3pP3/8/8/PPP2PPP/R3K2R w KQkq d6 0 1'])
    assert.equal(fenFromPlacement(placementFromFen(fen)), fen.split(' ')[0]);
  assert.equal(squareIndex('a1'), 0); assert.equal(squareIndex('h8'), 63); assert.equal(squareName(28), 'e4');
});

/** Applying the listed changes must give exactly the board chess.js gives. */
function check(g, list) {
  const before = placementFromFen(g.fen());
  for (const c of list) {
    const after = Uint8Array.from(before);
    for (const [sq, p] of c.changes) after[sq] = p;
    const h = new Chess(g.fen());
    for (const id of c.id.split(' ')) h.move(asMove(id));
    assert.equal(fenFromPlacement(after), h.fen().split(' ')[0], `${c.id} in ${g.fen()}`);
  }
}

test('every legal move changes the right squares, through whole games', () => {
  let special = new Set();
  for (const name of ['opera', 'evergreen', 'random3', 'random5']) {
    const g = new Chess();
    for (const san of game(name)) {
      check(g, candidatesFor(g));
      const m = g.move(san);
      for (const f of m.flags) special.add(f);
    }
  }
  for (const f of ['c', 'e', 'k', 'q', 'p']) assert.ok(special.has(f), `the games should include "${f}"`);
});

test('pairs of moves add up, including castling and en passant', () => {
  const g = new Chess('r3k2r/ppp2ppp/8/3pP3/8/8/PPP2PPP/R3K2R w KQkq d6 0 1');
  const pairs = pairsFor(g);
  assert.ok(pairs.length > 300);
  check(g, pairs.filter((_, i) => i % 7 === 0));
  assert.equal(g.history().length, 0, 'the real game is left alone');
});

test('a lone king step beside a legal castle is marked for a longer look', () => {
  const list = candidatesFor(new Chess('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1'));
  assert.deepEqual(list.filter((c) => c.slow).map((c) => c.id).sort(), ['e1d1', 'e1f1']);
});

test('promotions are read as queens and an undone move can be left out', () => {
  const g = new Chess('8/4P1k1/8/8/8/8/6K1/8 w - - 0 1');
  assert.deepEqual(candidatesFor(g).filter((c) => c.id.startsWith('e7')).map((c) => c.id), ['e7e8q']);
  assert.ok(!candidatesFor(new Chess(), 'e2e4').some((c) => c.id === 'e2e4'));
});
