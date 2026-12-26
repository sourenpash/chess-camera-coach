// The app: home screen, finding the board, following the game, advising.

import { Chess, validateFen } from '../vendor/chess.js';
import { Camera, CameraError } from './camera.js';
import { Engine } from './engine.js';
import { Overlay } from './overlay.js';
import { detectBoard } from './detect.js';
import { BoardTracker, orientBoard, GOOD_FIT } from './tracker.js';
import { rotateCorners, isUsableQuad } from './geometry.js';
import { START_FEN, placementFromFen, fenFromPlacement, pieceLetter, squareIndex } from './pieces.js';
import { asMove, candidatesFor, pairsFor } from './moves.js';
import { sayMove, moveDetail, sayScore, sayEnd, SIDES } from './words.js';
import { drawBoard, pieceSvg, pieceName } from './board-view.js';

const $ = (id) => document.getElementById(id);
const SAVE = 'chess-camera-coach';
const THINK = 4000;                 // ms per position; advice shows long before

const S = {
  phase: 'home', side: 'w', startFen: START_FEN, game: new Chess(),
  running: false, seen: 'watching', guesses: [], banned: null, promo: null,
  advice: null, found: null, manual: false, lookSince: 0,
};
const camera = new Camera($('video'));
const overlay = new Overlay($('overlay'));
const tracker = new BoardTracker();
let engine = null;

/* ---- The game ---- */

const position = () => placementFromFen(S.game.fen());
const letters = () => Array.from(position(), (p) => (p ? pieceLetter(p) : ''));
const lans = () => S.game.history({ verbose: true }).map((m) => m.lan);

const pairs = () => (S.pairs ||= pairsFor(S.game));

function positionChanged() {
  S.cands = candidatesFor(S.game, S.banned);
  S.pairs = null;
  S.guesses = [];
  S.advice = null;
  try { localStorage.setItem(SAVE, JSON.stringify({ side: S.side, start: S.startFen, moves: lans() })); } catch { /* private mode */ }
  think();
  render();
}

function play(ids) {
  let last;
  for (const id of ids) last = S.game.move(asMove(id));
  S.banned = null;
  S.promo = last?.promotion ? last.lan : null;
  positionChanged();
}

function undo() {
  const m = S.game.undo();
  if (!m) return;
  // The board may still show the move, so do not read it straight back in.
  S.promo = null;
  S.banned = m.lan;
  if (S.phase === 'play') tracker.setPosition(position());
  positionChanged();
}

function newGame(fen = START_FEN) {
  S.startFen = fen;
  S.game = new Chess(fen);
  S.banned = S.promo = null;
}

/* ---- Advice ---- */

function think() {
  if (!engine || S.phase !== 'play') return;
  if (S.game.isGameOver()) { engine.stop(); return; }
  const fen = S.game.fen();
  let shown = 0;
  engine.think({
    start: S.startFen, moves: lans(), time: THINK,
    info: (r) => {
      if (S.game.fen() !== fen) return;
      const first = !S.advice, changed = S.advice?.pv[0] !== r.pv[0], now = performance.now();
      // Shallow first guesses flip about, so wait for a settled one.
      if (first && r.depth < 10 && r.kind !== 'mate') return;
      if (!first && !changed && now - shown < 250) { S.advice = r; return; }
      S.advice = r; shown = now;
      renderAdvice();
    },
    done: () => { if (S.game.fen() === fen) renderAdvice(); },
  });
}

/** The engine's line as chess.js move objects. */
function line(pv, n) {
  const g = new Chess(S.game.fen()), out = [];
  for (const id of pv.slice(0, n)) { try { out.push(g.move(asMove(id))); } catch { break; } }
  return out;
}

/* ---- Drawing the screen ---- */

function setPhase(phase) { S.phase = phase; document.body.dataset.phase = phase; }

function render() {
  const last = S.game.history({ verbose: true }).at(-1);
  drawBoard($('mini-board'), letters(), { side: S.side, mark: last ? [last.from, last.to] : [] });
  $('undo').disabled = !last;
  if ($('sheet').open) renderSheet();
  renderAdvice();
}

