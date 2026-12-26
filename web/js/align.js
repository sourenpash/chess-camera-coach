// Keeps the board locked when the phone shifts a little.
//
// Compares a small flattened picture of the board with the one stored at the
// last known position and nudges the homography until they line up again.

import { mul, invert, solveLinear } from './geometry.js';

const CELL = 16, PAD = 0.5, SIDE = Math.round((8 + 2 * PAD) * CELL);

function flatten(frame, H) {
  const { data, width: W, height: Ht } = frame;
  const out = new Float32Array(SIDE * SIDE);
  for (let v = 0; v < SIDE; v++)
    for (let u = 0; u < SIDE; u++) {
      const x = (u + 0.5) / CELL - PAD, y = (v + 0.5) / CELL - PAD;
      const w = H[6] * x + H[7] * y + H[8];
      const px = (H[0] * x + H[1] * y + H[2]) / w, py = (H[3] * x + H[4] * y + H[5]) / w;
      if (!(px >= 0 && py >= 0 && px < W - 1 && py < Ht - 1)) { out[v * SIDE + u] = NaN; continue; }
      const ix = px | 0, iy = py | 0, fx = px - ix, fy = py - iy, p = (iy * W + ix) * 4, q = p + W * 4;
      const lum = (k) => data[k] * 0.3 + data[k + 1] * 0.59 + data[k + 2] * 0.11;
      out[v * SIDE + u] = (lum(p) * (1 - fx) + lum(p + 4) * fx) * (1 - fy) + (lum(q) * (1 - fx) + lum(q + 4) * fx) * fy;
    }
  return out;
}

function halve(a, n) {
  const m = n >> 1, b = new Float32Array(m * m);
  for (let y = 0; y < m; y++)
    for (let x = 0; x < m; x++) {
      const i = 2 * y * n + 2 * x;
      b[y * m + x] = (a[i] + a[i + 1] + a[i + n] + a[i + n + 1]) / 4;
    }
  return b;
}

const pyramid = (img) => { const one = halve(img, SIDE), two = halve(one, SIDE >> 1); return [two, one, img]; };

function median(values) {
  values.sort();
  return values[values.length >> 1];
}

export class Aligner {
  constructor(frame, H) { this.setReference(frame, H); }

  setReference(frame, H) {
    this.levels = pyramid(flatten(frame, H)).map((img, k) => {
      const n = SIDE >> (2 - k), cell = CELL >> (2 - k);
      const J = new Float32Array(n * n * 8), ok = new Uint8Array(n * n);
      for (let v = 1; v < n - 1; v++)
        for (let u = 1; u < n - 1; u++) {
          const i = v * n + u;
          const gx = ((img[i + 1] - img[i - 1]) / 2) * cell, gy = ((img[i + n] - img[i - n]) / 2) * cell;
          if (!Number.isFinite(gx + gy + img[i])) continue;
          ok[i] = 1;
          // Centred coordinates keep the eight unknowns on a similar scale.
          const x = (u + 0.5) / cell - PAD - 4, y = (v + 0.5) / cell - PAD - 4;
          const xg = x * gx + y * gy;
          J.set([gx * x, gx * y, gx, gy * x, gy * y, gy, -x * xg / 4, -y * xg / 4], i * 8);
        }
      return { img, n, J, ok };
    });
  }

  /** One robust comparison at a pyramid level: how well does the picture fit? */
  #compare(level, cur) {
    const { img, n, ok } = level;
    const diffs = [], ratios = [];
    for (let i = 0; i < n * n; i += 3) if (ok[i] && Number.isFinite(cur[i])) ratios.push((cur[i] + 10) / (img[i] + 10));
    if (ratios.length < 200) return null;
    const gain = median(Float32Array.from(ratios));
    const res = new Float32Array(n * n).fill(NaN);
    for (let i = 0; i < n * n; i++) if (ok[i] && Number.isFinite(cur[i])) {
      res[i] = (cur[i] + 10) / gain - 10 - img[i];
      if (i % 3 === 0) diffs.push(Math.abs(res[i]));
    }
    const spread = median(Float32Array.from(diffs));
    return { res, spread };
  }

  /** Returns { H, spread, shift }: the corrected homography and fit quality. */
  align(frame, H0) {
    let H = H0;
    const start = this.#compare(this.levels[2], flatten(frame, H0));
    if (!start) return { H: H0, spread: 99, shift: 0 };
    let last = start.spread;
    for (let k = 0; k < 3; k++) {
      const level = this.levels[k];
      for (let it = 0; it < (k === 2 ? 4 : 6); it++) {
        const cur = pyramid(flatten(frame, H))[k];
        const cmp = this.#compare(level, cur);
        if (!cmp) return { H: H0, spread: start.spread, shift: 0 };
        const cut = Math.max(12, 4.5 * cmp.spread);
        const A = Array.from({ length: 8 }, () => new Array(8).fill(0)), b = new Array(8).fill(0);
        const { J, n } = level;
        for (let i = 0; i < n * n; i++) {
          const e = cmp.res[i];
          if (!(Math.abs(e) < cut)) continue;
          const w = (1 - (e / cut) ** 2) ** 2, o = i * 8;
          for (let p = 0; p < 8; p++) {
            const jp = w * J[o + p];
            b[p] += jp * e;
            for (let q = p; q < 8; q++) A[p][q] += jp * J[o + q];
          }
        }
        for (let p = 0; p < 8; p++) { for (let q = 0; q < p; q++) A[p][q] = A[q][p]; A[p][p] *= 1.001; A[p][p] += 1; }
        const d = solveLinear(A, b);
        if (!d) break;
        // The warp that explains the difference, undone.
        const W = [1 + d[0], d[1], d[2], d[3], 1 + d[4], d[5], d[6] / 4, d[7] / 4, 1];
        const C = [1, 0, 4, 0, 1, 4, 0, 0, 1], Ci = [1, 0, -4, 0, 1, -4, 0, 0, 1];
        const back = invert(mul(C, mul(W, Ci)));
        if (!back) break;
        H = mul(H, back);
        const s = H[8]; H = H.map((v) => v / s);
        if (Math.abs(d[2]) + Math.abs(d[5]) + 4 * (Math.abs(d[0]) + Math.abs(d[1]) + Math.abs(d[3]) + Math.abs(d[4])) < 0.004) break;
      }
    }
    const end = this.#compare(this.levels[2], flatten(frame, H));
    last = end ? end.spread : 99;
    let shift = 0;
    const inv = invert(H0);
    if (!inv || !H.every(Number.isFinite)) return { H: H0, spread: start.spread, shift: 0 };
    const M = mul(inv, H);
    for (const [x, y] of [[0, 0], [8, 0], [8, 8], [0, 8]]) {
      const w = M[6] * x + M[7] * y + M[8];
      shift = Math.max(shift, Math.hypot((M[0] * x + M[1] * y + M[2]) / w - x, (M[3] * x + M[4] * y + M[5]) / w - y));
    }
    if (last > start.spread * 0.97 || shift > 2.5 || !Number.isFinite(shift)) return { H: H0, spread: start.spread, shift: 0 };
    return { H, spread: last, shift };
  }
}
