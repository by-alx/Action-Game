# Ricochet

A multiplayer arena shooter for the browser with seven weapons, ricochets and breakable cover. Two to eight players join with a link; no account needed.

- **Deathmatch**: most kills in two minutes wins. Blowing yourself up costs a point.
- **Co-op waves**: survive robots together, with a boss every fifth wave. Also works solo.

The host picks one of two maps in the lobby: Classic, or Courtyard, where a laser sweeps back and forth across the middle. It switches on and off, blinks for a second before it strikes, and deals 4 damage to players and robots alike. It comes from the top and the bottom in turn, and solid walls stop it, so you can take cover behind them. You can also dash through it. It opens crates on its way, and what was inside soon vanishes. Most pickups appear where it can hit you.

Up to eight more people can watch. Join as a spectator from the invite link, or switch at any time with the button at the top. Switching out of a match resets your points, and coming back works like respawning.

Everyone starts with a pistol. Weapons and bonuses are hidden in crates: destroy one to see what's inside, and grab it within 10 seconds before it vanishes. Weapons last 12 seconds, shown by the ring around the player. Kills with one add time, up to 12 seconds: 5 for a player, 2 for a robot.

| Weapon | Effect |
|---|---|
| Pistol | 1 damage, no time limit |
| MP | Fires four times as fast, 0.5 damage a hit |
| Sniper rifle | 3 damage, passes through one wall and one enemy |
| Bow | Hold to draw, release to shoot: 0.5 to 3 damage, full power after 0.8 seconds |
| Rocket launcher | 1 to 3 splash damage to every enemy nearby, and to you |
| Flamethrower | Heavy damage at short range |
| Katana | 2 damage to everything in front of you. Swinging at a shot sends it where you aim, except flames |

Crates can also hold a bonus. They last 10 seconds unless noted and can be combined:

| Bonus | Effect |
|---|---|
| Triple shot | Three shots at once, for every gun but not the katana |
| Bouncing shots | Three bounces, for everything but rockets and flames |
| Speed | 40% faster |
| Double dash | A second dash with its own cooldown |
| Chain lightning | Hits jump to up to three more enemies nearby for half the damage |
| Vampire | Each kill gives 1 health back (15 seconds) |
| Berserk | You deal and take 50% more damage |
| Shield | Blocks the next hit, however long that takes |
| Robot allies | Two robots appear somewhere on the map and fight for you for 20 seconds. Their kills give you points |

Health lies in the open. Your shots never hurt co-op teammates or allied robots. Only your own rockets can hurt you. Brick walls can be destroyed and grow back after 20 seconds.

The results show each player's damage dealt and taken, how many weapons and bonuses they used, and their favorites: the weapon that dealt the most damage and the bonus they picked up most often.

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

To tune the game, start with `src/shared/weapons.ts` and the constants at the top of `src/server/game.ts` and `src/shared/physics.ts`. The arena layout is in `src/shared/arena.ts`.
