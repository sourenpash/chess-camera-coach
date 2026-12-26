// Plays a game through the real app: the simulated player does whatever the
// app says, the opponent plays at random. PLIES and SIDE can be set.
import { createRequire } from 'node:module';
import { serve } from '../serve.mjs';
import { Chess } from '../../web/vendor/chess.js';
import { rng } from '../sim/random.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const SHOTS = process.env.SHOTS, PLIES = +process.env.PLIES || 12, SIDE = process.env.SIDE || 'w';
const scene = JSON.parse(process.env.SCENE || '{}');
if (SIDE === 'b') scene.azimuth = 180;

const { server, port } = await serve();
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const land = process.env.LANDSCAPE;
if (land) Object.assign(scene, { width: 640, height: 480, fov: 48, distance: 13 });
const page = await browser.newPage({ viewport: land ? { width: 844, height: 390 } : { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('response', (r) => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
const shot = (name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png` });

await page.goto(`http://127.0.0.1:${port}/web/`);
await page.evaluate(async (hash) => {
  const f = Object.assign(document.createElement('iframe'), { src: `/test/e2e/table.html#${hash}`, id: 'cam' });
  f.style.cssText = 'position:fixed;left:-2000px;width:800px;height:800px';
  document.body.append(f);
  await new Promise((r) => { const t = setInterval(() => { if (f.contentWindow.ready) { clearInterval(t); r(); } }, 50); });
  navigator.mediaDevices.getUserMedia = async () => f.contentWindow.stream();
}, encodeURIComponent(JSON.stringify(scene)));
const cam = page.frame({ url: /table\.html/ });
const real = new Chess(), rand = rng(+process.env.SEED || 5);
await cam.evaluate((f) => window.setPosition(f), real.fen());
await page.waitForTimeout(300); await shot('1-home');
if (SIDE === 'b') await page.getByRole('radio', { name: 'Black' }).check();
await page.getByRole('button', { name: 'Open camera' }).click();
await page.waitForFunction(() => !document.getElementById('start').disabled, null, { timeout: 20000 });
await shot('2-found');
await page.getByRole('button', { name: 'Start', exact: true }).click();

const shown = () => page.evaluate(() => JSON.parse(localStorage.getItem('chess-camera-coach')).moves.join(' '));
let slowest = 0, advice = [];
for (let n = 0; n < PLIES && !real.isGameOver(); n++) {
  let id;
  const t0 = Date.now();
  if (real.turn() === SIDE) {
    await page.waitForFunction(() => document.getElementById('move').dataset.advice, null, { timeout: 15000 });
    advice.push(Date.now() - t0);
    await page.waitForTimeout(700);
    if (n < 9 || n % 10 === 0) await shot(`3-ply${String(n).padStart(2, '0')}`);
    id = await page.evaluate(() => document.getElementById('move').dataset.advice);
  } else {
    const ms = real.moves({ verbose: true }).filter((m) => !m.promotion || m.promotion === 'q');
    id = ms[Math.floor(rand() * ms.length)].lan;
    if (n === 1 || n === 2) await shot('4-theirs');
  }
  const m = real.move({ from: id.slice(0, 2), to: id.slice(2, 4), promotion: id[4] });
  await cam.evaluate((x) => window.movePiece(x), { ...m });
  const want = real.history({ verbose: true }).map((x) => x.lan).join(' '), t1 = Date.now();
  try {
    await page.waitForFunction((w) => JSON.parse(localStorage.getItem('chess-camera-coach')).moves.join(' ') === w, want, { timeout: 12000 });
  } catch {
    console.log(`ply ${n} ${m.san}: app has "${(await shown()).split(' ').slice(-2).join(' ')}", status "${await page.textContent('#status')}"`);
    await shot('error'); process.exitCode = 1; break;
  }
  slowest = Math.max(slowest, Date.now() - t1);
}
await page.waitForTimeout(500); await shot('5-end');
console.log(`${real.history().length} plies followed. ${real.pgn({ newline: ' ' }).replace(/\[.*?\]\s*/g, '')}`);
console.log(`result on screen: "${await page.textContent('#move')}"; slowest read ${slowest}ms; advice after ${Math.round(advice.reduce((a, b) => a + b, 0) / advice.length)}ms on average`);
if (errors.length) { console.log('errors:', [...new Set(errors)].slice(0, 5)); process.exitCode = 1; }
await browser.close(); server.close();
