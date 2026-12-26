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

window.playGame = async (opts, moves, { snapshotEvery = 0, step = 0.1, trace = false } = {}) => {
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
  let now = 0;
  const tick = (cands) => {
    now += step * 1000;
    const f = table.frame(step), a = performance.now();
    const r = tracker.process(f, cands, now);
    res.cost += performance.now() - a; res.frames++;
    return { f, r };
  };
  for (let n = 0; n < moves.length; n++) {
    const mv = game.moves({ verbose: true }).find((m) => m.san === moves[n] || m.lan === moves[n]);
    if (!mv) { res.error = `bad move ${moves[n]}`; break; }
    const cands = candidatesFor(game), id = mv.from + mv.to + (mv.promotion || '');
    const from = squareIndex(mv.from), to = squareIndex(mv.to);
    let early = null;
    const during = (k) => { for (let i = 0; i < k; i++) { const { r } = tick(cands); if (r.state === 'move' && !early) early = r.move; } };
    // Think, reach, sometimes hover, move, leave.
    during(2 + (n % 3));
    table.handAt(from, mv.color, 1.5); during(1); table.handAt(from, mv.color, 0); during(1 + (n % 4 === 3 ? 6 : 0));
    table.apply(moveChanges(mv));
    table.handAt(to, mv.color, 0); during(1 + (n % 5 === 4 ? 6 : 0));
    table.handAt(to, mv.color, 1.5); during(1); table.handAt(null);
    game.move(mv);
    const after = placementFromFen(game.fen());
    res.plies++;
    let got = early, wait = 0, last = null;
    if (early && early !== id) {
      res.wrong.push([n, mv.san, early, 'early']);
    } else {
      for (; !got && wait < 40; wait++) { const { r } = tick(cands); last = r; if (r.state === 'move') got = r.move; }
      if (got === id) { res.right++; res.delays.push(wait * step); }
      else if (got) res.wrong.push([n, mv.san, got]);
      else {
        const b = tracker.lastRead, q = b && b.top.find((c) => c.id === id);
        res.missed.push([n, mv.san, last && last.state, b && { best: b.best.id, score: b.best.score | 0, margin: b.margin | 0, weakest: +b.best.weakest.toFixed(2), strange: +b.strange.toFixed(3), odd: b.oddCells, wantScore: q && q.score | 0 }]);
      }
    }
    if (trace && tracker.lastRead) { const b = tracker.lastRead; (res.trace ||= []).push([mv.san, b.best.score | 0, b.margin | 0, +b.best.weakest.toFixed(2), +b.strange.toFixed(3), b.oddCells]); }
    tracker.commit(table.frame(step), after);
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