function renderAdvice() {
  if (S.phase !== 'play') return;
  const mine = S.game.turn() === S.side, end = sayEnd(S.game, S.side), a = S.advice;
  const choices = $('choices');
  let dot = 'on', status, title, detail = '', buttons = [];

  if (end) {
    [status, title] = ['Game over', end];
    overlay.suggest(null);
  } else {
    status = mine ? 'Your move' : `Waiting for ${SIDES[S.game.turn()]}`;
    const [m] = a ? line(a.pv, 1) : [];
    if (mine) {
      title = m ? sayMove(m) : S.noEngine ? 'No advice' : 'Thinking';
      detail = m ? moveDetail(m) : S.noEngine ? 'The chess engine didn’t start. It needs iOS 16.4 or later.' : '';
      overlay.suggest(m ? arrows(m) : null);
    } else {
      title = 'Their move';
      detail = m ? `Best for them: ${sayMove(m).toLowerCase()}` : '';
      overlay.suggest(null);
    }
  }
  if (!end && S.seen === 'blocked') { dot = 'warn'; status = 'Something is in the way'; }
  if (!end && S.seen === 'lost') { dot = 'warn'; status = 'I can’t see the board'; detail = 'Point the phone at all 64 squares.'; }
  if (!end && S.seen === 'unsure') {
    dot = 'warn'; status = 'I’m not sure what moved';
    title = 'Which move?';
    detail = S.guesses.length ? 'Tap it here, or show me with Fix board.' : 'Show me with Fix board.';
    overlay.suggest(null);
    buttons = S.guesses.map((id) => [line(id.split(' '), 2).map((m) => m.san).join(' '), () => { play(id.split(' ')); tracker.setPosition(position(), { relearn: true }); S.seen = 'watching'; renderAdvice(); }]);
    if (S.banned) [status, title, detail, buttons] = ['Move undone', 'Move it back', 'Put the piece back, or tap Fix board.', []];
  } else if (S.promo) {
    detail = 'Read as a new queen. Something else?';
    buttons = [['Rook', 'r'], ['Bishop', 'b'], ['Knight', 'n']].map(([name, p]) => [name, () => promoteTo(p)]);
  }

  $('dot').className = `dot ${dot}`;
  $('status').textContent = status;
  if ($('move').textContent !== title) $('move').textContent = title;
  $('move').dataset.advice = !end && mine && a && S.seen !== 'unsure' ? a.pv[0] : '';
  $('move').classList.toggle('long', title.length > 15);
  $('detail').textContent = detail;
  choices.hidden = !buttons.length;
  choices.replaceChildren(...buttons.map(([text, fn]) => Object.assign(document.createElement('button'), { type: 'button', textContent: text, onclick: fn })));
  $('score').hidden = !a || !!end;
  if (a && !end) {
    const s = sayScore(a, S.game.turn(), S.side);
    $('score-text').textContent = s.text;
    $('share').style.width = `${Math.round(s.share * 100)}%`;
  }
}

function arrows(m) {
  const out = [[m.from, m.to]];
  if (m.flags.includes('k')) out.push([`h${m.from[1]}`, `f${m.from[1]}`]);
  if (m.flags.includes('q')) out.push([`a${m.from[1]}`, `d${m.from[1]}`]);
  return out;
}

function promoteTo(piece) {
  const id = S.promo.slice(0, 4) + piece;
  S.game.undo();
  play([id]);
  S.promo = null;
  tracker.setPosition(position(), { relearn: true });
  renderAdvice();
}

/* ---- Finding the board ---- */

function startAlign() {
  setPhase('align');
  S.found = null; S.manual = false; S.lookSince = performance.now();
  S.tries = 0;
  overlay.suggest(null); overlay.outline(null); overlay.drag(null);
  $('manual').textContent = 'Set corners';
  $('turn').hidden = true;
  $('start').disabled = true;
  sayAlign('Looking for the board', 'Get all 64 squares in the picture.');
}

function sayAlign(title, help, dot = '') {
  $('align-title').textContent = title;
  $('align-help').textContent = help;
  $('align-dot').className = `dot ${dot}`;
  $('align-status').textContent = `You’re ${SIDES[S.side]}`;
}

const placed = () => (S.game.fen().split(' ')[0] === START_FEN.split(' ')[0]
  ? 'Set the pieces up for a new game.'
  : S.game.history().length ? 'Set the pieces up as they were when we stopped.' : 'Set the pieces up to match your position.');

/** Largest distance between two sets of corners, whatever their order. */
const apart = (a, b) => Math.max(...a.map(([x, y]) => Math.min(...b.map(([u, v]) => Math.hypot(x - u, y - v)))));

