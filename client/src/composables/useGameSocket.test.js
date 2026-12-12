import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, nextTick } from 'vue';
import { mount } from '@vue/test-utils';
import { useGameSocket } from './useGameSocket';

/** Minimal controllable WebSocket double. */
class FakeSocket {
  static OPEN = 1;
  static instances = [];

  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.sent = [];
    this.listeners = {};
    FakeSocket.instances.push(this);
  }

  addEventListener(type, fn) {
    (this.listeners[type] ??= []).push(fn);
  }

  send(data) {
    this.sent.push(JSON.parse(data));
  }

  close() {
    this.readyState = 3;
    this.emit('close');
  }

  // test helpers
  emit(type, event = {}) {
    (this.listeners[type] ?? []).forEach((fn) => fn(event));
  }

  open() {
    this.readyState = FakeSocket.OPEN;
    this.emit('open');
  }

  receive(message) {
    this.emit('message', { data: JSON.stringify(message) });
  }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Runs the composable inside a component so lifecycle hooks work. */
function setup(getToken = async () => 'token-1') {
  let api;
  const wrapper = mount(defineComponent({
    setup() {
      api = useGameSocket('room-1', getToken, { WebSocketImpl: FakeSocket });
      return () => h('div');
    },
  }));
  return { api, wrapper, socket: () => FakeSocket.instances.at(-1) };
}

describe('useGameSocket', () => {
  beforeEach(() => {
    FakeSocket.instances = [];
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('connects with a fresh token and joins the room once open', async () => {
    const { api, socket } = setup();
    await flush();
    expect(socket().url).toMatch(/\/ws\?token=token-1$/);
    socket().open();
    expect(api.status.value).toBe('open');
    expect(socket().sent).toEqual([{ type: 'room:join', payload: { roomId: 'room-1' } }]);
  });

  it('exposes the latest state pushed by the server', async () => {
    const { api, socket } = setup();
    await flush();
    socket().open();
    socket().receive({ type: 'state', state: { handNumber: 3 } });
    expect(api.state.value).toEqual({ handNumber: 3 });
  });

  it('sends intents as typed commands', async () => {
    const { api, socket } = setup();
    await flush();
    socket().open();
    api.act('raise', 120);
    api.act('fold');
    api.start();
    expect(socket().sent.slice(1)).toEqual([
      { type: 'game:action', payload: { action: 'raise', amount: 120 } },
      { type: 'game:action', payload: { action: 'fold' } },
      { type: 'game:start', payload: {} },
    ]);
  });

  it('shows transient errors but treats join failures as fatal', async () => {
    const { api, socket } = setup();
    await flush();
    socket().open();
    socket().receive({ type: 'error', requestType: 'game:action', error: { code: 'GAME_RULE_VIOLATION', message: 'Not your turn' } });
    expect(api.error.value).toBe('Not your turn');
    expect(api.fatalError.value).toBeNull();

    socket().receive({ type: 'error', requestType: 'room:join', error: { code: 'NOT_FOUND', message: 'Room not found' } });
    expect(api.fatalError.value).toBe('Room not found');
    expect(api.status.value).toBe('closed');
  });

  it('reconnects with exponential backoff after an unexpected drop', async () => {
    vi.useFakeTimers();
    const tokens = ['t1', 't2', 't3'];
    const { api, socket } = setup(async () => tokens.shift());
    await vi.advanceTimersByTimeAsync(0);
    socket().open();

    socket().emit('close'); // network drop
    expect(api.status.value).toBe('reconnecting');
    await vi.advanceTimersByTimeAsync(999);
    expect(FakeSocket.instances).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeSocket.instances).toHaveLength(2);
    expect(socket().url).toMatch(/token=t2$/); // a new token for every attempt

    socket().emit('close'); // fails again before opening → next delay doubles
    await vi.advanceTimersByTimeAsync(1999);
    expect(FakeSocket.instances).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeSocket.instances).toHaveLength(3);
  });

  it('gives up when the session cannot be refreshed', async () => {
    const { api } = setup(async () => null);
    await flush();
    expect(FakeSocket.instances).toHaveLength(0);
    expect(api.fatalError.value).toMatch(/session has expired/);
  });

  it('leaves the room and stops reconnecting', async () => {
    const { api, socket } = setup();
    await flush();
    socket().open();
    api.leave();
    expect(socket().sent.at(-1)).toEqual({ type: 'room:leave', payload: {} });
    expect(api.status.value).toBe('closed');
  });

  it('closes the socket when the component unmounts', async () => {
    const { wrapper, socket, api } = setup();
    await flush();
    socket().open();
    wrapper.unmount();
    await nextTick();
    expect(socket().readyState).toBe(3);
    expect(api.status.value).toBe('closed');
  });
});
