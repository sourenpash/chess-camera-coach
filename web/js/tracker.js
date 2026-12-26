// Follows a game through the camera.
//
// Feed it frames and the list of legal moves. It waits for hands to leave,
// scores every legal move by how well the resulting position explains the
// picture, and reports a move only when one clearly beats all the others.

import { homographyFromCorners, cornersOf, isUsableQuad, rotateCorners, project } from './geometry.js';
import { detectBoard, snapCorners } from './detect.js';
import { SightLines, samplePoints, POINTS, OWN, UNSURE, WHITE, BLACK } from './view.js';
import { ColorModel, sameness } from './colors.js';
import { Aligner } from './align.js';

const FLOOR = 0.02;            // chance that a point shows something unexpected
const ODD = 9;                 // unexplained points (of 36) that make a square odd
const clip = (v, m) => (v > m ? m : v < -m ? -m : v);

/** Match brightness and white balance of px to ref, in place. */
function equalise(px, ref) {
  const r = new Float32Array(Math.floor(POINTS / 2));
  for (let c = 0; c < 3; c++) {
    for (let i = 0; i < r.length; i++) r[i] = (ref[i * 6 + c] + 12) / (px[i * 6 + c] + 12);
    r.sort();
    const g = Math.min(6, Math.max(0.4, r[r.length >> 1]));
    for (let i = c; i < POINTS * 3; i += 3) px[i] = (px[i] + 12) * g - 12;
  }
  return px;
}

/** Lift a dim picture so its brightest parts use the full range, in place. */
function brighten(px) {
  const v = new Float32Array(POINTS);
  for (let i = 0; i < POINTS; i++) v[i] = Math.max(px[i * 3], px[i * 3 + 1], px[i * 3 + 2]);
  v.sort();
  const g = Math.min(4, 225 / Math.max(30, v[Math.floor(POINTS * 0.95)]));
  if (g > 1.05) for (let i = 0; i < px.length; i++) px[i] *= g;
  return px;
}

/** Agreement needed to believe the pieces really stand in the given position. */
export const GOOD_FIT = 0.88;

/**
 * Which way round is the board? Tries all four rotations of the corners
 * against a known position and keeps the one whose colours separate best.
 * The detector can also be a row out when part of the board is off screen or
 * hidden, so neighbouring placements are tried too.
 * Pass nudge: false to trust the corners and only work out the rotation.
 * Returns { corners, fit, whole } where fit is the share of points that agree
 * and whole says whether the entire board is in the picture.
 */
export function orientBoard(frame, corners, pos, { nudge = true } = {}) {
  let best = null;
  const consider = (c) => {
    const r = readability(frame, c, pos);
    if (!best || r.score > best.score) best = { corners: c, ...r };
  };
  // a1-h1-h8-a8 must run anticlockwise as seen from above.
  const [a, b, d] = corners;
  const cross = (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]);
  const ring = cross > 0 ? [...corners].reverse() : corners;
  for (let k = 0; k < 4; k++) consider(rotateCorners(ring, k));
  const H = nudge && homographyFromCorners(best.corners);
  if (H && best.fit < 0.93) for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
    if (!dx && !dy) continue;
    const c = [[0, 0], [8, 0], [8, 8], [0, 8]].map(([x, y]) => project(H, x + dx, y + dy));
    if (isUsableQuad(c, 400)) consider(c);
  }
  const m = 2;
  best.whole = best.corners.every(([x, y]) => x > m && y > m && x < frame.width - m && y < frame.height - m);
  return best;
}