function alignStep(frame) {
  if (S.manual) return;
  const hit = detectBoard(frame);
  if (!hit) {
    if (S.found && ++S.tries < 4) return;            // ride out a bad frame or two
    S.found = null; S.tries = 0;
    overlay.outline(null);
    $('start').disabled = true;
    const slow = performance.now() - S.lookSince > 6000;
    sayAlign('Looking for the board', slow ? 'Try more light or a higher angle, or set the corners yourself.' : 'Get all 64 squares in the picture.', slow ? 'warn' : '');
    return;
  }
  S.tries = 0;
  // Checking the pieces is the slow part, so skip it while nothing changes.
  const now = performance.now(), last = S.found;
  if (last?.good && now - last.at < 1500 && apart(hit.corners, last.raw) < 3) return;
  const o = orientBoard(frame, hit.corners, position());
  const good = o.fit >= GOOD_FIT && o.whole;
  S.found = { ...o, good, raw: hit.corners, at: now };
  // While the pieces do not match, show what was seen rather than the best guess.
  const fits = o.fit >= GOOD_FIT;
  overlay.outline(fits ? o.corners : hit.corners, { good, grid: true, side: fits ? S.side : null });
  $('start').disabled = !good;
  if (good) sayAlign('Board found', 'The orange edge is your side. Keep the phone still, then start.', 'on');
  else if (!o.whole) sayAlign('Move back a little', 'The whole board needs to be in the picture.', 'warn');
  else sayAlign('Pieces don’t match', placed(), 'warn');
}

function setManual() {
  if (S.manual) { startAlign(); return; }
  const frame = camera.grab();
  if (!frame) return;
  S.manual = true;
  const { width: w, height: h } = frame;
  const c = S.found?.corners || [[0.2 * w, 0.7 * h], [0.8 * w, 0.7 * h], [0.72 * w, 0.32 * h], [0.28 * w, 0.32 * h]];
  $('manual').textContent = 'Find for me';
  $('turn').hidden = false;
  sayAlign('Drag the corners', 'Put each ring on a corner of the 64 squares, not the border.');
  const show = (corners) => { overlay.outline(corners, { grid: true, side: S.side }); };
  const settle = (corners) => {
    const f = camera.grab();
    if (!f || !isUsableQuad(corners, 2000)) { $('start').disabled = true; return; }
    const o = orientBoard(f, corners, position(), { nudge: false });
    S.found = o;
    overlay.outline(o.corners, { grid: true, good: o.fit >= GOOD_FIT, side: S.side });
    overlay.drag(o.corners, show, settle);
    // Unusual sets may never reach a high score, so the player decides here.
    $('start').disabled = false;
    if (o.fit >= GOOD_FIT) sayAlign('That fits', 'The orange edge should be your side.', 'on');
    else sayAlign('Drag the corners', `${placed()} The orange edge should be your side.`);
  };
  overlay.size(w, h);
  show(c);
  overlay.drag(c, show, settle);
}

function turnBoard() {
  if (!S.found) return;
  S.found.corners = rotateCorners(S.found.corners, 1);
  overlay.outline(S.found.corners, { grid: true, side: S.side });
}

function startPlay() {
  const frame = camera.grab();
  if (!frame || !S.found) return;
  let { corners } = S.found;
  if (!S.manual) {
    // The phone may have moved since the outline was drawn.
    const hit = detectBoard(frame), o = hit && orientBoard(frame, hit.corners, position());
    if (o && o.fit >= GOOD_FIT) corners = o.corners;
  }
  if (!tracker.start(frame, corners, position())) return;
  overlay.drag(null);
  setPhase('play');
  S.seen = 'watching'; S.banned = null;
  overlay.outline(tracker.corners);
  positionChanged();
}

/* ---- Following the game ---- */

function playStep(frame, now) {
  const before = S.seen;
  const r = tracker.process(frame, S.game.isGameOver() ? [] : S.cands, now, S.banned ? null : pairs);
  if (r.reason === 'resized') { startAlign(); return; }        // the phone was turned
  if (r.corners) overlay.outline(r.corners);
  if (r.state === 'move') {
    play(r.move.split(' '));
    tracker.commit(frame, position());
    S.seen = 'watching';
    renderAdvice();
    return;
  }
  if (r.state === 'watching' && S.banned) {
    // The pieces are back where they were, so the move may be played again.
    S.banned = null;
    S.cands = candidatesFor(S.game);
  }
  if (['watching', 'blocked', 'unsure', 'lost'].includes(r.state)) S.seen = r.state;
  if (r.state === 'moving' && before === 'blocked') S.seen = 'watching';
  if (r.state === 'unsure') {
    if (before !== 'unsure' || r.guesses.join() !== S.guesses.join()) { S.guesses = r.guesses; renderAdvice(); }
  } else if (S.seen !== before) renderAdvice();
}

