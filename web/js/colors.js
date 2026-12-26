// Learned colours of this particular set, board and lighting.

const NL = 24, NC = 16, BINS = NL * NC * NC;
const SL = 9, SC = 7;                                     // expected camera noise
const PEAK = (BINS * (256 / NL) * 12 * 12) / (Math.pow(2 * Math.PI, 1.5) * SL * SC * SC);

function bin(r, g, b) {
  const L = (r + g + b) / 3, a = r - g, c = (r + g) / 2 - b;
  const i = Math.min(NL - 1, Math.max(0, (L * NL) / 256 | 0));
  const j = Math.min(NC - 1, Math.max(0, Math.floor(a / 12 + NC / 2)));
  const k = Math.min(NC - 1, Math.max(0, Math.floor(c / 12 + NC / 2)));
  return (i * NC + j) * NC + k;
}

/** How likely two readings are the same thing seen twice, relative to chance. */
export function sameness(px, i, ref, spread = 1) {
  const r = px[i] - ref[i], g = px[i + 1] - ref[i + 1], b = px[i + 2] - ref[i + 2];
  const L = (r + g + b) / 3 / (SL * spread), a = (r - g) / (SC * spread), c = ((r + g) / 2 - b) / (SC * spread);
  return (PEAK / (spread * spread * spread)) * Math.exp(-0.5 * (L * L + a * a + c * c));
}

export class ColorModel {
  constructor() {
    this.counts = Array.from({ length: 4 }, () => new Float32Array(BINS));
    this.density = Array.from({ length: 4 }, () => new Float32Array(BINS).fill(1));
  }

  /** Add the points of one picture under known labels; older ones fade. */
  learn(px, labels, keep = 0.7, skip = null) {
    for (let l = 0; l < 4; l++) for (let b = 0; b < BINS; b++) this.counts[l][b] *= keep;
    for (let i = 0; i < labels.length; i++)
      if (labels[i] < 4 && (!skip || !skip[i])) this.counts[labels[i]][bin(px[i * 3], px[i * 3 + 1], px[i * 3 + 2])]++;
    for (let l = 0; l < 4; l++) this.density[l] = smooth(this.counts[l]);
  }

  /** Density of a reading under a label, relative to chance (1 = no evidence). */
  of(label, px, i) {
    return this.density[label][bin(px[i], px[i + 1], px[i + 2])];
  }
}

function smooth(src) {
  let a = src;
  for (const [stride, n, wrap] of [[NC * NC, NL], [NC, NC], [1, NC]].map(([s, n]) => [s, n, s * n])) {
    const b = new Float32Array(BINS);
    for (let i = 0; i < BINS; i++) {
      const at = Math.floor((i % wrap) / stride);
      b[i] = 0.5 * a[i] + 0.25 * (at > 0 ? a[i - stride] : a[i]) + 0.25 * (at < n - 1 ? a[i + stride] : a[i]);
    }
    a = b;
  }
  let total = 0;
  for (let i = 0; i < BINS; i++) total += a[i];
  if (total > 0) for (let i = 0; i < BINS; i++) a[i] = (a[i] / total) * BINS;
  return a;
}
