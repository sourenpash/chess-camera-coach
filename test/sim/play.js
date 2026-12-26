// Plays whole games on the simulated table and checks what the tracker reports.
import { Table } from './scene.js';
import { Chess } from '/web/vendor/chess.js';
import { BoardTracker, orientBoard } from '/web/js/tracker.js';
import { detectBoard } from '/web/js/detect.js';
import { placementFromFen, moveChanges, squareIndex } from '/web/js/pieces.js';

export function candidatesFor(game) {
  return game.moves({ verbose: true }).filter((m) => !m.promotion || m.promotion === 'q')
    .map((m) => ({ id: m.from + m.to + (m.promotion || ''), changes: moveChanges(m) }));
}

/** Every legal pair of moves, for when one went unseen. */
export function pairsFor(game) {
  const out = [];
  for (const a of candidatesFor(game)) {
    game.move({ from: a.id.slice(0, 2), to: a.id.slice(2, 4), promotion: a.id[4] });
    for (const b of candidatesFor(game)) {
      const m = new Map(a.changes); for (const [s, p] of b.changes) m.set(s, p);
      out.push({ id: `${a.id} ${b.id}`, changes: [...m] });
    }
    game.undo();
  }
  return out;
}

window.playGame = async (opts, moves, { snapshotEvery = 0, step = 0.13, trace = false } = {}) => {
  const table = new Table(opts), game = new Chess();
  const start = placementFromFen(game.fen());
  table.setPosition(start);
  const first = table.frame(step);
  const truth = table.corners();
  const res = { plies: 0, right: 0, wrong: [], missed: [], delays: [], shots: [], found: false, cornerError: null, cost: 0, frames: 0 };
  const found = detectBoard(first);
  let corners = truth;
  if (found) {
    const o = orientBoard(first, found.corners, start);
    const err = Math.max(...o.corners.map(([x, y], i) => Math.hypot(x - truth[i][0], y - truth[i][1])));
    res.cornerError = err; res.fit = o.fit;
    res.found = err < 12;
    if (res.found) corners = o.corners;
  }
  if (opts.trueCorners) corners = truth;
  const tracker = new BoardTracker();
  tracker.start(first, corners, start);
  let now = 0, pairs = null;
  // What the app believes, which can fall behind the real game.
  const seen = new Chess();
  let cands = candidatesFor(seen);
  const tick = () => {
    now += step * 1000;
    const f = table.frame(step), a = performance.now();
    const r = tracker.process(f, cands, now, () => (pairs ||= pairsFor(seen)));
    res.cost += performance.now() - a; res.frames++;
    if (r.state === 'move') {
      for (const id of r.move.split(' ')) seen.move({ from: id.slice(0, 2), to: id.slice(2, 4), promotion: id[4] });
      tracker.commit(f, placementFromFen(seen.fen()));
      cands = candidatesFor(seen); pairs = null;
      res.reports.push(r.move);
    }
    return r;
  };
  res.reports = []; res.late = 0;
  // Every position the real game has passed through; matching an old one is
  // being behind, not being wrong.
  const passed = new Set([start.join()]);
  const board = (g) => g.fen().split(' ').slice(0, 2).join(' ');
  for (let n = 0; n < moves.length; n++) {
    const mv = game.moves({ verbose: true }).find((m) => m.san === moves[n] || m.lan === moves[n]);
    if (!mv) { res.error = `bad move ${moves[n]}`; break; }
    const from = squareIndex(mv.from), to = squareIndex(mv.to);
    const before = board(seen), behind = before !== board(game);
    const during = (k) => { for (let i = 0; i < k; i++) tick(); };
    // Think, reach, sometimes hover, move, leave.
    during(2 + (n % 3));
    table.handAt(from, mv.color, 1.5); during(1); table.handAt(from, mv.color, 0); during(1 + (n % 4 === 3 ? 6 : 0));
    table.apply(moveChanges(mv));
    table.handAt(to, mv.color, 0); during(1 + (n % 5 === 4 ? 6 : 0));
    table.handAt(to, mv.color, 1.5); during(1); table.handAt(null);
    game.move(mv);
    res.plies++; passed.add(placementFromFen(game.fen()).join());
    let wait = 0, last = null;
    for (; board(seen) !== board(game) && wait < (behind ? 40 : 26); wait++) last = tick();
    if (trace && tracker.lastRead) { const b = tracker.lastRead; (res.trace ||= []).push([mv.san, b.best.score | 0, b.margin | 0, b.best.weakest | 0, +b.strange.toFixed(3), b.oddCells]); }
    if (board(seen) === board(game)) { res.right++; if (behind) res.late++; res.delays.push(wait * step); }
    else if (!passed.has(placementFromFen(seen.fen()).join())) { res.wrong.push([n, mv.san, res.reports.at(-1)]); }
    else {
      const b = tracker.lastRead;
      res.missed.push([n, mv.san, last && last.state, b && { best: b.best.id, score: b.best.score | 0, margin: b.margin | 0, weakest: b.best.weakest | 0, strange: +b.strange.toFixed(3), odd: b.oddCells }]);
    }
    // After a real error, or two misses, the player corrects the app by hand.
    if (board(seen) !== board(game) && (board(seen) !== before || behind)) {
      seen.load(game.fen()); cands = candidatesFor(seen); pairs = null; res.fixes = (res.fixes || 0) + 1;
      tracker.setPosition(placementFromFen(game.fen()), { relearn: true });
    }
    if (opts.bumpAt === n) Object.assign(table.bump, opts.bump);
    if (snapshotEvery && n % snapshotEvery === 0) {
      const c = table.canvas, g = c.getContext('2d');
      g.strokeStyle = '#ff2d55'; g.lineWidth = 2; g.beginPath();
      tracker.corners.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.stroke();
      res.shots.push(c.toDataURL('image/jpeg', 0.8));
    }
    if (n % 8 === 0) await new Promise((r) => setTimeout(r));
  }
  const t2 = table.corners();
  res.drift = Math.max(...tracker.corners.map(([x, y], i) => Math.hypot(x - t2[i][0], y - t2[i][1])));
  res.cost /= res.frames;
  table.dispose();
  return res;
};
window.ready = true;