async function loop() {
  if (!S.running) return;
  const t0 = performance.now();
  const frame = camera.grab();
  if (!camera.live) await reopenCamera();
  else if (frame && !$('sheet').open) {
    // The phone was turned: corners set in the old picture mean nothing now.
    if (overlay.size(frame.width, frame.height) && S.phase === 'align') startAlign();
    try { if (S.phase === 'align') alignStep(frame); else if (S.phase === 'play') playStep(frame, t0); }
    catch (e) { console.error(e); }
  }
  const spent = performance.now() - t0;
  setTimeout(loop, Math.max(12, (S.phase === 'align' ? 260 : 85) - spent));
}

/* ---- Opening and closing ---- */

function startEngine() {
  if (engine) return;
  engine = new Engine();
  S.noEngine = false;
  engine.ready.catch(() => { engine = null; S.noEngine = true; renderAdvice(); });
}

async function openCamera() {
  // Show the live screen first: iOS may not run a video that is hidden.
  startAlign();
  sayAlign('Starting the camera', 'Allow the camera if you’re asked.');
  try {
    await camera.open();
  } catch (e) {
    goHome(e instanceof CameraError ? e.message : `Something went wrong: ${e.message}`);
    return;
  }
  S.lookSince = performance.now();
  startEngine();
  keepAwake();
  if (!S.running) { S.running = true; loop(); }
}

function goHome(problem = '') {
  S.running = false;
  camera.close();
  engine?.stop();
  wake?.release().catch(() => {}); wake = null;
  overlay.outline(null); overlay.suggest(null); overlay.drag(null);
  setPhase('home');
  $('home-error').textContent = problem;
  $('home-error').hidden = !problem;
  showResume();
}

let wake = null;
async function keepAwake() {
  try { wake = await navigator.wakeLock?.request('screen'); } catch { /* not available */ }
}

function showResume() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(SAVE)); } catch { /* ignore */ }
  $('resume').hidden = !saved?.moves?.length;
  $('resume').onclick = () => {
    try {
      newGame(saved.start);
      for (const id of saved.moves) S.game.move(asMove(id));
      S.side = saved.side;
      openCamera();
    } catch { localStorage.removeItem(SAVE); $('resume').hidden = true; newGame(); }
  };
}

/** iOS takes the camera away in the background, during calls and for other apps. */
async function reopenCamera() {
  if (document.visibilityState !== 'visible') return;
  await new Promise((r) => setTimeout(r, 700));
  if (!S.running || camera.live) return;               // it often comes back by itself
  try { await camera.open(); } catch (e) { goHome(e.message); }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && S.running) keepAwake();
});

/* ---- The correction sheet ---- */

const E = { on: false, pos: null, piece: 1, turn: 'w', picked: null };

function openSheet() { E.on = false; E.picked = null; $('sheet').showModal(); renderSheet(); }

function startEditing() { Object.assign(E, { on: true, pos: position(), turn: S.game.turn(), picked: null }); renderSheet(); }

