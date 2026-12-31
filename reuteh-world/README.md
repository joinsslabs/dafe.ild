# REUTEH WORLD

Build. Live. Explore. Become anything. A multiplayer block city for the browser, made touch-first for Android and Amazon Fire tablets. It also plays with a mouse and keyboard, a gamepad, or an iPad.

## Play it at home

You need a computer with [Node.js 20 or newer](https://nodejs.org).

```bash
npm install
```

```bash
npm start
```

Open `http://localhost:8080` on the computer. On a tablet on the same Wi-Fi, open Chrome or Silk and go to `http://<the computer's IP address>:8080`. The computer has to stay on while people play. Everything is saved in `data/`.

1. One person taps **New player**, then **Make a world**.
2. In that world, **Menu > World owner tools** shows the invite code.
3. The others make a player and type the code under **Join a friend**.

A full-screen icon ("Add to Home screen") needs the game to be served over HTTPS, which means hosting it.

## Host it

**With Firebase:** the project must be on the Blaze plan. In Google Cloud Shell, run `./deploy-firebase.sh your-project-id`. It runs the server on Cloud Run, stores the database link as a secret, and points `https://your-project-id.web.app` at the game. Saves live in Neon (PostgreSQL). The server stops when nobody is playing, so the first visit takes a few seconds longer. Set a budget alert in Google Cloud.

Any host that runs a long-lived Node process with WebSockets will do. With Docker:

```bash
cp .env.example .env
```

```bash
docker compose up -d --build
```

Put HTTPS in front of it and set `TRUST_PROXY=1` and `SECURE_COOKIES=1`. Run **one** game process: each world lives in the memory of a single process.

| Setting | Meaning |
|---|---|
| `PORT` | Default 8080 |
| `DATABASE_URL` | PostgreSQL. Without it, a built-in database in `DATA_DIR` is used |
| `DATA_DIR` | Default `data/pg` |
| `MAX_PLAYERS` | Players in one world at once, default 16 |
| `TRUST_PROXY`, `SECURE_COOKIES` | Set to 1 behind HTTPS |

Back up PostgreSQL (or `data/`). That is the whole game.

## Controls

| | Touch | Keyboard and mouse | Gamepad |
|---|---|---|---|
| Move / look | Left thumb / drag on the right | WASD / mouse | Sticks |
| Build | **Build**, tap to place, hold to remove | B, click, right-click | Y, RT, LT |
| Use things | Button that appears | E, Q | X |
| Jump, fly | Buttons | Space, F | A, d-pad up |
| Zoom | Pinch | Wheel with Ctrl | |

## Safety

- Worlds are private. Only people with the code get in, and the owner can change the code, make someone a visitor, or remove them.
- There is no free chat: only ready-made phrases and gestures. Player names are filtered.
- The only personal data kept is a player name and a scrambled password. No email address, so the rescue words are the only way back into an account.
- Players can block and report. Reports go to `/admin`, for accounts promoted with `npm run make-admin -- "Name"` (stop the server first when using the built-in database). Admin actions are logged.
- Coins are game money only. Nothing can be bought.

## Tests

```bash
npm test
```

```bash
npm run loadtest -- 16 20
```

`npm run test:e2e` (after `npm run build`) plays the game on two simulated tablets by touch. It needs Playwright, which is not a dependency; `PART=build` and `PART=drive` run its two halves side by side. Set `TEST_DATABASE_URL` to run the server tests on PostgreSQL.

How it works inside, what is and isn't built, and licences: [docs/architecture.md](docs/architecture.md).
