// npm run sim [-- name]   Plays every scenario and prints how many moves were read.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { serve } from '../serve.mjs';
import { game } from './games.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const SCENARIOS = {
  overhead: [{ elevation: 84, set: 'vinyl' }, 'opera'],
  usual: [{ elevation: 55, set: 'vinyl', light: [-5, 8, 2] }, 'evergreen'],
  side: [{ elevation: 50, azimuth: 90, set: 'plastic', distance: 14 }, 'opera'],
  corner: [{ elevation: 48, azimuth: 35, set: 'redebony', distance: 14.5, warm: 1 }, 'evergreen'],
  low: [{ elevation: 38, set: 'plastic', distance: 14 }, 'opera'],
  wood: [{ elevation: 60, set: 'wood', warm: 1, lamp: [-5, 5, -3] }, 'fischer'],
  black: [{ elevation: 52, azimuth: 180, set: 'vinyl', scale: 0.88 }, 'fischer'],
  handheld: [{ elevation: 58, set: 'vinyl', wobble: 1 }, 'evergreen'],
  knocked: [{ elevation: 58, set: 'redebony', bumpAt: 11, bump: { az: 4, el: -3, x: 0.6, y: 0.4 } }, 'opera'],
  exposure: [{ elevation: 62, set: 'plastic', exposure: 0.25, noise: 8, scale: 1.08 }, 'evergreen'],
  rare1: [{ elevation: 56, set: 'vinyl', azimuth: 12 }, 'random3'],
  rare2: [{ elevation: 64, set: 'wood', azimuth: -20, offCentre: 0.12 }, 'random8'],
};

const pick = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const shots = process.env.SHOTS;
const { server, port } = await serve();
const names = Object.keys(SCENARIOS).filter((n) => !pick.length || pick.includes(n));
// Longest first, each worker in its own browser, so the cores stay busy.
const queue = names.map((n) => [n, game(SCENARIOS[n][1]).slice(0, +process.env.PLIES || 60)]).sort((a, b) => a[1].length - b[1].length);
let right = 0, wrong = 0, missed = 0;
await Promise.all(Array.from({ length: Math.min(+process.env.WORKERS || 4, names.length) }, async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(`http://127.0.0.1:${port}/test/sim/index.html`);
  await page.waitForFunction('window.ready');
  while (queue.length) {
    const [name, moves] = queue.pop(), [opts] = SCENARIOS[name];
    const r = await page.evaluate(([o, m, s]) => window.playGame(o, m, { snapshotEvery: s, trace: !!s }), [{ seed: +process.env.SEED || 7, ...opts }, moves, shots ? 12 : 0]);
    const mean = r.delays.reduce((a, b) => a + b, 0) / (r.delays.length || 1);
    console.log(`${name.padEnd(10)} ${String(r.right).padStart(3)}/${r.plies} read, ${r.wrong.length} wrong, ${r.missed.length} missed | board ${r.found ? 'found' : 'NOT found'} (${r.cornerError?.toFixed(1)}px, fit ${r.fit?.toFixed(2)}) | ${mean.toFixed(2)}s after the hand leaves | drift ${r.drift.toFixed(1)}px | ${r.cost.toFixed(0)}ms/frame${r.error ? ' | ' + r.error : ''}`);
    for (const w of r.wrong) console.log('   wrong ', JSON.stringify(w));
    for (const w of r.missed.slice(0, 6)) console.log('   missed', JSON.stringify(w));
    if (shots) r.shots.forEach((s, i) => fs.writeFileSync(`${shots}/${name}-${i}.jpg`, Buffer.from(s.split(',')[1], 'base64')));
    if (shots) fs.writeFileSync(`${shots}/${name}.json`, JSON.stringify(r.trace));
    right += r.right; wrong += r.wrong.length; missed += r.missed.length;
  }
  await browser.close();
}));
console.log(`\ntotal: ${right} read, ${wrong} wrong, ${missed} missed of ${right + wrong + missed}`);
server.close();
process.exitCode = wrong ? 1 : 0;
