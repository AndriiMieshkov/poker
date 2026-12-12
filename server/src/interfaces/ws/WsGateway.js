import { randomUUID } from 'node:crypto';
import { WebSocketServer } from 'ws';
import { AppError } from '../../shared/errors.ts';
import { dispatch } from './commands.js';

const HEARTBEAT_MS = 30_000;
const MAX_MESSAGE_BYTES = 4 * 1024;
/** A client that keeps hammering after being rate limited is disconnected. */
const MAX_REJECTED_MESSAGES = 50;

/**
 * Adapter between WebSocket connections and the GameService.
 * Authenticates on upgrade (JWT in `?token=`), keeps a per-connection context,
 * dispatches incoming messages as commands and detects dead connections with ping/pong.
 */
export class WsGateway {
  constructor({ httpServer, authService, gameService, logger, limiter, path = '/ws' }) {
    this.auth = authService;
    this.limiter = limiter;
    this.games = gameService;
    this.logger = logger;
    this.wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });

    httpServer.on('upgrade', (req, socket, head) => this.#onUpgrade(req, socket, head, path));
    this.wss.on('connection', (ws, req, user) => this.#onConnection(ws, user));
    this.heartbeat = setInterval(() => this.#checkAlive(), HEARTBEAT_MS);
    this.heartbeat.unref();
  }

  close() {
    clearInterval(this.heartbeat);
    for (const ws of this.wss.clients) ws.close(1001, 'Server shutting down');
    this.wss.close();
  }

  #onUpgrade(req, socket, head, path) {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname !== path) return socket.destroy();
    let user;
    try {
      user = this.auth.authenticate(url.searchParams.get('token'));
    } catch {
      socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      return;
    }
    this.wss.handleUpgrade(req, socket, head, (ws) => this.wss.emit('connection', ws, req, user));
  }

  #onConnection(ws, user) {
    const conn = {
      id: randomUUID(),
      user,
      roomId: null,
      send: (message) => {
        if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
      },
    };
    const log = this.logger.child({ connId: conn.id, userId: user.id });
    log.debug('ws connected');
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });

    // Messages from one socket are processed strictly in order.
    let queue = Promise.resolve();
    let rejected = 0;
    ws.on('message', (raw) => {
      if (this.limiter && !this.limiter.take(conn.id).allowed) {
        if (++rejected > MAX_REJECTED_MESSAGES) ws.close(1008, 'Rate limit exceeded');
        else conn.send({ type: 'error', error: { code: 'RATE_LIMITED', message: 'Too many messages, slow down' } });
        return;
      }
      queue = queue.then(() => this.#handleMessage(conn, raw, log));
    });

    ws.on('close', () => {
      log.debug('ws closed');
      this.limiter?.forget(conn.id);
      if (!conn.roomId) return;
      // Queue behind in-flight messages so a disconnect never overtakes a join.
      queue = queue.then(() => this.games.disconnect(conn.roomId, conn.id))
        .catch((err) => log.error('disconnect failed', { err }));
    });
  }

  async #handleMessage(conn, raw, log) {
    let message;
    try {
      message = JSON.parse(raw.toString());
      await dispatch({ games: this.games, conn, message });
    } catch (err) {
      const known = err instanceof AppError;
      if (!known) log.error('ws command failed', { err, type: message?.type });
      conn.send({
        type: 'error',
        requestType: message?.type,
        error: {
          code: known ? err.code : 'INTERNAL_ERROR',
          message: known ? err.message : (err instanceof SyntaxError ? 'Malformed JSON' : 'Internal server error'),
        },
      });
    }
  }

  #checkAlive() {
    for (const ws of this.wss.clients) {
      if (!ws.isAlive) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }
}
