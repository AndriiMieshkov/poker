# ♠ SuperPoker

Real-time multiplayer **No-Limit Texas Hold'em** for 2–6 players in the browser.

The **server is authoritative**: it owns the deck, the rules and the chips. Clients send *intents*
("raise to 300") and render state the server pushes. That state is projected **per player**, so
opponents' hole cards never leave the server until showdown.

![Showdown with a split pot](docs/showdown.jpg)

**Stack:** Node.js 22+ (ESM) · `ws` · built-in `node:sqlite` · JWT · Vue 3 + Vite · `node:test` · Docker · GitHub Actions

---

## Contents

- [Features](#features)
- [Quick start](#quick-start)
- [Architecture](#architecture)
- [Design patterns used](#design-patterns-used)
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
- Hand evaluator with readable results ("Full House, Kings full of Fives")
- Turn timer (auto check/fold). Disconnected players get a shorter clock so they can't stall the table
- Reconnecting keeps your seat and stack, so a page refresh doesn't cost you the game
- Next hand deals automatically; the game ends when one player has all the chips

**Platform**
- Register / sign in (scrypt password hashing, JWT)
- Lobby with live tables, join by link, leaderboard
- Persistent stats per player (hands played or won, chips won, biggest pot) and hand history per table
- One deployable: the server also serves the built client in production (Docker image included)

---

## Quick start

Requires **Node.js ≥ 22.13** (for the built-in `node:sqlite` driver). No database server is needed.

```bash
git clone https://github.com/AndriiMieshkov/poker.git
cd poker
npm install
npm run dev          # server on :3000, client on http://localhost:5173
```

Open http://localhost:5173, register, create a table and open the invite link in a second browser
profile (or a private window) to play against yourself.

| Command | What it does |
|---|---|
| `npm run dev` | Server (`node --watch`) + Vite dev server with hot reload |
| `npm test` | All server tests (unit, property-based, integration) |
| `npm run test:coverage` | Tests with a coverage report |
| `npm run lint` | ESLint for server and client |
| `npm run build` | Production build of the client |
| `npm start` | Build the client and serve everything from the Node server on :3000 |

**Docker**

```bash
JWT_SECRET=$(openssl rand -hex 32) docker compose up --build
# → http://localhost:3000
```

---

## Architecture

The server uses a **layered (hexagonal-style) architecture**. Dependencies point inward only: the
domain knows nothing about sockets, HTTP or SQL, so it can be tested with plain function calls.

```mermaid
flowchart TB
  subgraph Client["Vue 3 client"]
    Views --> useGameSocket & apiClient["api/http.js"]
  end

  subgraph Interfaces["interfaces/ (adapters in)"]
    HTTP["HTTP router + controllers"]
    WS["WsGateway + commands"]
  end

  subgraph Application["application/ (use cases)"]
    Auth[AuthService]
    Rooms[RoomService]
    Games["GameService → GameSession"]
    Presenter[tablePresenter]
  end

  subgraph Domain["domain/ (pure, no I/O)"]
    Table[PokerTable] --> Player & Deck & Evaluator[HandEvaluator] & Pots[pots]
  end

  subgraph Infra["infrastructure/ (adapters out)"]
    Repos[SQLite repositories]
    Sec[scrypt + JWT]
  end

  apiClient -- REST --> HTTP
  useGameSocket -- WebSocket --> WS
  HTTP --> Auth & Rooms
  WS --> Games
  Games --> Table
  Games --> Presenter
  Auth & Rooms & Games --> Repos
  Auth --> Sec
```

| Layer | Responsibility | Depends on |
|---|---|---|
| `domain/` | Poker rules: cards, betting state machine, pots, hand ranking | nothing |
| `application/` | Use cases: auth, rooms, live game sessions, timers, view projection | domain, repository *interfaces* |
| `infrastructure/` | SQLite, password hashing, JWT | Node built-ins, `jsonwebtoken` |
| `interfaces/` | HTTP and WebSocket transport, input validation, error mapping | application |
| `app.js` | **Composition root**: picks the implementations and wires everything | all of the above |

### One action, end to end

```mermaid
sequenceDiagram
  participant B as Browser (Alice)
  participant G as WsGateway
  participant S as GameService / GameSession
  participant T as PokerTable (domain)
  participant DB as SQLite

  B->>G: {"type":"game:action","payload":{"action":"raise","amount":300}}
  G->>G: validate payload (command schema)
  G->>S: act(roomId, userId, action)
  S->>T: act(userId, {type, amount})
  T->>T: check turn & min-raise, move chips, advance state machine
  T-->>S: events: action, street, handComplete
  S->>DB: save hand + player stats (async, non-blocking)
  S->>S: re-arm turn timer
  S-->>B: {"type":"state", state projected for Alice}
  S-->>G: …and a different projection for every other viewer
```

---

## Design patterns used

Each pattern is here because it solves a concrete problem in this codebase.

| Pattern | Where | Why |
|---|---|---|
| **Layered / Ports & Adapters** | `domain` → `application` → `interfaces` / `infrastructure` | Poker rules are tested without a network or database. Transports and storage can be swapped |
| **Composition Root + Dependency Injection** | [`server/src/app.js`](server/src/app.js) | Every class receives its collaborators. Tests inject in-memory DB, fake timers or stacked decks |
| **State Machine** | `PokerTable` phases `WAITING → PREFLOP → FLOP → TURN → RIVER → COMPLETE` (`NEXT_STREET` table + `#progress`) | One central transition function decides what happens next, instead of scattered flags |
| **Aggregate Root** | `PokerTable` owns `Player`s | All chip movement goes through one object that enforces the invariants |
| **Observer** | `PokerTable extends EventEmitter` → `GameSession` subscribes | The domain announces what happened. The application layer logs, persists and broadcasts without the domain knowing |
| **Command** | [`interfaces/ws/commands.js`](server/src/interfaces/ws/commands.js) | Each WebSocket message type is one object with its own schema and `execute`. Replaces the old 250-line `if/else` |
| **Facade** | `GameService` | The gateway calls `join/leave/start/act`. Session lifecycle, loading and permissions are hidden |
| **Repository** | `SqliteUserRepository`, `SqliteRoomRepository` | SQL lives in one place. The async interface means a Postgres/MySQL version drops in without touching services |
| **Strategy** | `Deck(shuffle)`, injectable `timers` | Production uses a CSPRNG shuffle and real timers. Tests use stacked decks and controlled clocks |
| **Factory** | `deckFactory` in `PokerTable`, `createApp`, `createLogger` | Creation is separate from use, so it can be replaced in tests |
| **Presenter / View Model** | [`tablePresenter.js`](server/src/application/game/tablePresenter.js) | Builds each viewer's state and hides secret information. This is the anti-cheat guarantee |
| **Chain of Responsibility** | HTTP middleware (`runChain`: `requireAuth → jsonBody → handler`) | Cross-cutting concerns stay out of controllers |
| **Value Object** | `Card` (immutable, frozen) | Cards are compared by value and can't be modified by accident |
| **Singleton store (client)** | `useAuth()` | One shared reactive auth state without adding Pinia/Vuex |

**Also worth reading in the code:** a typed error hierarchy mapped to HTTP status codes
(`shared/errors.js`), declarative input validation (`shared/validate.js`), migrations versioned with
`PRAGMA user_version`, graceful shutdown on `SIGTERM`, WebSocket heartbeat that drops dead connections,
per-socket ordered message processing, and structured JSON logging.

---

## Game engine

All of this lives in `server/src/domain` and is pure, synchronous JavaScript.

**Hand evaluation** ([`HandEvaluator.js`](server/src/domain/evaluation/HandEvaluator.js)): checks all
C(7,5) = 21 five-card combinations. Each one is scored as a tuple `[category, ...tiebreakers]`
(for example full house K-K-K-5-5 → `[6, 13, 5]`), so comparing two hands is a plain lexicographic
comparison. This replaced the original float-based scoring (`1 + rank*0.01 + …`), which could have
rounding errors.

**Betting round completion.** A street ends when every player who can still act has acted since the
last full raise **and** matched the current bet. A full raise resets `hasActed` for everyone else.
If nobody can bet any more (everyone is all-in, or only one player has chips left), the board runs
out automatically.

**Side pots** ([`pots.js`](server/src/domain/game/pots.js)): each distinct all-in amount creates a
layer. Everyone contributes to a layer up to that amount. Only players who are still in the hand and
covered the layer are eligible to win it. Folded players' chips are added to the pots, but those
players can't win them.

---

## API reference

### REST

All responses are JSON. Errors look like `{ "error": { "code", "message", "details?" } }`.

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/health` | – | Liveness probe |
| `POST` | `/api/auth/register` | – | `{ nickname, email, password }` → `{ token, user }` |
| `POST` | `/api/auth/login` | – | `{ email, password }` → `{ token, user }` |
| `GET` | `/api/auth/me` | Bearer | Profile and stats |
| `GET` | `/api/leaderboard` | – | Top 10 by chips won |
| `GET` | `/api/rooms` | – | Open tables with live player counts |
| `POST` | `/api/rooms` | Bearer | `{ name }` → room (the creator is the host) |
| `GET` | `/api/rooms/:id` | – | Room details |
| `GET` | `/api/rooms/:id/hands` | – | Hand history |

Status codes: `400` validation · `401` auth · `403` not allowed · `404` not found · `409` conflict ·
`422` poker rule violation.

### WebSocket — `ws://host/ws?token=<JWT>`

The connection is authenticated during the HTTP upgrade. An invalid token gets `401` and no socket.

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

The server sends full snapshots instead of diffs. That keeps the client stateless and makes
reconnecting trivial. A snapshot is about 2 KB.

---

## Testing

```bash
npm test               # 258 tests, ~1.5 s
npm run test:coverage  # ~95% lines
```

| Kind | Files | What it proves |
|---|---|---|
| Unit | `test/domain/HandEvaluator.test.js`, `pots.test.js` | Every hand category, kickers, the wheel, split pots, side-pot layering |
| Scenario | `test/domain/PokerTable.test.js` | Blind order, min-raise, BB option, re-opened action, side pots and uncalled bets (stacked decks) |
| **Property-based** | `test/domain/PokerTable.property.test.js` | 200 seeded random games of up to 30 hands with random legal actions: **chips are never created or destroyed**, stacks never go negative, every hand ends |
| Integration | `test/integration/http.test.js`, `game.test.js` | The real server on a random port with an in-memory DB: auth, validation, rooms, and a full WebSocket game including card hiding, permissions, reconnects and persistence |

No test framework dependency: everything uses Node's built-in `node:test` and `assert`.

---

## Project structure

```
.
├── server/
│   ├── src/
│   │   ├── domain/             # pure poker rules
│   │   │   ├── cards/          # Card (value object), Deck (shuffle strategy)
│   │   │   ├── evaluation/     # HandEvaluator
│   │   │   └── game/           # PokerTable (state machine), Player, pots
│   │   ├── application/        # AuthService, RoomService, game/{GameService, GameSession, tablePresenter}
│   │   ├── infrastructure/     # db/ (node:sqlite + migrations), repositories/, security/
│   │   ├── interfaces/         # http/ (Router, middleware, routes), ws/ (WsGateway, commands)
│   │   ├── shared/             # errors, validation, logger
│   │   ├── config.js           # env → validated, frozen config
│   │   ├── app.js              # composition root
│   │   └── index.js            # entry point, graceful shutdown
│   └── test/                   # domain/, integration/, helpers.js
├── client/
│   ├── src/
│   │   ├── api/http.js         # fetch wrapper + typed ApiError
│   │   ├── stores/auth.js      # reactive auth store
│   │   ├── composables/useGameSocket.js   # WebSocket with reconnect/backoff
│   │   ├── components/         # PlayerSeat, PlayingCard, ActionBar, GameLog, AuthForm, AppHeader
│   │   └── views/              # Lobby, Board, Profile, SignIn, Register
│   └── public/img/             # card images (<rank><suit>.png)
├── Dockerfile, docker-compose.yml
└── .github/workflows/ci.yml    # lint + tests (Node 22 & 24) + build + docker build
```

---

## Configuration

Set these in `server/.env` (see [`server/.env.example`](server/.env.example)). Everything has a
development default except `JWT_SECRET`, which is required when `NODE_ENV=production`.

| Variable | Default | |
|---|---|---|
| `PORT` / `HOST` | `3000` / `127.0.0.1` | |
| `JWT_SECRET` | dev-only value | **required in production** |
| `CORS_ORIGIN` | `http://localhost:5173` | |
| `DATABASE_FILE` | `server/data/poker.sqlite` | `:memory:` works too |
| `STARTING_CHIPS`, `SMALL_BLIND`, `BIG_BLIND`, `MAX_PLAYERS` | `2000`, `10`, `20`, `6` | |
| `TURN_TIMEOUT_MS`, `NEXT_HAND_DELAY_MS` | `30000`, `5000` | |

---

## Known limitations and roadmap

These are deliberate scope decisions, listed so the trade-offs are explicit.

**Known simplifications**
- A short all-in raise re-opens the action for players who already acted (strict rules only let them call or fold)
- No burn cards (they don't affect fairness with a CSPRNG shuffle)
- Live game state is in memory, so a server restart ends running games (results already played are persisted). This also means a single instance

**Next steps** (roughly in order of value)
1. **Client tests**: Vitest + Vue Test Utils for `ActionBar`/`useGameSocket`, plus one Playwright e2e that plays a hand with two browser contexts
2. **TypeScript**: start with `// @ts-check` + JSDoc in `domain/`, then migrate. The domain types (`LegalActions`, `HandResult`) are already documented
3. **Horizontal scaling**: snapshot `PokerTable` to Redis after each action and route rooms to instances (sticky by `roomId`) or use Redis pub/sub for broadcasts
4. **Security hardening**: rate limiting on `/api/auth/*` and per-socket message limits, refresh tokens in httpOnly cookies instead of `localStorage`, `helmet`-style headers
5. **Observability**: `pino` logger (the logger interface already matches), Prometheus metrics (active tables, hands/min, WS connections), OpenAPI spec for the REST API
6. **Gameplay**: sit-out/sit-in, rebuys, increasing blinds (tournament mode), hand replayer using the stored history, spectator chat
7. **Postgres repository** implementation to show the Repository pattern paying off, run via `docker compose`

---

## History

Started in 2023 as a university project while learning Node.js. In 2026 it was rewritten
into the architecture above. The original version had:
- game flow driven by the client
- every player's cards broadcast to every client
- a single 250-line socket handler

See the git history for the before and after.

## License

[MIT](LICENSE) © Andrii Mieshkov
