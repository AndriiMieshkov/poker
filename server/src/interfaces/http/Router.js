/**
 * Minimal router on top of node:http (no Express — the point is to show what a framework does).
 * Routes are `METHOD /path/:param`; each route runs a middleware chain (Chain of Responsibility)
 * ending in a handler that returns `{ status, body }` or a plain body.
 */
export class Router {
  #routes = [];

  #add(method, pattern, handlers) {
    const keys = [];
    const regex = new RegExp(`^${pattern.replace(/\/:(\w+)/g, (_, key) => {
      keys.push(key);
      return '/([^/]+)';
    })}/?$`);
    this.#routes.push({ method, regex, keys, handlers });
    return this;
  }

  get(pattern, ...handlers) { return this.#add('GET', pattern, handlers); }
  post(pattern, ...handlers) { return this.#add('POST', pattern, handlers); }

  /** @returns {{ handlers: Function[], params: object } | { allowed: string[] } | null} */
  match(method, pathname) {
    const allowed = [];
    for (const route of this.#routes) {
      const m = route.regex.exec(pathname);
      if (!m) continue;
      if (route.method !== method) {
        allowed.push(route.method);
        continue;
      }
      const params = Object.fromEntries(route.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
      return { handlers: route.handlers, params };
    }
    return allowed.length ? { allowed } : null;
  }
}

/** Runs handlers in order; a handler calls `next()` to pass control on. */
export async function runChain(handlers, ctx) {
  let index = -1;
  const dispatch = async (i) => {
    if (i <= index) throw new Error('next() called multiple times');
    index = i;
    const handler = handlers[i];
    return handler ? handler(ctx, () => dispatch(i + 1)) : undefined;
  };
  return dispatch(0);
}
