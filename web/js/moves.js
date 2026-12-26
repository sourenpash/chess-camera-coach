// Legal moves in the form the tracker scores: which squares change, and to what.

import { moveChanges } from './pieces.js';

export const asMove = (id) => ({ from: id.slice(0, 2), to: id.slice(2, 4), promotion: id[4] });

/** All legal moves. Promotions are taken as queens. `skip` leaves one out. */
export function candidatesFor(game, skip = null) {
  const moves = game.moves({ verbose: true });
  const castles = moves.filter((m) => /[kq]/.test(m.flags)).map((m) => (m.flags.includes('k') ? 'f' : 'd') + m.from[1]);
  return moves
    .filter((m) => (!m.promotion || m.promotion === 'q') && m.lan !== skip)
    .map((m) => ({
      id: m.lan,
      changes: moveChanges(m),
      // One king step looks like castling with a hand still over the rook.
      slow: m.piece === 'k' && m.from[0] === 'e' && castles.includes(m.to),
    }));
}

/** Every legal pair of moves, for when one went unseen. */
export function pairsFor(game) {
  const g = new game.constructor(game.fen()), out = [];
  for (const a of candidatesFor(g)) {
    g.move(asMove(a.id));
    for (const b of candidatesFor(g)) {
      const m = new Map(a.changes);
      for (const [sq, p] of b.changes) m.set(sq, p);
      out.push({ id: `${a.id} ${b.id}`, changes: [...m], slow: a.slow || b.slow });
    }
    g.undo();
  }
  return out;
}
