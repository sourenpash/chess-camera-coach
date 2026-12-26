// Everything drawn over the live picture: outline, corner handles, arrow.

import { homographyFromCorners, project } from './geometry.js';

const pts = (H, list) => list.map(([x, y]) => project(H, x, y).map((v) => v.toFixed(1)).join(',')).join(' ');
const centre = (sq) => [sq.charCodeAt(0) - 96.5, sq.charCodeAt(1) - 48.5];

/** An arrow lying flat on the board, as board coordinates. */
function arrow(from, to) {
  const [x0, y0] = centre(from), [x1, y1] = centre(to);
  const len = Math.hypot(x1 - x0, y1 - y0), ux = (x1 - x0) / len, uy = (y1 - y0) / len;
  const at = (along, side) => [x0 + ux * along - uy * side, y0 + uy * along + ux * side];
  const tail = 0.18, neck = len - 0.42, tip = len + 0.12, w = 0.11, head = 0.33;
  return [at(tail, w), at(neck, w), at(neck, head), at(tip, 0), at(neck, -head), at(neck, -w), at(tail, -w)];
}

export class Overlay {
  constructor(svg) {
    this.svg = svg;
    svg.innerHTML = '<g id="ov-board"></g><g id="ov-move"></g><g id="ov-handles"></g>';
    [this.board, this.move, this.handles] = svg.children;
    this.corners = null; this.advice = null;
  }

  /** Match the picture's size. Returns true when it changed from another one. */
  size(w, h) {
    if (this.w === w && this.h === h) return false;
    const changed = !!this.w;
    this.w = w; this.h = h;
    this.svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    return changed;
  }

  /** good: the pieces match, so the outline is shown as settled. */
  outline(corners, { good = false, grid = false, side = null } = {}) {
    this.corners = corners;
    if (!corners) { this.board.innerHTML = ''; return; }
    const H = homographyFromCorners(corners);
    if (!H) return;
    let inner = '';
    if (grid) for (let i = 1; i < 8; i++) inner += `<polyline points="${pts(H, [[i, 0], [i, 8]])}"/><polyline points="${pts(H, [[0, i], [8, i]])}"/>`;
    let edge = '';
    if (side) { const y = side === 'w' ? 0 : 8; edge = `<polyline class="own" points="${pts(H, [[0, y], [8, y]])}"/>`; }
    this.board.innerHTML = `<g class="outline${good ? ' good' : ''}">${inner}<polygon points="${pts(H, [[0, 0], [8, 0], [8, 8], [0, 8]])}"/>${edge}</g>`;
    this.#drawAdvice(H);
  }

  /** moves: [[from, to], ...] drawn on the board, or null for none. */
  suggest(moves) {
    this.advice = moves;
    const H = this.corners && homographyFromCorners(this.corners);
    if (H) this.#drawAdvice(H); else this.move.innerHTML = '';
  }

  #drawAdvice(H) {
    this.move.innerHTML = (this.advice || []).map(([a, b], i) => {
      const [x, y] = centre(b), q = 0.46;
      return (i ? '' : `<polygon class="goal" points="${pts(H, [[x - q, y - q], [x + q, y - q], [x + q, y + q], [x - q, y + q]])}"/>`)
        + `<polygon class="arrow" points="${pts(H, arrow(a, b))}"/>`;
    }).join('');
  }

  /** Four draggable corners. onmove(corners) while dragging, ondrop at the end. */
  drag(corners, onmove, ondrop) {
    if (!corners) { this.handles.innerHTML = ''; this.svg.onpointerdown = null; return; }
    const r = Math.max(this.w, this.h) * 0.022;
    this.handles.innerHTML = corners.map(([x, y], i) => `<g class="handle" data-i="${i}" transform="translate(${x} ${y})"><circle class="hit" r="${r * 2.4}"/><circle class="ring" r="${r}"/><circle class="dot" r="${r * 0.16}"/></g>`).join('');
    const now = corners.map((c) => [...c]);
    const place = (e) => {
      const m = this.svg.getScreenCTM().inverse(), p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m);
      return [p.x, p.y];
    };
    this.svg.onpointerdown = (e) => {
      const g = e.target.closest?.('.handle');
      if (!g) return;
      e.preventDefault();
      const i = +g.dataset.i, [px, py] = place(e), off = [now[i][0] - px, now[i][1] - py];
      this.svg.setPointerCapture(e.pointerId);
      this.svg.onpointermove = (ev) => {
        const [x, y] = place(ev);
        now[i] = [Math.min(this.w, Math.max(0, x + off[0])), Math.min(this.h, Math.max(0, y + off[1]))];
        g.setAttribute('transform', `translate(${now[i][0]} ${now[i][1]})`);
        onmove(now, i);
      };
      this.svg.onpointerup = this.svg.onpointercancel = () => { this.svg.onpointermove = this.svg.onpointerup = this.svg.onpointercancel = null; ondrop(now); };
    };
  }
}
