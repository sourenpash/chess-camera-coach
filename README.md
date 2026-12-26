# Chess Camera Coach

Point an iPhone at a real chessboard and see the best move for your side,
updated as each move is played. Everything runs on the phone: the video is
never sent anywhere.

It is meant for casual games, practice and going over games afterwards. Using
help during a rated or tournament game is cheating.

## Put it on your iPhone

You need iOS 16.4 or later.

**Without a Mac: use it from Safari**

1. On GitHub, open this repository's **Settings → Pages**.
2. Under **Branch**, choose `main` and `/ (root)`, then **Save**.
3. After a minute or two, open `https://sourenpash.github.io/chess-camera-coach/`
   in Safari on the phone and allow the camera.
4. To keep it like an app: **Share → Add to Home Screen**. It then also works
   without a connection.

**With a Mac: install the native app**

1. Open `ios/ChessCameraCoach.xcodeproj` in Xcode.
2. Select the ChessCameraCoach target, then **Signing & Capabilities**. Choose
   your team and change the bundle identifier to something of your own.
3. Connect the phone, select it at the top of the window, and press Run.

With a free Apple account the installed app stops opening after seven days and
has to be installed again.

## Using it

1. Stand the phone on something steady so it sees all 64 squares. Looking down
   at 45° or more from your side works best.
2. Set the pieces up, choose White or Black, and tap **Open camera**.
3. When the outline turns solid and the orange edge is on your side, tap **Start**.
4. Play. On your turn the orange arrow shows the move. It takes about half a
   second to read a move once your hand has left the board.

- **It read a move wrongly:** tap **Undo**, or **Fix board** and tap the piece
  and the square it really went to.
- **It asks which move was played:** tap the right one, or use **Fix board**.
- **It can't find the board:** tap **Set corners** and drag the four rings.
- **Starting in the middle of a game:** tap **Set up position** first.

## What it can't do

- It follows the game from a known position. It does not recognise pieces, so
  it can't tell a bishop from a knight in a photo of an unknown position.
- A pawn that promotes is taken to be a queen. Buttons let you change that.
- It gets harder when pieces are the same colour as the squares, in very dim
  rooms, and when the camera is lower than about 30°.

## How it works

| Step | File |
| --- | --- |
| Find the board: look for points where four squares meet, grow a grid through them, pick the 8×8 part that alternates | `web/js/detect.js` |
| Work out where the phone is, and which squares each piece would hide from there | `web/js/geometry.js`, `web/js/view.js` |
| Learn the colours of this set in this light | `web/js/colors.js` |
| Stay locked on when the phone shifts | `web/js/align.js` |
| Score every legal move against the picture; accept one only if it explains the whole board and clearly beats the rest | `web/js/tracker.js` |
| Choose the best move with Stockfish 19 | `web/js/engine.js` |
| Screens, arrow and corrections | `web/js/app.js`, `web/js/overlay.js` |

The app in `web/` is plain HTML, CSS and JavaScript with no build step.
`ios/` is a small native app that shows the same files from inside its bundle.

## Tests

```bash
npm install
```

```bash
npm test
```

```bash
npm run sim
```

```bash
npm run e2e
```

- `npm test`: quick checks of the geometry, move lists and wording.
- `npm run sim`: plays whole games on a 3D-rendered table with hands, shadows,
  camera noise and movement, and counts the moves read correctly. Takes a few
  minutes. `npm run sim -- usual habits` runs only the named scenarios.
- `npm run e2e`: drives the real app with a simulated camera.

`sim` and `e2e` need [Playwright](https://playwright.dev) with Chromium. On
every push that touches the app, GitHub builds the native app on a Mac and
tests it in the iPhone simulator.

## Other people's work

- [Stockfish.js 19](https://github.com/nmrugg/stockfish.js), GPL-3.0, in
  `web/vendor/stockfish/` with its licence.
- [chess.js 1.4](https://github.com/jhlywa/chess.js), BSD-2-Clause, in
  `web/vendor/`.

Anyone who distributes this app also distributes Stockfish, so the GPL's terms
apply to that, including offering the source code.
