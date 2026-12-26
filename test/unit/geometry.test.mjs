import test from 'node:test';
import assert from 'node:assert/strict';
import { homographyFromCorners, project, invert, mul, cameraPosition, rotateCorners, isUsableQuad } from '../../web/js/geometry.js';

const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} should be within ${tol} of ${b}`);

/** Project the board with a known camera, to compare with what we recover. */
function photograph({ x, y, z, f, w, h, lookX = 4, lookY = 4 }) {
  const fwd = [lookX - x, lookY - y, -z], n = Math.hypot(...fwd); fwd.forEach((v, i) => { fwd[i] = v / n; });
  const right = [fwd[1], -fwd[0], 0], rn = Math.hypot(...right); right.forEach((v, i) => { right[i] = v / rn; });
  const down = [fwd[1] * right[2] - fwd[2] * right[1], fwd[2] * right[0] - fwd[0] * right[2], fwd[0] * right[1] - fwd[1] * right[0]];
  return (px, py) => {
    const d = [px - x, py - y, -z], dot = (a) => a[0] * d[0] + a[1] * d[1] + a[2] * d[2];
    return [w / 2 + (f * dot(right)) / dot(fwd), h / 2 + (f * dot(down)) / dot(fwd)];
  };
}

test('a homography takes the board corners to the picture and back', () => {
  const corners = [[100, 500], [700, 480], [560, 150], [230, 160]], H = homographyFromCorners(corners);
  [[0, 0], [8, 0], [8, 8], [0, 8]].forEach(([x, y], i) => {
    const p = project(H, x, y);
    near(p[0], corners[i][0], 1e-6, 'x'); near(p[1], corners[i][1], 1e-6, 'y');
  });
  const I = mul(H, invert(H)).map((v, _, a) => v / a[8]);
  [1, 0, 0, 0, 1, 0, 0, 0, 1].forEach((v, i) => near(I[i], v, 1e-9, `identity ${i}`));
});

test('the camera position is recovered from the picture of the board', () => {
  for (const cam of [{ x: 4, y: -6, z: 9 }, { x: 13, y: 1, z: 8 }, { x: 4, y: 14, z: 7 }]) {
    const shoot = photograph({ ...cam, f: 700, w: 800, h: 600 });
    const H = homographyFromCorners([shoot(0, 0), shoot(8, 0), shoot(8, 8), shoot(0, 8)]);
    const got = cameraPosition(H, 800, 600);
    near(got.x, cam.x, 0.4, 'x'); near(got.y, cam.y, 0.4, 'y'); near(got.z, cam.z, 0.5, 'height'); near(got.f, 700, 40, 'focal length');
  }
});

test('turning the board moves a1 round the corners', () => {
  const c = [[0, 0], [1, 0], [1, 1], [0, 1]];
  assert.deepEqual(rotateCorners(c, 1)[0], [1, 0]);
  assert.deepEqual(rotateCorners(c, 4), c);
  assert.deepEqual(rotateCorners(rotateCorners(c, 1), -1), c);
});

test('crossed or tiny corner sets are refused', () => {
  assert.ok(isUsableQuad([[0, 0], [100, 0], [100, 100], [0, 100]], 100));
  assert.ok(!isUsableQuad([[0, 0], [100, 100], [100, 0], [0, 100]], 100));
  assert.ok(!isUsableQuad([[0, 0], [3, 0], [3, 3], [0, 3]], 100));
});
