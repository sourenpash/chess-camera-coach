import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { detectBoard } from '../../web/js/detect.js';
import { homographyFromCorners, invert, project } from '../../web/js/geometry.js';
import { SightLines, OWN, PX, PY, WHITE, BLACK, LIGHT, DARK, UNSURE } from '../../web/js/view.js';
import { START_FEN, placementFromFen, squareIndex } from '../../web/js/pieces.js';

function drawBoard(corners, { dim = 1, noise = 0 } = {}) {
  const H = invert(homographyFromCorners(corners)), frame = { width: 800, height: 600, data: new Uint8ClampedArray(800 * 600 * 4) };
  let s = 1;
  for (let y = 0; y < 600; y++) for (let x = 0; x < 800; x++) {
    const [u, v] = project(H, x, y), on = u > 0 && u < 8 && v > 0 && v < 8;
    s = (s * 48271) % 2147483647;
    const c = (on ? ((Math.floor(u) + Math.floor(v)) % 2 ? 225 : 70) : 140) * dim + ((s / 2147483647) * 2 - 1) * noise;
    frame.data.set([c, c, c, 255], (y * 800 + x) * 4);
  }
  return frame;
}
const error = (corners, found) => Math.max(...corners.map((c) => Math.min(...found.corners.map((f) => Math.hypot(c[0] - f[0], c[1] - f[1])))));

test('a board is found from different angles, in noise and in dim light', () => {
  for (const [corners, opts] of [
    [[[180, 480], [620, 470], [540, 160], [250, 165]], {}],
    [[[400, 560], [700, 300], [400, 60], [110, 310]], {}],
    [[[150, 520], [650, 520], [640, 60], [160, 60]], { noise: 25 }],
    [[[180, 480], [620, 470], [540, 160], [250, 165]], { dim: 0.25, noise: 5 }],
  ]) {
    const found = detectBoard(drawBoard(corners, opts));
    assert.ok(found, `nothing found at ${JSON.stringify(corners)}`);
    assert.ok(error(corners, found) < 4, `off by ${error(corners, found).toFixed(1)}px`);
  }
});

test('nothing is found where there is no board', () => {
  const frame = { width: 640, height: 480, data: new Uint8ClampedArray(640 * 480 * 4).fill(128) };
  assert.equal(detectBoard(frame), null);
  for (let y = 0; y < 480; y++) for (let x = 0; x < 640; x++) { const c = (Math.sin(x / 9) + Math.sin(y / 31)) * 50 + 120; frame.data.set([c, c, c, 255], (y * 640 + x) * 4); }
  assert.equal(detectBoard(frame), null);
});

test('pieces hide the squares behind them, as seen from the phone', () => {
  // Camera on white's side, looking across the board at about 45 degrees.
  const H = homographyFromCorners([[150, 520], [650, 520], [545, 215], [255, 215]]), sight = new SightLines(H, 800, 600);
  assert.ok(sight.camera.y < 0, 'the camera is on white’s side');
  const pos = new Uint8Array(64), at = (sq) => Array.from(sight.labels(pos)).filter((_, i) => OWN[i] === squareIndex(sq));
  assert.ok(at('e4').every((l) => l === LIGHT) && at('d4').every((l) => l === DARK), 'an empty board shows its squares');
  pos[squareIndex('e4')] = 6;                                   // a white king
  assert.ok(at('e4').filter((l) => l === WHITE).length >= 8, 'the king shows on its own square');
  assert.ok(at('e5').includes(WHITE), 'and hides part of the square behind');
  assert.ok(!at('e3').includes(WHITE), 'but not the square in front');
  pos[squareIndex('e4')] = 7;                                   // a black pawn is shorter
  assert.ok(at('e5').filter((l) => l === BLACK).length < 6);
});

test('points outside the picture are never relied on', () => {
  const sight = new SightLines(homographyFromCorners([[-120, 520], [650, 520], [545, 215], [255, 215]]), 800, 600);
  const labels = sight.labels(placementFromFen(START_FEN));
  const hidden = labels.findIndex((_, i) => OWN[i] === 0 && PX[i] < 0.5 && PY[i] < 0.5);
  assert.equal(labels[hidden], UNSURE);
});

test('the offline copy lists every file the app uses', () => {
  const root = new URL('../../web/', import.meta.url), sw = fs.readFileSync(new URL('sw.js', root), 'utf8');
  for (const f of fs.readdirSync(new URL('js/', root))) assert.ok(sw.includes(`'${f.replace('.js', '')}'`), `sw.js is missing ${f}`);
});
