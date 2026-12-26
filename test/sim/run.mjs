// npm run sim [-- names]   Plays each scenario and prints how many moves were read.
// PLIES=60 plays longer games (default 24), SEED=n varies placement and noise.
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
  dim: [{ elevation: 54, set: 'wood', noise: 14, blur: 1.2, dimmer: 0.4 }, 'evergreen'],
  tiny: [{ elevation: 52, set: 'vinyl', width: 480, height: 360, distance: 17, noise: 7 }, 'fischer'],
  sloppy: [{ elevation: 48, set: 'redebony', offCentre: 0.19, azimuth: 25, distance: 14 }, 'evergreen'],
  bigset: [{ elevation: 45, set: 'plastic', scale: 1.2, distance: 14 }, 'fischer'],
  smallset: [{ elevation: 60, set: 'vinyl', scale: 0.75 }, 'evergreen'],
  grazing: [{ elevation: 29, set: 'redebony', distance: 15 }, 'opera'],
  shaky: [{ elevation: 55, set: 'vinyl', wobble: 3 }, 'opera'],
  sidelamp: [{ elevation: 55, set: 'plastic', light: [-9, 4, 1], exposure: 0.2 }, 'fischer'],
  rare2: [{ elevation: 64, set: 'wood', azimuth: -20, offCentre: 0.12 }, 'random8'],
};

const HABITS = {
  'habits/usual': { elevation: 55, set: 'vinyl' },
  'habits/wood': { elevation: 47, set: 'wood', azimuth: 25, warm: 1, distance: 14 },
  'habits/side': { elevation: 60, set: 'plastic', azimuth: 90 },
};

const pick = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const shots = process.env.SHOTS;
const { server, port } = await serve();
const names = Object.keys(SCENARIOS).filter((n) => !pick.length || pick.includes(n));
// Longest first, each worker in its own browser, so the cores stay busy.
const chosen = (n) => !pick.length || pick.includes(n) || pick.includes(n.split('/')[0]);
const habits = Object.keys(HABITS).filter(chosen);
const queue = names.map((n) => [n, game(SCENARIOS[n][1]).slice(0, +process.env.PLIES || 24)]).sort((a, b) => a[1].length - b[1].length);
let right = 0, wrong = 0, missed = 0, late = 0, fixes = 0, tidy = 0, odd = 0;
await Promise.all(Array.from({ length: Math.min(+process.env.WORKERS || 4, names.length + habits.length) }, async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(`http://127.0.0.1:${port}/test/sim/index.html`);
  await page.waitForFunction('window.ready');
  while (habits.length) {
    const name = habits.pop();
    for (const h of await page.evaluate((o) => window.playHabits(o), { width: 640, height: 480, seed: 11, ...HABITS[name] })) {
      h.ok ? tidy++ : odd++;
      console.log(`${name}: ${h.ok ? 'ok  ' : 'FAIL'} ${h.name}${h.ok ? '' : ` | wanted "${h.want}" got "${h.got}" (${h.states})`}`);
    }
  }
  while (queue.length) {
    const [name, moves] = queue.pop(), [opts] = SCENARIOS[name];
    const r = await page.evaluate(([o, m, s]) => window.playGame(o, m, { snapshotEvery: s, trace: !!s }), [{ width: 640, height: 480, seed: +process.env.SEED || 7, ...opts }, moves, shots ? 12 : 0]);
    const mean = r.delays.reduce((a, b) => a + b, 0) / (r.delays.length || 1);
    console.log(`${name.padEnd(10)} ${String(r.right).padStart(3)}/${r.plies} read, ${r.wrong.length} wrong, ${r.missed.length} missed (${r.late} caught up) | board ${r.found ? 'found' : 'NOT found'} (${r.cornerError?.toFixed(1)}px, fit ${r.fit?.toFixed(2)}) | ${mean.toFixed(2)}s after the hand leaves | drift ${r.drift.toFixed(1)}px | ${r.cost.toFixed(0)}ms/frame${r.error ? ' | ' + r.error : ''}`);
    for (const w of r.wrong) console.log('   wrong ', JSON.stringify(w));
    for (const w of r.missed.slice(0, 6)) console.log('   missed', JSON.stringify(w));
    if (shots) r.shots.forEach((s, i) => fs.writeFileSync(`${shots}/${name}-${i}.jpg`, Buffer.from(s.split(',')[1], 'base64')));
    if (shots) fs.writeFileSync(`${shots}/${name}.json`, JSON.stringify(r.trace));
    right += r.right; wrong += r.wrong.length; missed += r.missed.length; late += r.late; fixes += r.fixes || 0;
  }
  await browser.close();
}));
if (tidy + odd) console.log(`\nhabits: ${tidy} of ${tidy + odd} handled`);
if (right + wrong + missed) console.log(`\ntotal: ${right} read, ${wrong} wrong, ${missed} missed of ${right + wrong + missed}; ${late} misses caught up a move later, ${fixes} needed a correction by hand`);
server.close();
process.exitCode = wrong || odd ? 1 : 0;