// Awkward things people do. Each returns the reports it caused.
window.playHabits = async (opts) => {
  const step = 0.13, out = [];
  const setup = (moves, extra = {}) => {
    const table = new Table({ ...opts, ...extra }), seen = new Chess(), real = new Chess();
    for (const m of moves) { seen.move(m); real.move(m); }
    table.setPosition(placementFromFen(real.fen()));
    const tracker = new BoardTracker();
    tracker.start(table.frame(step), table.corners(), placementFromFen(real.fen()));
    let now = 0, reports = [], states = new Set();
    const run = (seconds) => {
      for (let t = 0; t < seconds; t += step) {
        now += step * 1000;
        const f = table.frame(step), r = tracker.process(f, candidatesFor(seen), now, () => pairsFor(seen));
        states.add(r.state);
        if (r.state === 'move') {
          reports.push(...r.move.split(' '));
          for (const id of r.move.split(' ')) seen.move({ from: id.slice(0, 2), to: id.slice(2, 4), promotion: id[4] });
          tracker.commit(f, placementFromFen(seen.fen()));
        }
      }
    };
    const play = (san) => { const m = real.move(san); table.apply(moveChanges(m)); return m; };
    const hand = (sq, color = 'w', time = 0.5) => { table.handAt(sq === null ? null : squareIndex(sq), color, 0); if (sq) run(time); };
    return { table, tracker, run, play, hand, reports, states, seen, real };
  };
  const check = (name, s, want) => { out.push({ name, ok: s.reports.join(' ') === want, got: s.reports.join(' '), want, states: [...s.states].join(',') }); s.table.dispose(); };
  const ITALIAN = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5'];

  { const s = setup(['e4']); s.run(5); check('nothing happens for five seconds', s, ''); }
  { // Castling, with the king moved first and a pause before the rook.
    const s = setup(ITALIAN); s.run(0.6); s.hand('e1');
    const k = s.table.pieces.get(4); s.table.pieces.delete(4); k.position.x += 2; s.table.pieces.set(6, k);
    s.hand('g1'); s.hand(null); s.run(1.6);
    const early = s.reports.length; s.hand('h1');
    const r = s.table.pieces.get(7); s.table.pieces.delete(7); r.position.x -= 2; s.table.pieces.set(5, r);
    s.hand('f1'); s.hand(null); s.run(2);
    check('castling in two steps', s, 'e1g1'); if (early) out.at(-1).ok = false;
  }
  { // Taking the captured piece off, pausing, then playing the capture.
    const s = setup(['e4', 'd5']); s.run(0.6); s.hand('d5');
    const p = s.table.pieces.get(35); p.position.set(7, -0.1, 2); s.table.pieces.delete(35);
    s.hand(null); s.run(1.5); s.hand('e4'); s.play('exd5'); s.hand('d5'); s.hand(null); s.run(2);
    check('capture in two steps', s, 'e4d5');
  }
  { // Straightening a piece on its square.
    const s = setup(ITALIAN); s.run(0.6); s.hand('f3');
    const n = s.table.pieces.get(21); n.position.x += 0.14; n.position.z -= 0.1; n.rotation.y += 1.2;
    s.hand(null); s.run(3); check('straightening a knight', s, '');
  }
  { // An arm left lying across the board, then taken away.
    const s = setup(ITALIAN); s.run(0.6); s.hand('d5', 'w', 3); s.hand(null); s.run(1.5); check('arm resting on the board', s, '');
  }
  { // Lifting a piece, thinking with it in the air, then playing it.
    const s = setup(ITALIAN); s.run(0.6); s.hand('d2');
    const p = s.table.pieces.get(11); p.position.set(-7, 1, 2); s.hand(null); s.run(1.4);
    s.hand('d3'); s.play('d3'); s.hand(null); s.run(2); check('thinking with the piece in hand', s, 'd2d3');
  }
  { // Reply played before the first hand has left.
    const s = setup(['e4', 'e5']); s.run(0.6); s.hand('g1'); s.play('Nf3'); s.hand('f3', 'b', 0.3); s.play('Nc6'); s.hand('c6', 'b', 0.3); s.hand(null); s.run(3);
    check('two moves in one go', s, 'g1f3 b8c6');
  }
  { // A light is switched on.
    const s = setup(ITALIAN); s.run(1); s.table.o.dimmer = 0.62; s.run(3); s.hand('d2'); s.play('d3'); s.hand('d3'); s.hand(null); s.run(2);
    check('light changes, then a move', s, 'd2d3');
  }
  { // The phone is knocked hard, then play continues.
    const s = setup(ITALIAN); s.run(1); Object.assign(s.table.bump, { az: 9, el: -5, x: 1.1, y: -0.6 }); s.run(4);
    s.hand('d2'); s.play('d3'); s.hand('d3'); s.hand(null); s.run(2.5); check('phone knocked hard', s, 'd2d3');
  }
  { // Two similar moves to neighbouring squares.
    const s = setup(['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6']); s.run(0.6); s.hand('c1'); s.play('Bg5'); s.hand('g5'); s.hand(null); s.run(2); check('bishop to g5, not h6 or f4', s, 'c1g5');
  }
  return out;
};
