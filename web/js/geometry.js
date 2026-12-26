// Plane geometry between the board and the camera picture.
//
// Board coordinates: x runs 0..8 from the a-file edge to the h-file edge,
// y runs 0..8 from white's edge to black's edge. One unit is one square.
// A homography H is a row-major array of 9 numbers mapping board -> pixels.

/** Solve A x = b in place by Gaussian elimination. Returns null if singular. */
export function solveLinear(A, b) {
  const n = b.length;
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-12) return null;
    [A[c], A[p]] = [A[p], A[c]];
    [b[c], b[p]] = [b[p], b[c]];
    for (let r = c + 1; r < n; r++) {
      const f = A[r][c] / A[c][c];
      if (!f) continue;
      for (let k = c; k < n; k++) A[r][k] -= f * A[c][k];
      b[r] -= f * b[c];
    }
  }
  const x = new Array(n);
  for (let r = n - 1; r >= 0; r--) {
    let s = b[r];
    for (let k = r + 1; k < n; k++) s -= A[r][k] * x[k];
    x[r] = s / A[r][r];
  }
  return x;
}

function normaliser(points) {
  let mx = 0, my = 0;
  for (const [x, y] of points) { mx += x; my += y; }
  mx /= points.length; my /= points.length;
  let d = 0;
  for (const [x, y] of points) d += Math.hypot(x - mx, y - my);
  const s = Math.SQRT2 / (d / points.length || 1);
  return { s, mx, my };
}

/** Least-squares homography taking each src point to its dst point (4 or more). */
export function fitHomography(src, dst, weights) {
  const a = normaliser(src), b = normaliser(dst);
  const M = Array.from({ length: 8 }, () => new Array(8).fill(0));
  const v = new Array(8).fill(0);
  const add = (row, rhs, w) => {
    for (let i = 0; i < 8; i++) {
      if (!row[i]) continue;
      for (let j = 0; j < 8; j++) M[i][j] += w * row[i] * row[j];
      v[i] += w * row[i] * rhs;
    }
  };
  for (let i = 0; i < src.length; i++) {
    const w = weights ? weights[i] : 1;
    const x = (src[i][0] - a.mx) * a.s, y = (src[i][1] - a.my) * a.s;
    const X = (dst[i][0] - b.mx) * b.s, Y = (dst[i][1] - b.my) * b.s;
    add([x, y, 1, 0, 0, 0, -x * X, -y * X], X, w);
    add([0, 0, 0, x, y, 1, -x * Y, -y * Y], Y, w);
  }
  const h = solveLinear(M, v);
  if (!h) return null;
  const N = [a.s, 0, -a.s * a.mx, 0, a.s, -a.s * a.my, 0, 0, 1];
  const D = [1 / b.s, 0, b.mx, 0, 1 / b.s, b.my, 0, 0, 1];
  return scaleH(mul(D, mul([...h, 1], N)));
}

export function mul(A, B) {
  const C = new Array(9);
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++)
      C[r * 3 + c] = A[r * 3] * B[c] + A[r * 3 + 1] * B[3 + c] + A[r * 3 + 2] * B[6 + c];
  return C;
}

export function invert(H) {
  const [a, b, c, d, e, f, g, h, i] = H;
  const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-15) return null;
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d]
    .map((v) => v / det);
}

function scaleH(H) {
  const s = H[8] || 1;
  return H.map((v) => v / s);
}

export function project(H, x, y) {
  const w = H[6] * x + H[7] * y + H[8];
  return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
}

/** Homography from the four board corners in pixels: a1, h1, h8, a8. */
export function homographyFromCorners(corners) {
  return fitHomography([[0, 0], [8, 0], [8, 8], [0, 8]], corners);
}

export function cornersOf(H) {
  return [project(H, 0, 0), project(H, 8, 0), project(H, 8, 8), project(H, 0, 8)];
}

/** Turn the board a quarter turn: the old h1 corner becomes the new a1. */
export function rotateCorners(corners, quarterTurns = 1) {
  const k = ((quarterTurns % 4) + 4) % 4;
  return corners.map((_, i) => corners[(i + k) % 4]);
}

/** True for a convex quadrilateral of usable size. */
export function isUsableQuad(corners, minArea = 1) {
  let sign = 0, area = 0;
  for (let i = 0; i < 4; i++) {
    const [ax, ay] = corners[i], [bx, by] = corners[(i + 1) % 4], [cx, cy] = corners[(i + 2) % 4];
    const cross = (bx - ax) * (cy - by) - (by - ay) * (cx - bx);
    if (!Number.isFinite(cross) || Math.abs(cross) < 1e-6) return false;
    if (sign && Math.sign(cross) !== sign) return false;
    sign = Math.sign(cross);
    area += ax * by - bx * ay;
  }
  return Math.abs(area) / 2 >= minArea;
}

/**
 * Where the camera is, in board units, from the homography alone. Assumes
 * square pixels and a centred lens. When the camera looks straight down the
 * focal length cannot be recovered, so a typical phone lens is assumed.
 */
export function cameraPosition(H, width, height) {
  const cx = width / 2, cy = height / 2, long = Math.max(width, height);
  // Columns of H with the principal point moved to the origin.
  const col = (k) => [H[k] - cx * H[6 + k], H[3 + k] - cy * H[6 + k], H[6 + k]];
  const h1 = col(0), h2 = col(1), h3 = col(2);
  const p1 = h1[0] * h2[0] + h1[1] * h2[1], q1 = h1[2] * h2[2];
  const p2 = h1[0] ** 2 + h1[1] ** 2 - h2[0] ** 2 - h2[1] ** 2, q2 = h1[2] ** 2 - h2[2] ** 2;
  const typical = 0.85 * long;
  // Weak prior on the typical focal length keeps near-overhead views stable.
  const scale = (h1[0] ** 2 + h1[1] ** 2 + h2[0] ** 2 + h2[1] ** 2) / 2;
  const prior = (0.02 * scale) ** 2;
  const u = (prior / typical ** 2 - (p1 * q1 + p2 * q2)) / (prior + p1 * p1 + p2 * p2);
  let f = u > 0 ? 1 / Math.sqrt(u) : typical;
  f = Math.min(1.8 * long, Math.max(0.5 * long, f));
  const k = (h) => [h[0] / f, h[1] / f, h[2]];
  let r1 = k(h1), r2 = k(h2), t = k(h3);
  const len = (a) => Math.hypot(a[0], a[1], a[2]);
  let lambda = (len(r1) + len(r2)) / 2;
  if (t[2] < 0) lambda = -lambda;
  r1 = r1.map((v) => v / lambda); r2 = r2.map((v) => v / lambda); t = t.map((v) => v / lambda);
  const r3 = [r1[1] * r2[2] - r1[2] * r2[1], r1[2] * r2[0] - r1[0] * r2[2], r1[0] * r2[1] - r1[1] * r2[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  return { x: -dot(r1, t), y: -dot(r2, t), z: Math.max(0.5, Math.abs(dot(r3, t))), f };
}