/** How well a picture matches a known position, with colours learned from it. */
export function readability(frame, corners, pos) {
  const H = homographyFromCorners(corners);
  if (!H) return { score: -1e9, fit: 0 };
  const px = brighten(samplePoints(frame, H, new Float32Array(POINTS * 3)));
  const labels = new SightLines(H, frame.width, frame.height).labels(pos);
  const model = new ColorModel();
  model.learn(px, labels, 0);
  let right = 0, n = 0, score = 0;
  const lum = [0, 0, 0, 0], cnt = [0, 0, 0, 0];
  for (let i = 0; i < POINTS; i++) {
    const l = labels[i];
    if (l === UNSURE) continue;
    n++; cnt[l]++;
    lum[l] += px[i * 3] + px[i * 3 + 1] + px[i * 3 + 2];
    let top = 0, arg = -1;
    for (let k = 0; k < 4; k++) { const d = model.of(k, px, i * 3); if (d > top) { top = d; arg = k; } }
    if (arg === l) right++;
    score += Math.log(FLOOR + model.of(l, px, i * 3));
  }
  for (let l = 0; l < 4; l++) lum[l] /= 3 * (cnt[l] || 1);
  // White pieces are the brighter ones.
  const order = clip((lum[WHITE] - lum[BLACK]) / 10, 3);
  // Hidden points lower the score a little, so a full view wins a near tie.
  const seen = n / POINTS;
  return { score: n < POINTS / 3 ? -1e9 : score / n + order + 0.5 * seen, fit: n ? right / n : 0, contrast: lum[WHITE] - lum[BLACK] };
}

export class BoardTracker {
  constructor() {
    this.H = null;
    this.settle = 300;                       // ms of stillness before reading
    this.px = new Float32Array(POINTS * 3);
    this.prev = null;
    this.noise = 6;                          // typical flicker of a point
    this.refOdd = new Uint8Array(POINTS);    // points whose stored picture is not trusted
    this.stir = new Uint8Array(64);          // moving points on each square
    this.held = new Uint8Array(POINTS);      // points where an older picture was kept
  }

  /** Lock on to the board while the given position is standing on it. */
  start(frame, corners, pos) {
    const H = homographyFromCorners(corners);
    if (!H || !isUsableQuad(corners, 400)) return false;
    this.H = H;
    this.pos = Uint8Array.from(pos);
    this.size = [frame.width, frame.height];
    this.sight = new SightLines(H, frame.width, frame.height);
    this.sightH = H;
    this.labels = this.sight.labels(this.pos);
    this.ref = brighten(samplePoints(frame, H, new Float32Array(POINTS * 3)));
    this.refOdd.fill(0); this.held.fill(0);
    this.colors = new ColorModel();
    this.colors.learn(this.ref, this.labels, 0);
    this.aligner = new Aligner(frame, H);
    this.avg = null;
    this.prev = null;
    this.stillSince = null;
    this.vote = null;
    this.oddSince = null;
    this.lostSince = null;
    this.lookedAt = 0;
    this.quietSince = null;
    this.pendingRelearn = false;
    this.refStale = false;
    this.fresh = true;                       // the first picture may be blurred
    return true;
  }

  get corners() { return this.H && cornersOf(this.H); }

  /** The position changed for a reason other than the camera (undo, tap). */
  setPosition(pos, { relearn = false } = {}) {
    this.pos = Uint8Array.from(pos);
    if (this.sight) this.labels = this.sight.labels(this.pos);
    this.vote = null;
    this.oddSince = null;
    // The board may not match yet, so trust colours rather than the old picture.
    this.refStale = !relearn;
    this.pendingRelearn = relearn;
  }

