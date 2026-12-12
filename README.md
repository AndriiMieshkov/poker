# ♠ SuperPoker

Real-time multiplayer **No-Limit Texas Hold'em** for 2–6 players in the browser.

The **server is authoritative**: it owns the deck, the rules and the chips. Clients send *intents*
("raise to 300") and render state the server pushes. That state is projected **per player**, so
opponents' hole cards never leave the server until showdown.

The game server is **stateless and horizontally scalable**. Live games live in Redis, so any
number of replicas behind a load balancer can serve any table, and a restarted instance picks up
games where they stopped.

![Showdown with a split pot](docs/showdown.jpg)

**Stack:** Node.js 22.18+ · TypeScript (domain & game layer, run natively via type stripping) ·
`ws` · Postgres or SQLite · Redis · Vue 3 + Vite · `node:test` · Vitest · Playwright · Docker ·
GitHub Actions

---

## Contents

- [Features](#features)
- [Quick start](#quick-start)
- [Architecture](#architecture)
- [Design patterns used](#design-patterns-used)
- [Scaling: how a game survives on N instances](#scaling-how-a-game-survives-on-n-instances)
- [Security](#security)
- [Game engine](#game-engine)
- [API reference](#api-reference)
- [Testing](#testing)
- [Project structure](#project-structure)
- [Configuration](#configuration)
- [Known limitations and roadmap](#known-limitations-and-roadmap)

---

## Features

**Gameplay**
- Full NL Hold'em hand: blinds, pre-flop, flop, turn, river, showdown
- Correct betting rules: minimum raise tracking, short all-ins, re-opened action, big-blind option, heads-up blind order
- **Side pots** for any number of all-ins, split pots with odd-chip rules, uncalled bets returned
- Board runs out automatically when nobody can bet any more
- Turn timer (auto check/fold). Disconnected players get a shorter clock so they can't stall the table
- Reconnecting or reloading keeps your seat and stack. The next hand deals automatically

**Platform**
- Register / sign in. Short-lived access tokens plus rotating refresh tokens in httpOnly cookies
- Rate limiting on auth endpoints and per WebSocket connection
- Lobby with live tables, join by link, leaderboard, per-player stats, hand history
- Runs as a single process with zero external services, **or** as a cluster with Postgres + Redis behind nginx

---

## Quick start

Requires **Node.js ≥ 22.18**.

### 1. Zero-setup development (SQLite + in-memory games)

```bash
git clone https://github.com/AndriiMieshkov/poker.git
cd poker
npm install
npm run dev          # server on :3000, client on http://localhost:5173
```

Open http://localhost:5173, register, create a table, and open the invite link in a private window
to play against yourself.

### 2. Production-like cluster (nginx → 2 replicas → Postgres + Redis)

```bash
JWT_SECRET=$(openssl rand -hex 32) docker compose up --build
# → http://localhost:8080
for i in $(seq 10); do curl -s localhost:8080/api/health; echo; done   # see both replicas answer
```

| Command | What it does |
|---|---|
| `npm run dev` | Server (`node --watch`) + Vite dev server with hot reload |
| `npm test` | Server tests (`node:test`) + client tests (Vitest) |
| `npm run test:e2e` | Playwright: two browsers play a hand against the production build |
| `npm run lint` / `npm run typecheck` | ESLint (JS, TS, Vue) / `tsc --noEmit` in strict mode |
| `npm start` | Build the client and serve everything from the Node server on :3000 |

To run the server suite against real Postgres and Redis (as CI does):
`TEST_DATABASE_URL=postgres://… TEST_REDIS_URL=redis://… npm run test:server`

---

## Architecture

A **layered (ports & adapters) architecture**. Dependencies point inward only: the domain knows
nothing about sockets, HTTP, SQL or Redis. Each outer concern sits behind an interface with two
implementations (a zero-dependency one and a production one), chosen in one place.

```mermaid
flowchart TB
  subgraph Client["Vue 3 client"]
    Views --> useGameSocket & auth["auth store + api/http.js"]
  end

  subgraph Interfaces["interfaces/ — adapters in"]
    HTTP["HTTP router · middleware · rate limit"]
    WS["WsGateway · commands · rate limit"]
  end

  subgraph Application["application/ — use cases"]
    Auth[AuthService]
    Rooms[RoomService]
    Games["GameService (facade)"] --> GameRoom & Presenter[tablePresenter]
  end

  subgraph Domain["domain/ — pure TypeScript, no I/O"]
    Table[PokerTable] --> Player & Deck & Evaluator[HandEvaluator] & Pots[pots]
  end

  subgraph Ports["ports"]
    Repos{{"Repositories"}}
    Store{{"GameStateStore"}}
    Bus{{"GameBus"}}
  end

  subgraph Infra["infrastructure/ — adapters out"]
    SQL["SQLite ‖ Postgres"]
    State["Memory ‖ Redis (state + lock)"]
    PubSub["EventEmitter ‖ Redis pub/sub"]
  end

  auth -- REST --> HTTP
  useGameSocket -- WebSocket --> WS
  HTTP --> Auth & Rooms
  WS --> Games
  GameRoom --> Table
  Auth & Rooms & Games --> Repos
  Games --> Store & Bus
  Repos -.-> SQL
  Store -.-> State
  Bus -.-> PubSub
```

| Layer | Responsibility | Language |
|---|---|---|
| `domain/` | Poker rules: cards, betting state machine, pots, hand ranking, snapshots | TypeScript (strict) |
| `application/game/` | Live games: `GameRoom` (timers as data), `GameService` (command pipeline), presenter, ports | TypeScript |
| `application/` | Auth (sessions, rotation), rooms | JavaScript |
| `infrastructure/` | SQLite/Postgres repositories, memory/Redis game state, scrypt, JWT | JS + TS |
| `interfaces/` | HTTP and WebSocket transport, validation, cookies, rate limits, error mapping | JavaScript |
| `app.js` | **Composition root**: picks implementations from config and wires everything | JavaScript |

The TypeScript runs **without a build step**: Node ≥ 22.18 strips types natively
(`erasableSyntaxOnly`), and `tsc --noEmit` type-checks in CI. The migration went domain-first,
inside out. The rest can follow file by file.

---

## Design patterns used

Each pattern is here because it solves a concrete problem in this codebase.

| Pattern | Where | Why |
|---|---|---|
| **Ports & Adapters** | `GameStateStore`, `GameBus`, repositories | Every external dependency has an in-memory or SQLite adapter for dev and tests, and a Redis or Postgres one for production |
| **Composition Root + DI** | [`server/src/app.js`](server/src/app.js) | One place decides which implementations run. Everything else receives collaborators through constructors |
| **Abstract Factory** | [`infrastructure/persistence.js`](server/src/infrastructure/persistence.js) | Returns a consistent *family* of repositories for one backend (SQLite or Postgres) |
| **Repository** | `repositories/sqlite/*`, `repositories/postgres/*` | SQL lives in one place per backend. Both are verified by the same **contract tests** |
| **State Machine** | `PokerTable` phases `WAITING → PREFLOP → FLOP → TURN → RIVER → COMPLETE` | One central transition function (`progress`) decides what happens next |
| **Aggregate Root** | `PokerTable` owns `Player`s | All chip movement goes through one object that enforces the invariants |
| **Memento** | `PokerTable.toSnapshot()` / `fromSnapshot()` | The whole table becomes plain JSON for Redis. A property test proves the round trip is lossless |
| **Observer** | `PokerTable extends EventEmitter<TableEvents>` | The domain announces events. `GameRoom` turns them into the table log and results without the domain knowing |
| **Publish/Subscribe** | `GameBus` (memory / Redis pub/sub) | A state change reaches the sockets on *every* instance |
| **Command** | [`interfaces/ws/commands.js`](server/src/interfaces/ws/commands.js) | One object per WebSocket message type with its own schema. Replaces the original 250-line `if/else` |
| **Facade** | `GameService` | The gateway only calls `join/leave/start/act`. Locking, loading, presence and fan-out are hidden |
| **Strategy** | `Deck(shuffle)`, injectable `timers`/`clock`, `TokenBucketLimiter` | CSPRNG shuffle and real timers in production; stacked decks and fake clocks in tests |
| **Presenter / View Model** | [`tablePresenter.ts`](server/src/application/game/tablePresenter.ts) | Builds each viewer's state and hides secret information. This is the anti-cheat guarantee |
| **Chain of Responsibility** | HTTP middleware (`rateLimit → requireAuth → jsonBody → handler`) | Cross-cutting concerns stay out of controllers |
| **Value Object** | `Card` (immutable, typed `CardCode` like `"14H"`) | Cards are compared by value and can't be modified by accident |

---

## Scaling: how a game survives on N instances

The interesting problem: a poker table has timers (turn clock, pause between hands). The naive
`setTimeout` inside one process ties the game to that process forever. If it restarts, the game
is gone, and a second instance can't touch the table.

**1. Time is data, not timers.** `GameRoom` stores `turnDeadline` and `nextHandAt` as timestamps
in its state, and `tick(now)` applies whatever is due. `tick` is idempotent: if nothing is due it
returns `false` and nothing is written.

**2. Every command goes through one pipeline** ([`GameService.mutate`](server/src/application/game/GameService.ts)):

```mermaid
sequenceDiagram
  participant B as Browser
  participant I1 as Instance A
  participant R as Redis
  participant I2 as Instance B
  participant DB as Postgres

  B->>I1: game:action {raise 300}
  I1->>R: SET room:lock NX PX 5000 (token)
  I1->>R: GET room:state
  I1->>I1: GameRoom.restore → act() → toState()
  I1->>R: SET room:state (version+1)
  I1->>DB: save finished hands / stats
  I1->>R: PUBLISH room {state, presence}
  I1->>R: release lock (Lua compare-and-delete)
  R-->>I1: message
  R-->>I2: message
  I1-->>B: per-viewer state
  I2-->>I2: per-viewer state to its own sockets
  Note over I1,I2: both schedule a wake-up at the next deadline;<br/>the first takes the lock and ticks, the other finds nothing due
```

**3. No sticky sessions.** Instances keep only their own sockets. Players at one table can be
connected to different replicas. The [cluster test](server/test/integration/cluster.test.js)
plays a hand across two instances, kills one, and resumes the hand mid-street on a fresh third.

The same code runs single-process with the in-memory adapters, which store JSON strings on purpose.
That way anything non-serializable fails in tests rather than in production.

---

## Security

| Threat | Mitigation |
|---|---|
| Cheating by reading network traffic | Server-side view projection. Opponents' cards are `null` until showdown ([e2e-tested](e2e/game.spec.js)) |
| Cheating by sending forged moves | Server validates turn order, amounts and rules. Clients only send intents |
| XSS stealing the session | Access token lives **only in memory**. The refresh token is an **HttpOnly** cookie that scripts can't read |
| Stolen refresh token | Tokens **rotate on every use**. Replaying a rotated token revokes the whole session family (*reuse detection*), with a 10 s grace window for concurrent tabs |
| CSRF | Refresh cookie is `SameSite=Strict` and scoped to `Path=/api/auth`. Other endpoints use the Bearer header |
| Database leak | Passwords are scrypt-hashed. Refresh tokens are stored as SHA-256 hashes |
| Brute force / flooding | Token-bucket limits on auth endpoints (`429` + `Retry-After`) and per WebSocket connection (persistent flooders are disconnected). Payload size limits on both |
| Account enumeration | The same error for an unknown email and a wrong password |

---

## Game engine

All of this lives in `server/src/domain`. It's pure, synchronous TypeScript.

**Hand evaluation** ([`HandEvaluator.ts`](server/src/domain/evaluation/HandEvaluator.ts)): checks all
C(7,5) = 21 five-card combinations. Each one is scored as a typed tuple `[category, ...tiebreakers]`
(for example full house K-K-K-5-5 → `[6, 13, 5]`), so comparing two hands is a plain lexicographic
comparison. This replaced the original float-based scoring, which could have rounding errors.

**Betting round completion.** A street ends when every player who can still act has acted since the
last full raise **and** matched the current bet. If nobody can bet any more, the board runs out
automatically.

**Side pots** ([`pots.ts`](server/src/domain/game/pots.ts)): each distinct all-in amount creates a
layer. Only players who are still in the hand and covered a layer can win it.

---

## API reference

### REST

All responses are JSON. Errors look like `{ "error": { "code", "message", "details?" } }`.

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/health` | – | Liveness probe; includes the answering instance's hostname |
| `POST` | `/api/auth/register` | – | `{ nickname, email, password }` → `{ accessToken, user }` + refresh cookie |
| `POST` | `/api/auth/login` | – | `{ email, password }` → `{ accessToken, user }` + refresh cookie |
| `POST` | `/api/auth/refresh` | cookie | Rotates the refresh cookie → new `{ accessToken, user }` |
| `POST` | `/api/auth/logout` | cookie | Revokes the session family, clears the cookie |
| `GET` | `/api/auth/me` | Bearer | Profile and stats |
| `GET` | `/api/leaderboard` | – | Top 10 by chips won |
| `GET` | `/api/rooms` | – | Open tables with live player counts |
| `POST` | `/api/rooms` | Bearer | `{ name }` → room (the creator is the host) |
| `GET` | `/api/rooms/:id` · `/api/rooms/:id/hands` | – | Room details · hand history |

Status codes: `400` validation · `401` auth · `403` not allowed · `404` not found · `409` conflict ·
`422` poker rule violation · `429` rate limited · `503` table busy (lock timeout).

### WebSocket — `ws://host/ws?token=<access token>`

The connection is authenticated during the HTTP upgrade (`401` on a bad token). The client fetches
a fresh access token before every (re)connect.

| Client → server | Payload |
|---|---|
| `room:join` | `{ roomId }`. Takes a seat, or reattaches to your seat after a reconnect |
| `room:leave` | `{}`. Folds if you're in a hand and frees the seat |
| `game:start` | `{}`. Host only, needs ≥ 2 players |
| `game:action` | `{ action: "fold" \| "check" \| "call" \| "raise" \| "allIn", amount? }`. `amount` = total "raise to" |

| Server → client | Payload |
|---|---|
| `state` | Full snapshot for this viewer: players, board, pot, `actorId`, `turnDeadline`, `me.legalActions`, `lastResult`, `log` |
| `error` | `{ requestType, error: { code, message } }` |

---

## Testing

```bash
npm test            # ~340 server tests + 31 client tests, a few seconds
npm run test:e2e    # Playwright, ~10 s
```

| Kind | Where | What it proves |
|---|---|---|
| Unit | `server/test/domain/*` | Every hand category, kickers, the wheel, split and side pots, blind order, min-raise, BB option |
| **Property-based** | `PokerTable.property.test.js` | 200 seeded random games: **chips are never created or destroyed**. 50 more games: the table **survives a JSON round trip after every action** with identical results |
| Application | `server/test/application/GameRoom.test.js` | Turn timeouts, next hand and the offline clock, with a fake clock and no real timers |
| **Contract** | `server/test/infrastructure/*.contract.test.js` | SQLite and Postgres repositories, and memory and Redis stores/buses, pass the *same* suite. This caught a real `undefined`-vs-`null` divergence |
| Integration | `server/test/integration/*` | Real server on a random port: auth, refresh rotation, reuse detection, rate limits, a full WebSocket game, reconnects |
| **Cluster** | `cluster.test.js` | Two instances share a hand through Redis. One is killed, and a third resumes the game |
| Client | `client/src/**/*.test.js` (Vitest) | Action bar logic, seat rendering, the reconnecting socket (fake WebSocket + fake timers), auth store (single-flight refresh, retry on 401, nothing in web storage) |
| **End-to-end** | `e2e/game.spec.js` (Playwright) | Two users in separate browser contexts register, play a hand and reload, all against the production build |

CI runs everything on Node 22 and 24 against Postgres and Redis service containers, and again on
the zero-dependency defaults. It also runs Playwright and builds the Docker image.

---

## Project structure

```
.
├── server/
│   ├── src/
│   │   ├── domain/                 # pure poker rules (TypeScript)
│   │   ├── application/
│   │   │   ├── game/               # GameRoom, GameService, tablePresenter, ports (TypeScript)
│   │   │   ├── AuthService.js      # sessions, refresh-token rotation
│   │   │   └── RoomService.js
│   │   ├── infrastructure/
│   │   │   ├── db/                 # sqlite + postgres connections and migrations
│   │   │   ├── repositories/       # sqlite/* and postgres/* — same contract
│   │   │   ├── game/               # memory.ts and redis.ts — GameStateStore + GameBus
│   │   │   ├── security/           # scrypt, JWT
│   │   │   └── persistence.js      # abstract factory
│   │   ├── interfaces/             # http/ (router, middleware, cookies, routes), ws/ (gateway, commands)
│   │   ├── shared/                 # errors, validation, rate limiter, logger
│   │   ├── config.js · app.js · index.js
│   └── test/                       # domain/, application/, infrastructure/, integration/, shared/
├── client/src/                     # api/, stores/, composables/, components/, views/ (+ *.test.js)
├── e2e/                            # Playwright specs
├── deploy/nginx.conf               # load balancer with WebSocket upgrade
├── docker-compose.yml              # nginx + 2 replicas + Postgres + Redis
└── .github/workflows/ci.yml
```

---

## Configuration

See [`server/.env.example`](server/.env.example). Everything has a development default except
`JWT_SECRET` in production.

| Variable | Default | |
|---|---|---|
| `DATABASE_URL` | – | Postgres. Without it an embedded SQLite file (`DATABASE_FILE`) is used |
| `REDIS_URL` | – | Shared live-game state. Without it games live in process memory |
| `JWT_SECRET` | dev-only value | **required in production** |
| `JWT_EXPIRES_IN` / `REFRESH_TOKEN_TTL_DAYS` | `15m` / `30` | |
| `COOKIE_SECURE` | `true` in production | |
| `AUTH_RATE_LIMIT_PER_MIN` / `WS_RATE_LIMIT_PER_SEC` | `10` / `10` | |
| `TRUST_PROXY` | `false` | Use `X-Forwarded-For` for rate limiting (behind nginx) |
| `STARTING_CHIPS`, `SMALL_BLIND`, `BIG_BLIND`, `MAX_PLAYERS` | `2000`, `10`, `20`, `6` | |
| `TURN_TIMEOUT_MS`, `NEXT_HAND_DELAY_MS` | `30000`, `5000` | |

---

## Known limitations and roadmap

These are deliberate scope decisions, listed so the trade-offs are explicit.

**Known limitations**
- Rate limits are per instance (in-memory token buckets). A Redis-backed `take()` with the same interface would make them global
- Presence entries of an instance that crashes stay in Redis until the room expires (24 h idle TTL), so those players look "online". A per-instance heartbeat key would fix this
- A short all-in raise re-opens the action for players who already acted (strict rules only let them call or fold)
- No burn cards (irrelevant with a CSPRNG shuffle)

**Next steps**
1. **Deploy a live demo** (Fly.io or Render work with the Docker image) and link it at the top
2. Finish the **TypeScript** migration outward: `interfaces/` and `infrastructure/`, then the Vue client (`<script setup lang="ts">`)
3. **Observability**: `pino` (same logger interface), Prometheus metrics (tables, hands/min, lock wait time), an OpenAPI spec
4. **Gameplay**: sit-out, rebuys, tournament mode with rising blinds, a hand replayer built on the stored history

---

## History

Started in 2023 as a university project while learning Node.js. In 2026 it was rewritten
into the architecture above. The original version had:
- game flow driven by the client
- every player's cards broadcast to every client
- a single 250-line socket handler

See the git history for the step-by-step evolution.

## License

[MIT](LICENSE) © Andrii Mieshkov
