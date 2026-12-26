# Chess Camera Coach

Point an iPhone at a real chessboard and see the best move for your side,
updated as each move is played.

Status: just started. Nothing here runs yet.

## How it will work

1. **Find the board.** Locate the four corners in the camera picture, with
   manual dragging as a fallback.
2. **Follow the game.** Starting from a known position, compare what the camera
   sees on each square with every legal move, and accept the one that fits.
   This needs no piece-recognition model and adapts to your set and lighting.
3. **Suggest a move.** Run Stockfish on the phone and draw its move over the
   live picture. No video leaves the phone.

## Planned layout

- `web/`: the app itself (camera, board tracking, engine, interface)
- `ios/`: a thin native iOS app that wraps `web/`
- `test/`: simulated games used to measure how reliably moves are read
