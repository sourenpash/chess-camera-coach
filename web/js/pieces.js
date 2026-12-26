// Pieces are stored in a 64-entry array indexed file + 8 * rank (a1 = 0).
// 0 is empty, 1..6 are white pawn, knight, bishop, rook, queen, king,
// 7..12 the same for black.

const LETTERS = '.PNBRQKpnbrqk';

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export const squareIndex = (name) => name.charCodeAt(0) - 97 + 8 * (name.charCodeAt(1) - 49);
export const squareName = (i) => String.fromCharCode(97 + (i % 8)) + ((i >> 3) + 1);
export const pieceCode = (color, type) => LETTERS.indexOf(color === 'w' ? type.toUpperCase() : type);
export const pieceLetter = (code) => LETTERS[code];

export function placementFromFen(fen) {
  const pos = new Uint8Array(64);
  fen.split(' ')[0].split('/').forEach((row, r) => {
    let f = 0;
    for (const ch of row) {
      if (ch >= '1' && ch <= '8') f += +ch;
      else pos[f++ + 8 * (7 - r)] = LETTERS.indexOf(ch);
    }
  });
  return pos;
}

export function fenFromPlacement(pos) {
  const rows = [];
  for (let r = 7; r >= 0; r--) {
    let row = '', gap = 0;
    for (let f = 0; f < 8; f++) {
      const p = pos[f + 8 * r];
      if (!p) { gap++; continue; }
      if (gap) { row += gap; gap = 0; }
      row += LETTERS[p];
    }
    rows.push(row + (gap || ''));
  }
  return rows.join('/');
}

/** The squares a chess.js move changes, as [square, new piece code] pairs. */
export function moveChanges(move) {
  const own = move.color, from = squareIndex(move.from), to = squareIndex(move.to);
  const out = [[from, 0], [to, pieceCode(own, move.promotion || move.piece)]];
  if (move.flags.includes('e')) out.push([(to % 8) + 8 * (from >> 3), 0]);
  if (move.flags.includes('k')) out.push([from + 3, 0], [from + 1, pieceCode(own, 'r')]);
  if (move.flags.includes('q')) out.push([from - 4, 0], [from - 1, pieceCode(own, 'r')]);
  return out;
}
