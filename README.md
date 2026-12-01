# Snake Arena — Multiplayer TypeScript Snake

A modern TypeScript + HTML5 Canvas Snake game featuring **Solo**, **Local 2-Player**, and **Online Multiplayer** modes with zero-config WebRTC rooms, distinct snake colors, body-collision food drops, fire-bomb eat flashes, and synthesized Web Audio sound effects.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fnikhil-b-menon%2Fsnakegame)

## Features

- **One-Click Vercel Deployment**: Pure client-side Vite build + `peerjs` WebRTC DataChannels — no backend server, database, or environment variables required.
- **3 Game Modes**:
  - **Solo**: Classic 20×20 single-player Snake with persistent high score.
  - **Local 2P**: Shared-keyboard 30×30 arena (`WASD` for Player 1, `Arrow` keys for Player 2).
  - **Online Room**: Host a room and share a 4-letter code or `?room=XXXX` invite URL with friends.
- **Distinct Snake Colors**: Up to 8 high-contrast neon snake palettes so every player stands out on the board and leaderboard.
- **Body Collision & Loot Drops**: Hitting another snake's body (or head-on, self, or solid walls) eliminates that snake and drops glowing food pellets along its entire body.
- **Fire Bomb Flash & Sound Effects**: Eating food triggers a radial fireball + ember particle burst and synthesized Web Audio sound effects (with a Mute toggle).

## Local Development

```bash
npm install
npm run dev
```

## Build & Test

```bash
npm test
npm run build
```
