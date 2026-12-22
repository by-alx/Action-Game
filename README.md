# Ricochet

A multiplayer arena shooter for the browser where every shot bounces. Bullets bounce once by default, and after that they can hit anyone, including whoever fired them. Two to eight players join with a link; no account needed.

- **Deathmatch**: most kills in two minutes wins. Shooting yourself costs a point.
- **Co-op waves**: survive robots together, with a boss every fifth wave. Also works solo.

Brown crates break after three hits and grow back 20 seconds later. Pick-ups: triple shot, shield, extra bounces and health.

Controls: WASD or arrow keys to move, mouse to aim and shoot, Space, Shift or right click to dash. You can't be hurt while dashing.

## Run it

Needs Node.js 20 or newer.

```bash
npm install
npm run build
npm start
```

Open http://localhost:3000. Set `PORT` to use another port. People on your network can join through your computer's IP address.

For development, `npm run dev` rebuilds and restarts on changes to `src/`. `npm test` runs the tests and `npm run typecheck` checks types.

## Put it online

It is one Node process that serves both the page and the WebSocket, so it needs a host that runs Node or Docker. Static hosts such as GitHub Pages won't work.

### Render (free)

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/by-alx/Action-Game)

Click the button, sign in and confirm. `render.yaml` holds all the settings, including the region (Frankfurt). Choose the region before the first deploy.

The free plan sleeps after 15 minutes without traffic, and the first visit then takes about a minute to load. Every push to the deployed branch redeploys and ends running matches.

### Anywhere else

- **Node host**: build with `npm ci && npm run build`, start with `npm start`.
- **Docker**: `docker build -t ricochet . && docker run -p 3000:3000 ricochet`

The server listens on `PORT` (default 3000). HTTPS is up to the host; the game switches to secure WebSockets by itself.

Rooms live in memory. Run a single instance, and expect a restart to end running matches. `/healthz` answers health checks.

## How it works

| Path | Purpose |
|---|---|
| `src/shared` | Arena, physics and message types used by both sides |
| `src/server/game.ts` | Match rules, robots and power-ups, with no networking |
| `src/server/room.ts` | Lobby, host and broadcasting |
| `src/client` | Input, prediction, drawing and sound |

The server simulates at 60 ticks per second and sends 30 snapshots per second. Clients only send inputs. Your own movement is predicted and then corrected by the server; everything else is drawn 80 ms behind and interpolated.

To tune the game, start with the constants at the top of `src/server/game.ts` and `src/shared/physics.ts`. The arena layout is in `src/shared/arena.ts`.