function renderSheet() {
  const last = S.game.history({ verbose: true }).at(-1);
  $('sheet-tools').hidden = E.on; $('edit-tools').hidden = $('palette').hidden = !E.on;
  $('sheet-title').textContent = E.on ? 'Set up a position' : 'What the camera has read';
  $('sheet-help').textContent = E.on ? 'Pick a piece, then tap squares. Tap again to clear.' : 'Wrong? Tap a piece, then the square it went to.';
  $('moves').hidden = E.on;
  $('sheet-undo').disabled = !last;
  if (E.on) {
    drawBoard($('big-board'), Array.from(E.pos, (p) => (p ? pieceLetter(p) : '')), {
      side: S.side,
      onTap: (sq) => { const i = squareIndex(sq); E.pos[i] = E.pos[i] === E.piece ? 0 : E.piece; $('sheet-error').hidden = true; renderSheet(); },
    });
    $('palette').replaceChildren(...[1, 2, 3, 4, 5, 6, 0, 7, 8, 9, 10, 11, 12].map((p) => {
      const b = document.createElement('button');
      b.type = 'button'; b.setAttribute('aria-pressed', E.piece === p);
      b.setAttribute('aria-label', p ? pieceName(pieceLetter(p)) : 'Empty square');
      b.innerHTML = p ? pieceSvg(pieceLetter(p)) : 'Empty';
      b.onclick = () => { E.piece = p; renderSheet(); };
      return b;
    }));
    $('edit-turn').textContent = `${SIDES[E.turn]} to move`;
    return;
  }
  const from = E.picked ? S.game.moves({ square: E.picked, verbose: true }) : [];
  drawBoard($('big-board'), letters(), {
    side: S.side, mark: last ? [last.from, last.to] : [], picked: E.picked, targets: from.map((m) => m.to),
    onTap: (sq) => {
      const m = from.find((x) => x.to === sq && (!x.promotion || x.promotion === 'q'));
      if (m) {
        E.picked = null;
        play([m.lan]);
        tracker.setPosition(position(), { relearn: true });
        S.seen = 'watching';
      } else E.picked = S.game.moves({ square: sq, verbose: true }).length ? sq : null;
      renderSheet();
    },
  });
  const h = S.game.history(), first = S.startFen.split(' ')[1] === 'b' ? 1 : 0;
  $('moves').textContent = h.map((san, i) => ((i + first) % 2 === 0 ? `${(i + first) / 2 + 1}. ${san}` : i === 0 ? `1… ${san}` : san)).join(' ') || 'No moves yet.';
}

function useEdited() {
  // Allow castling wherever king and rook stand at home.
  const at = (sq) => (E.pos[squareIndex(sq)] ? pieceLetter(E.pos[squareIndex(sq)]) : '');
  let rights = '';
  if (at('e1') === 'K') { if (at('h1') === 'R') rights += 'K'; if (at('a1') === 'R') rights += 'Q'; }
  if (at('e8') === 'k') { if (at('h8') === 'r') rights += 'k'; if (at('a8') === 'r') rights += 'q'; }
  const fen = `${fenFromPlacement(E.pos)} ${E.turn} ${rights || '-'} - 0 1`;
  const check = validateFen(fen);
  let problem = check.ok ? null : 'Each side needs exactly one king, and no pawns on the end ranks.';
  if (!problem) {
    const g = new Chess(fen), them = E.turn === 'w' ? 'b' : 'w';
    const king = g.board().flat().find((p) => p && p.type === 'k' && p.color === them);
    if (g.isAttacked(king.square, E.turn)) problem = `${SIDES[them]} is in check, so it must be ${SIDES[them]}’s move.`;
  }
  $('sheet-error').hidden = !problem;
  if (problem) { $('sheet-error').textContent = problem; return; }
  E.on = false;
  $('sheet').close();
  newGame(fen);
  startAlign();
}

/* ---- Buttons ---- */

$('open').onclick = () => { S.side = document.querySelector('[name=side]:checked').value; newGame(); openCamera(); };
$('start').onclick = startPlay;
$('manual').onclick = setManual;
$('turn').onclick = turnBoard;
$('quit-align').onclick = $('quit').onclick = () => goHome();
$('undo').onclick = undo;
$('check').onclick = $('mini').onclick = openSheet;
$('edit-done').onclick = useEdited;
$('setup').onclick = () => { openSheet(); startEditing(); };
$('sheet-close').onclick = () => $('sheet').close();
$('sheet-undo').onclick = () => { E.picked = null; undo(); };
$('realign').onclick = () => { $('sheet').close(); startAlign(); };
$('edit').onclick = startEditing;
$('edit-turn').onclick = () => { E.turn = E.turn === 'w' ? 'b' : 'w'; $('sheet-error').hidden = true; renderSheet(); };
$('edit-start').onclick = () => { E.pos = placementFromFen(START_FEN); E.turn = 'w'; renderSheet(); };
$('edit-clear').onclick = () => { E.pos = new Uint8Array(64); renderSheet(); };
$('edit-cancel').onclick = () => { E.on = false; $('sheet-error').hidden = true; if (S.phase === 'align') $('sheet').close(); else renderSheet(); };

drawBoard($('hero-board'), Array.from(placementFromFen('r1bqkbnr/pppp1ppp/2n5/4p3/4P3/8/PPPP1PPP/RNBQKBNR'), (p) => (p ? pieceLetter(p) : '')));
showResume();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
