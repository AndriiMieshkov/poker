import { onBeforeUnmount, ref, shallowRef } from 'vue';

const FATAL_JOIN_ERRORS = new Set(['NOT_FOUND', 'CONFLICT', 'GAME_RULE_VIOLATION']);

/**
 * Owns the WebSocket for one room. The server is authoritative: this composable only
 * sends intents and exposes the latest state snapshot the server pushed.
 * Reconnects with exponential backoff; the server keeps the seat for a while after a drop.
 *
 * @param {string} roomId
 * @param {() => Promise<string | null>} getToken  resolves a fresh access token (refreshing if needed)
 * @param {{ WebSocketImpl?: typeof WebSocket }} [options]  injectable for tests
 */
export function useGameSocket(roomId, getToken, { WebSocketImpl = globalThis.WebSocket } = {}) {
  const state = shallowRef(null);
  const status = ref('connecting'); // connecting | open | reconnecting | closed
  const error = ref(null);
  const fatalError = ref(null);

  let socket = null;
  let attempts = 0;
  let retryTimer = null;
  let closedByUs = false;
  let errorTimer = null;

  const showError = (message) => {
    error.value = message;
    clearTimeout(errorTimer);
    errorTimer = setTimeout(() => { error.value = null; }, 4000);
  };

  function send(type, payload = {}) {
    if (socket?.readyState === WebSocketImpl.OPEN) socket.send(JSON.stringify({ type, payload }));
    else showError('Not connected — reconnecting…');
  }

  async function connect() {
    // Access tokens are short-lived: get a fresh one before every (re)connect.
    const token = await getToken();
    if (closedByUs) return;
    if (!token) {
      fatalError.value = 'Your session has expired — please sign in again.';
      status.value = 'closed';
      return;
    }
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
    socket = new WebSocketImpl(`${scheme}://${location.host}/ws?token=${encodeURIComponent(token)}`);

    socket.addEventListener('open', () => {
      attempts = 0;
      status.value = 'open';
      send('room:join', { roomId });
    });

    socket.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (message.type === 'state') state.value = message.state;
      if (message.type === 'error') {
        if (message.requestType === 'room:join' && FATAL_JOIN_ERRORS.has(message.error.code)) {
          fatalError.value = message.error.message;
          close();
        } else {
          showError(message.error.message);
        }
      }
    });

    socket.addEventListener('close', () => {
      if (closedByUs) {
        status.value = 'closed';
        return;
      }
      status.value = 'reconnecting';
      const delay = Math.min(1000 * 2 ** attempts++, 15000);
      retryTimer = setTimeout(connect, delay);
    });
  }

  function close() {
    closedByUs = true;
    clearTimeout(retryTimer);
    clearTimeout(errorTimer);
    socket?.close();
  }

  connect();
  onBeforeUnmount(close);

  return {
    state,
    status,
    error,
    fatalError,
    start: () => send('game:start'),
    act: (action, amount) => send('game:action', amount === undefined ? { action } : { action, amount }),
    leave: () => {
      send('room:leave');
      close();
    },
  };
}
