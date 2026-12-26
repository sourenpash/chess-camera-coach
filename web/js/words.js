// Turns moves and scores into plain words.

const NAMES = { p: 'Pawn', n: 'Knight', b: 'Bishop', r: 'Rook', q: 'Queen', k: 'King' };
export const SIDES = { w: 'White', b: 'Black' };

export function sayMove(m) {
  let text;
  if (m.flags.includes('k')) text = 'Castle kingside';
  else if (m.flags.includes('q')) text = 'Castle queenside';
  else text = `${NAMES[m.piece]} ${m.captured ? 'takes' : 'to'} ${m.to}`;
  if (m.promotion) text += `, make a ${NAMES[m.promotion].toLowerCase()}`;
  return text;
}

export function moveDetail(m) {
  const bits = [];
  if (/[kq]/.test(m.flags)) bits.push(`king ${m.from} to ${m.to}`); else bits.push(`from ${m.from}`);
  if (m.san.endsWith('#')) bits.push('checkmate'); else if (m.san.endsWith('+')) bits.push('check');
  if (m.flags.includes('e')) bits.push('en passant');
  return bits.join(', ');
}

/** score is from the point of view of `turn`; the words are for `side`. */
export function sayScore({ kind, value }, turn, side) {
  const v = turn === side ? value : -value;
  if (kind === 'mate') {
    const n = Math.abs(v), mine = value === 0 ? turn !== side : v > 0;
    return { text: mine ? `You have mate in ${n}` : `They have mate in ${n}`, share: mine ? 1 : 0 };
  }
  const p = Math.abs(v) / 100, who = v > 0 ? 'You’re' : 'They’re';
  const text = p < 0.35 ? 'Even game' : p < 1 ? `${who} slightly better` : p < 2.5 ? `${who} better` : `${who} winning`;
  return { text: p < 0.35 ? text : `${text}, by ${p.toFixed(1)}`, share: 1 / (1 + Math.exp(-v / 260)) };
}

export function sayEnd(game, side) {
  if (game.isCheckmate()) return game.turn() === side ? 'Checkmate. They won.' : 'Checkmate. You won!';
  if (game.isStalemate()) return 'Stalemate. It’s a draw.';
  if (game.isInsufficientMaterial()) return 'A draw: not enough pieces to win.';
  if (game.isThreefoldRepetition()) return 'A draw: the position came up three times.';
  if (game.isDraw()) return 'A draw by the fifty-move rule.';
  return null;
}