  #refreshSight() {
    // Rebuild lines of sight when the viewpoint has moved noticeably.
    let moved = 0;
    for (const [x, y] of [[0, 0], [8, 0], [8, 8], [0, 8]]) {
      const [a, b] = project(this.H, x, y), [c, d] = project(this.sightH, x, y);
      moved = Math.max(moved, Math.hypot(a - c, b - d));
    }
    const share = moved / Math.max(...this.size);
    if (share < 0.02) return;
    // From a new angle pieces hide other squares, so the old picture is no guide.
    if (share > 0.04) this.refStale = true;
    this.sight = new SightLines(this.H, ...this.size);
    this.sightH = this.H;
    this.labels = this.sight.labels(this.pos);
  }

  /**
   * candidates: [{ id, changes: [[square, piece], ...], slow }], where slow
   * marks moves that need a longer look.
   * catchUp: optional function returning candidates two moves deep, used when
   * no single move fits because an earlier one went unseen.
   * Returns { state, move?, guesses?, corners }, where state is one of
   * 'moving', 'settling', 'watching', 'blocked', 'unsure', 'lost', 'move'.
   */
  process(frame, candidates, now, catchUp) {
    if (!this.H) return { state: 'lost' };
    if (frame.width !== this.size[0] || frame.height !== this.size[1]) return { state: 'lost', reason: 'resized' };

    const a = this.aligner.align(frame, this.H);
    if (a.shift > 0.004) { this.H = a.H; this.#refreshSight(); }
    const px = equalise(samplePoints(frame, this.H, this.px), this.ref);

    let busy = 0;
    if (this.prev) {
      const step = new Float32Array(POINTS);
      for (let i = 0; i < POINTS; i++) {
        const k = i * 3;
        step[i] = Math.abs(px[k] - this.prev[k]) + Math.abs(px[k + 1] - this.prev[k + 1]) + Math.abs(px[k + 2] - this.prev[k + 2]);
      }
      // In poor light every point flickers; only count what stands out.
      const flicker = Float32Array.from(step).sort()[POINTS >> 1];
      this.noise += 0.2 * (Math.min(flicker, 60) - this.noise);
      const cut = Math.max(54, 5 * this.noise);
      this.stir.fill(0);
      for (let i = 0; i < POINTS; i++) if (step[i] > cut && this.sight.inView[i]) { busy++; this.stir[OWN[i]]++; }
      busy /= POINTS;
    } else { this.prev = new Float32Array(POINTS * 3); busy = 1; }
    this.prev.set(px);
    this.activity = busy;
    const out = (state, extra) => ({ state, corners: this.corners, activity: busy, ...extra });

    if (busy > 0.035 || a.shift > 0.35) {
      this.stillSince = null; this.avg = null; this.vote = null; this.oddSince = null; this.quietSince = null;
      return out('moving');
    }
    if (this.stillSince === null) this.stillSince = now;
    if (!this.avg) { this.avg = Float32Array.from(px); }
    else for (let i = 0; i < px.length; i++) this.avg[i] += 0.35 * (px[i] - this.avg[i]);
    if (now - this.stillSince < this.settle) return out('settling');

    if (this.pendingRelearn) {
      // The board should now match what we were told, so take a new picture,
      // unless the next move has clearly been played already.
      this.pendingRelearn = false;
      this.refStale = true;
      if (!this.read(this.avg, candidates).clear) { this.#adopt(frame); return out('watching'); }
    }

    const read = this.read(this.avg, candidates, this.oddSince !== null && now - this.oddSince > 900);
    this.lastRead = read;
    if (read.quiet) {
      this.vote = null; this.oddSince = null; this.lostSince = null;
      if (this.refStale || this.fresh) { this.refStale = true; this.#adopt(frame); return out('watching'); }
      if (this.quietSince === null) this.quietSince = now;
      this.#drift(this.avg, now - this.quietSince > 4000);
      return out('watching');
    }
    // One move fits well but leaves something over: perhaps two were played.
    if (!read.clear && catchUp && read.best.score > 60 && read.oddCells && read.oddCells <= 4) {
      const deep = this.read(this.avg, catchUp());
      if (deep.clear && !deep.best.cand.slow && deep.margin > 25) {
        this.lastRead = deep;
        return out('move', { move: deep.best.id, margin: deep.margin });
      }
    }
    if (read.clear && read.best.cand.slow && now - this.stillSince < 1300) return out('settling');
    if (read.clear) {
      this.lostSince = null;
      // Overwhelming evidence needs no second look; hands may be back in a moment.
      if (read.best.score > 60 && read.margin > 40 && read.strange < 0.02) return out('move', { move: read.best.id, margin: read.margin });
      if (this.vote && this.vote.id === read.best.id) {
        if (now - this.vote.since >= 180) return out('move', { move: read.best.id, margin: read.margin });
      } else this.vote = { id: read.best.id, since: now };
      return out('settling');
    }
    this.vote = null;
    if (this.oddSince === null) this.oddSince = now;
    const waited = now - this.oddSince;
    if (read.strange > 0.2) {
      // Most of the picture disagrees: an arm is resting there or the phone moved.
      if (this.lostSince === null) this.lostSince = this.lookedAt = now;
      if (now - this.lookedAt > 1200) { this.lookedAt = now; if (this.relocate(frame)) return out('settling'); }
      return out(now - this.lostSince > 4000 ? 'lost' : waited > 900 ? 'blocked' : 'settling');
    }
    this.lostSince = null;
    if (waited > 800 && catchUp) {
      const deep = this.read(this.avg, catchUp(), waited > 900);
      if (deep.clear && deep.best.score > read.best.score + 20 && !(deep.best.cand.slow && waited < 1500)) {
        this.lastRead = deep;
        return out('move', { move: deep.best.id, margin: deep.margin });
      }
    }
    // Tapping Start shakes the phone. If no move explains the difference from
    // that first picture, the picture was at fault.
    if (this.fresh && waited > 1200 && read.oddCells <= 4) { this.refStale = true; this.#adopt(frame); return out('watching'); }
    // A move leaves a few odd squares; an arm leaves a trail of them.
    if (read.oddCells > 4) return out(waited > 900 ? 'blocked' : 'settling');
    if (waited > 1600) return out('unsure', { guesses: read.top.slice(0, 3).filter((c) => c.score > 0).map((c) => c.id) });
    return out('settling');
  }

  /** Score the candidates against one averaged reading of the board. */
  read(px, candidates, patient = false) {
    const { sight, labels, pos, colors, ref } = this;
    const spread = Math.min(2.5, Math.max(1, this.noise / 14));
    const same = new Float32Array(POINTS), dens = new Float32Array(POINTS * 4);
    for (let i = 0; i < POINTS; i++) {
      same[i] = this.refStale || this.refOdd[i] ? -1 : sameness(px, i * 3, ref, spread);
      for (let l = 0; l < 4; l++) dens[i * 4 + l] = colors.of(l, px, i * 3);
    }
    const like = (i, l, l0) => {
      if (l === UNSURE) return FLOOR + 0.25 * Math.max(0, same[i]) + 0.19 * (dens[i * 4] + dens[i * 4 + 1] + dens[i * 4 + 2] + dens[i * 4 + 3]);
      const d = dens[i * 4 + l];
      return FLOOR + (l === l0 && same[i] >= 0 ? 0.7 * same[i] + 0.3 * d : d);
    };
    const now = new Float32Array(POINTS);
    let strange = 0;
    for (let i = 0; i < POINTS; i++) now[i] = like(i, labels[i], labels[i]);

    const over = new Int16Array(64).fill(-1);
    const get = (s) => (over[s] >= 0 ? over[s] : pos[s]);
    const stamp = new Int32Array(POINTS).fill(-1);
    const scored = candidates.map((cand, n) => {
      for (const [s, p] of cand.changes) over[s] = p;
      let score = 0, weakest = 0;
      for (const [s, p] of cand.changes) {
        if (p === pos[s]) continue;
        let sum = 0;
        for (const i of sight.pointsOf[s]) {
          const l = sight.label(i, get);
          if (l === labels[i]) continue;
          const d = clip(Math.log(like(i, l, labels[i]) / now[i]), 6);
          // A square is judged on points both positions are sure about.
          if (l !== UNSURE && labels[i] !== UNSURE) sum += d;
          if (stamp[i] !== n) { stamp[i] = n; score += d; }
        }
        weakest = Math.min(weakest, sum);
      }
      for (const [s] of cand.changes) over[s] = -1;
      return { id: cand.id, cand, score, weakest };
    });
    scored.sort((a, b) => b.score - a.score);
    const best = scored[0] || { score: -Infinity, weakest: 0 }, second = scored[1];
    const margin = best.score - Math.max(0, second ? second.score : 0);

    // How much of the picture stays unexplained by the better of the two stories?
    let after = labels;
    if (best.score > 0) {
      for (const [s, p] of best.cand.changes) over[s] = p;
      after = new Uint8Array(POINTS);
      for (let i = 0; i < POINTS; i++) after[i] = sight.label(i, get);
      for (const [s] of best.cand.changes) over[s] = -1;
    }
    const perCell = new Uint8Array(64);
    let changed = 0;
    for (let i = 0; i < POINTS; i++) {
      if (now[i] < 0.12 && labels[i] !== UNSURE) changed++;
      if (after[i] !== UNSURE && like(i, after[i], labels[i]) < 0.12) { strange++; perCell[OWN[i]]++; }
    }
    strange /= POINTS;
    const oddCells = perCell.reduce((n, c) => n + (c > ODD ? 1 : 0), 0);
    // A hand that pauses over the board hides squares and can pass for a piece,
    // so nothing may be left unexplained.
    // A half-finished move (king castled, rook not yet) leaves a square whose
    // picture flatly contradicts the move, so no square may score badly.
    const clear = best.score > (patient ? 12 : 26) && margin > Math.max(patient ? 8 : 16, 0.12 * best.score) && best.weakest > -16 && strange < 0.07 && oddCells <= (patient ? 1 : 0);
    // Something still moving on the squares in question means wait.
    const stirring = best.cand ? best.cand.changes.some(([s]) => this.stir[s] > 5) : false;
    const quiet = !clear && best.score < 12 && changed / POINTS < 0.03 && oddCells <= 1;
    return { best, second, margin, clear: clear && !stirring, quiet, strange, oddCells, changed: changed / POINTS, top: scored.slice(0, 5) };
  }

  /** Follow slow lighting changes while nothing is happening. */
  #drift(px, settled) {
    // After a long calm, whatever still looks different (a shadow, a nudged
    // piece) is simply how the board looks now.
    if (settled) this.held.fill(0);
    for (let i = 0; i < POINTS * 3; i++) {
      const d = px[i] - this.ref[i];
      const p = (i / 3) | 0;
      if (!this.refOdd[p] && !this.held[p] && (settled || Math.abs(d) < 25)) this.ref[i] += 0.06 * d;
    }
  }

  /** Take the current picture as the new truth for the current position. */
  #adopt(frame) {
    const snapped = snapCorners(frame, cornersOf(this.H));
    if (snapped) {
      const unit = Math.hypot(snapped[1][0] - snapped[0][0], snapped[1][1] - snapped[0][1]) / 8;
      const now = cornersOf(this.H);
      if (snapped.every(([x, y], i) => Math.hypot(x - now[i][0], y - now[i][1]) < 0.3 * unit)) this.H = homographyFromCorners(snapped);
    }
    this.sight = new SightLines(this.H, ...this.size);
    this.sightH = this.H;
    const before = this.labels;
    this.labels = this.sight.labels(this.pos);
    const px = equalise(samplePoints(frame, this.H, new Float32Array(POINTS * 3)), this.ref);
    // The next move may already be on the board. Where the picture changed but
    // this move does not explain it, keep the old picture so it still stands out.
    const spread = Math.min(2.5, Math.max(1, this.noise / 14));
    const next = px.slice();
    this.held.fill(0);
    for (let i = 0; i < POINTS; i++) {
      const l = this.labels[i];
      this.refOdd[i] = 0;
      if (l === UNSURE) continue;
      const own = this.colors.of(l, px, i * 3);
      let other = 0;
      for (let k = 0; k < 4; k++) if (k !== l) other = Math.max(other, this.colors.of(k, px, i * 3));
      if (other < 2 * own) continue;
      if (this.refStale || (before && before[i] !== l)) { this.refOdd[i] = own < 0.15 ? 1 : 0; continue; }
      if (sameness(px, i * 3, this.ref, spread) < 1) {
        this.held[i] = 1;
        for (let c = 0; c < 3; c++) next[i * 3 + c] = this.ref[i * 3 + c];
      }
    }
    this.ref = next;
    this.quietSince = null;
    this.colors.learn(next, this.labels, 0.75, this.refOdd);
    this.aligner.setReference(frame, this.H);
    this.avg = null; this.vote = null; this.oddSince = null; this.refStale = this.fresh = false;
  }

  /** Accept a move the camera has just seen. */
  commit(frame, pos) {
    this.pos = Uint8Array.from(pos);
    this.#adopt(frame);
  }

  /** Search the whole picture again after the phone was knocked. */
  relocate(frame) {
    const found = detectBoard(frame);
    if (!found) return false;
    const now = cornersOf(this.H);
    let best = null;
    for (const start of [found.corners, [...found.corners].reverse()])
      for (let k = 0; k < 4; k++) {
        const c = rotateCorners(start, k);
        const d = c.reduce((s, [x, y], i) => s + Math.hypot(x - now[i][0], y - now[i][1]), 0);
        if (!best || d < best.d) best = { d, c };
      }
    const H = homographyFromCorners(best.c);
    if (!H) return false;
    this.H = H;
    this.sight = new SightLines(H, ...this.size);
    this.sightH = H;
    this.labels = this.sight.labels(this.pos);
    this.aligner.setReference(frame, H);
    this.refStale = true;
    this.avg = null; this.vote = null;
    return true;
  }
}
