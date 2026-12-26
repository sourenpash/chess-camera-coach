// The small drawn board, and the pictures of the pieces.

const FOOT = '<path d="M22 80h56v10H22z"/>';
const SHAPE = {
  p: `<circle cx="50" cy="30" r="14"/><path d="M36 45h28l-6 7c1 13 8 20 14 26H28c6-6 13-13 14-26z"/>`,
  r: '<path d="M25 14h12v9h7v-9h12v9h7v-9h12v20l-9 8 3 36H31l3-36-9-8z"/>',
  n: '<path d="M32 78c0-17 16-22 16-36-7 6-11 5-17 11-5 4-13 1-12-7l13-22 1-13 10 7c23-1 35 16 35 37 0 9-2 17-4 23z"/><circle class="cut" cx="41" cy="32" r="3"/>',
  b: '<circle cx="50" cy="12" r="6"/><path d="M50 18c14 11 19 22 19 31 0 8-5 13-10 16l5 13H36l5-13c-5-3-10-8-10-16 0-9 5-20 19-31z"/><path class="line" d="M55 30 47 45"/>',
  q: '<path d="M18 28l13 20 4-28 15 25 15-25 4 28 13-20-8 38-4 12H30l-4-12z"/><circle cx="18" cy="24" r="5"/><circle cx="35" cy="16" r="5"/><circle cx="65" cy="16" r="5"/><circle cx="82" cy="24" r="5"/>',
  k: '<path d="M46 5h8v7h7v8h-7v9h-8v-9h-7v-8h7z"/><path d="M50 36c6-11 31-9 31 9 0 13-10 21-14 33H33c-4-12-14-20-14-33 0-18 25-20 31-9z"/>',
};

export function pieceSvg(letter) {
  const white = letter === letter.toUpperCase();
  return `<svg viewBox="0 0 100 100" class="pc ${white ? 'white' : 'black'}" aria-hidden="true">${SHAPE[letter.toLowerCase()]}${FOOT}</svg>`;
}

const NAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
export const pieceName = (l) => `${l === l.toUpperCase() ? 'white' : 'black'} ${NAME[l.toLowerCase()]}`;

/**
 * Draw a position into el. `letters` is a 64-entry array (a1 first) of FEN
 * letters or ''. With onTap the squares become buttons.
 */
export function drawBoard(el, letters, { side = 'w', mark = [], picked = null, targets = [], onTap = null } = {}) {
  const cells = [];
  for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) {
    const f = side === 'w' ? col : 7 - col, r = side === 'w' ? 7 - row : row, i = f + 8 * r;
    const name = 'abcdefgh'[f] + (r + 1), l = letters[i];
    const cls = ['sq', (f + r) % 2 ? 'light' : 'dark', mark.includes(name) && 'mark', picked === name && 'picked', targets.includes(name) && 'target'].filter(Boolean).join(' ');
    const label = `${name}${l ? `, ${pieceName(l)}` : ''}`;
    const edge = (row === 7 ? `<i class="file">${name[0]}</i>` : '') + (col === 0 ? `<i class="rank">${name[1]}</i>` : '');
    cells.push(onTap ? `<button type="button" class="${cls}" data-sq="${name}" aria-label="${label}">${l ? pieceSvg(l) : ''}${edge}</button>` : `<span class="${cls}">${l ? pieceSvg(l) : ''}</span>`);
  }
  el.innerHTML = cells.join('');
  el.onclick = onTap ? (e) => { const b = e.target.closest('[data-sq]'); if (b) onTap(b.dataset.sq); } : null;
}
