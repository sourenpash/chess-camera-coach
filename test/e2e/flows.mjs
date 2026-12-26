// Walks through the less common paths of the app: corrections, undo, set-up
// positions, a covered board, a knocked phone, losing the camera, turning the
// phone, and coming back to a saved game.
import { createRequire } from 'node:module';
import { serve } from '../serve.mjs';
import { Chess } from '../../web/vendor/chess.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const SHOTS = process.env.SHOTS;
const { server, port } = await serve();
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
let failed = 0;
const ok = (name, pass, note = '') => { console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${pass ? '' : ` | ${note}`}`); if (!pass) failed++; };

async function open({ scene = {}, fen = new Chess().fen(), storage = null } = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  page.on('pageerror', (e) => ok(`no script errors (${e.message})`, false));
  if (storage) await page.addInitScript((s) => localStorage.setItem('chess-camera-coach', s), storage);
  await page.goto(`http://127.0.0.1:${port}/web/`);
  await page.evaluate(async (hash) => {
    const f = Object.assign(document.createElement('iframe'), { src: `/test/e2e/table.html#${hash}` });
    f.style.cssText = 'position:fixed;left:-2000px;width:800px;height:800px';
    document.body.append(f);
    await new Promise((r) => { const t = setInterval(() => { if (f.contentWindow.ready) { clearInterval(t); r(); } }, 50); });
    navigator.mediaDevices.getUserMedia = async () => f.contentWindow.stream();
  }, encodeURIComponent(JSON.stringify(scene)));
  const cam = page.frame({ url: /table\.html/ });
  await cam.evaluate((f) => window.setPosition(f), fen);
  const real = new Chess(fen);
  const t = {
    page, cam, real, context,
    click: (name, exact = true) => page.getByRole('button', { name, exact }).click(),
    text: (id) => page.textContent(id),
    moves: () => page.evaluate(() => JSON.parse(localStorage.getItem('chess-camera-coach')).moves.join(' ')),
    move: async (san) => { const m = real.move(san); await cam.evaluate((x) => window.movePiece(x), { ...m }); },
    until: (fn, arg, timeout = 12000) => page.waitForFunction(fn, arg, { timeout }).then(() => true, () => false),
    saw: (list) => t.until((w) => JSON.parse(localStorage.getItem('chess-camera-coach')).moves.join(' ') === w, list),
    found: () => t.until(() => !document.getElementById('start').disabled, null, 20000),
    shot: (name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png` }),
    begin: async () => { await t.click('Open camera'); const f = await t.found(); await t.click('Start'); return f; },
  };
  return t;
}
const tap = (t, sq) => t.page.locator(`#big-board [data-sq=${sq}]`).click();

const flows = {
  async corrections() {
    const t = await open();
    ok('board is found', await t.begin());
    await t.move('e4');
    ok('first move is read', await t.saw('e2e4'));
    await t.click('Undo');
    await t.page.waitForTimeout(1500);
    ok('an undone move is not read straight back', (await t.moves()) === '');
    // Put it back on the board, then play something else.
    await t.cam.evaluate((f) => window.setPosition(f), new Chess().fen()); t.real.reset();
    await t.page.waitForTimeout(1800);
    await t.move('d4');
    ok('play goes on after an undo', await t.saw('d2d4'));
    await t.click('Fix board'); await t.page.waitForTimeout(200);
    await tap(t, 'g8'); await t.shot('sheet');
    // The player enters a reply by hand while the board shows it too.
    const m = t.real.move('Nf6'); await t.cam.evaluate((x) => window.table.apply(x), [[62, 0], [45, 8]]); void m;
    await tap(t, 'f6'); await t.click('Done');
    ok('a move can be entered by hand', (await t.moves()) === 'd2d4 g8f6');
    await t.page.waitForTimeout(900);
    await t.move('c4');
    ok('reading continues after a correction', await t.saw('d2d4 g8f6 c2c4'), await t.moves());
    await t.context.close();
  },
  async setup() {
    const fen = '8/2k4P/8/3p4/4p3/2N5/5K2/8 w - - 0 1';
    const t = await open({ fen });
    await t.click('Open camera');
    ok('the wrong position is noticed', await t.until(() => /match|Looking/.test(document.getElementById('align-title').textContent)), await t.text('#align-title'));
    await t.page.waitForTimeout(600); await t.shot('mismatch');
    ok('and cannot be started', await t.page.evaluate(() => document.getElementById('start').disabled));
    // Get to the editor through manual corners.
    await t.click('Set up position');
    ok('a position can be set up from there', await t.page.isVisible('#palette')); await t.click('Cancel');
    await t.click('Set corners'); await t.page.waitForTimeout(300); await t.shot('manual');
    const target = await t.cam.evaluate(() => window.table.corners());
    const order = await t.page.evaluate(() => [...document.querySelectorAll('.handle')].map((h) => h.getAttribute('transform').match(/[-\d.]+/g).map(Number)));
    for (let i = 0; i < 4; i++) {
      // Drag each handle to the nearest true corner.
      const best = target.reduce((a, b) => (Math.hypot(b[0] - order[i][0], b[1] - order[i][1]) < Math.hypot(a[0] - order[i][0], a[1] - order[i][1]) ? b : a));
      const at = ([x, y]) => t.page.evaluate(([px, py]) => { const s = document.getElementById('overlay'), p = new DOMPoint(px, py).matrixTransform(s.getScreenCTM()); return [p.x, p.y]; }, [x, y]);
      const now = await t.page.evaluate((k) => document.querySelectorAll('.handle')[k].getAttribute('transform').match(/[-\d.]+/g).map(Number), i);
      const [ax, ay] = await at(now), [bx, by] = await at(best);
      await t.page.mouse.move(ax, ay); await t.page.mouse.down(); await t.page.mouse.move((ax + bx) / 2, (ay + by) / 2); await t.page.mouse.move(bx, by); await t.page.mouse.up();
      await t.page.waitForTimeout(150);
    }
    ok('corners can be set by hand', await t.page.evaluate(() => !document.getElementById('start').disabled));
    await t.click('Start'); await t.click('Fix board'); await t.click('Set up position'); await t.click('Clear');
    const put = async (label, ...sqs) => { await t.page.locator('#palette').getByRole('button', { name: label, exact: true }).click(); for (const s of sqs) await tap(t, s); };
    await put('white king', 'f2'); await t.click('Use position');
    ok('an impossible position is refused', await t.page.isVisible('#sheet-error'));
    await put('black king', 'c7'); await put('white knight', 'c3'); await put('white pawn', 'h7'); await put('black pawn', 'd5', 'e4');
    await t.shot('editor'); await t.click('Use position');
    ok('a set-up position is found on the board', await t.until(() => document.body.dataset.phase === 'align') && await t.found(), await t.text('#align-title'));
    await t.click('Start');
    await t.move('h8=Q');
    ok('a promotion is read', await t.saw('h7h8q'), await t.moves());
    await t.page.waitForTimeout(300); await t.shot('promotion');
    await t.click('Rook');
    ok('and can be changed to a rook', (await t.moves()) === 'h7h8r');
    await t.context.close();
  },
  async trouble() {
    const t = await open();
    await t.begin();
    await t.move('Nf3'); await t.saw('g1f3');
    await t.cam.evaluate(() => window.reach(36, 'w'));
    ok('a covered board is pointed out', await t.until(() => /in the way/.test(document.getElementById('status').textContent)), await t.text('#status'));
    await t.shot('covered');
    await t.cam.evaluate(() => window.table.handAt(null));
    ok('and clears when the arm goes', await t.until(() => /Waiting/.test(document.getElementById('status').textContent)), await t.text('#status'));
    await t.cam.evaluate(() => window.knock({ az: 10, el: -6, x: 0.8, y: 0.5 }));
    ok('a phone knocked out of view is pointed out', await t.until(() => /can’t see/.test(document.getElementById('status').textContent)), await t.text('#status'));
    await t.shot('lost');
    await t.cam.evaluate(() => window.knock({ az: 5, el: 3, x: -0.2, y: 0.1 }));
    ok('and it finds the board again by itself', await t.until(() => /Waiting/.test(document.getElementById('status').textContent)), await t.text('#status'));
    await t.move('d5');
    ok('play is still read after the phone is knocked', await t.saw('g1f3 d7d5'), `${await t.moves()} / ${await t.text('#status')}`);
    await t.shot('knocked');
    // Something illegal: a piece is moved where it cannot go.
    await t.cam.evaluate(() => { const p = window.table.pieces; const m = p.get(1); p.delete(1); m.position.set(0.5, 0, 0.5); p.set(28, m); });
    ok('an impossible move is questioned', await t.until(() => /not sure/.test(document.getElementById('status').textContent), null, 9000), await t.text('#status'));
    await t.shot('unsure');
    const saved = await t.page.evaluate(() => localStorage.getItem('chess-camera-coach'));
    await t.context.close();
    const u = await open({ fen: t.real.fen(), storage: saved });
    await u.click('Continue last game');
    ok('a saved game can be picked up again', await u.found(), await u.text('#align-title'));
    await u.click('Start');
    ok('with its moves', (await u.moves()) === 'g1f3 d7d5');
    await u.context.close();
  },
  async refused() {
    const t = await open();
    await t.page.evaluate(() => { navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('no', 'NotAllowedError'); }; });
    await t.click('Open camera');
    ok('refusing the camera is explained', await t.until(() => /Allow it in Settings/.test(document.getElementById('home-error').textContent) && document.body.dataset.phase === 'home'));
    await t.shot('refused');
    await t.context.close();
  },
  async interruptions() {
    const t = await open();
    await t.begin();
    await t.move('e4'); await t.saw('e2e4');
    await t.cam.evaluate(() => { const old = window.lastStream; window.asked = 0; const s = window.stream; window.stream = () => { window.asked++; return s(); }; old.getTracks().forEach((x) => x.stop()); });
    await t.page.waitForTimeout(1800);
    ok('the camera is reopened after another app took it', (await t.cam.evaluate(() => window.asked)) === 1);
    await t.move('c5');
    ok('and play goes on', await t.saw('e2e4 c7c5'), await t.moves());
    await t.cam.evaluate(() => window.turn());
    ok('turning the phone looks for the board again', await t.until(() => document.body.dataset.phase === 'align') && await t.found(), await t.text('#align-title'));
    await t.click('Start');
    await t.move('Nf3');
    ok('and the game is kept', await t.saw('e2e4 c7c5 g1f3'), await t.moves());
    await t.context.close();
  },
};
const pick = process.argv.slice(2);
await Promise.all(Object.entries(flows).filter(([n]) => !pick.length || pick.includes(n)).map(async ([n, f]) => { try { await f(); } catch (e) { ok(`${n} ran to the end`, false, e.message.split('\n')[0]); } }));
await browser.close(); server.close();
console.log(failed ? `${failed} failed` : 'all passed');
process.exitCode = failed ? 1 : 0;
