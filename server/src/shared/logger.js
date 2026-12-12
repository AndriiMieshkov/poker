const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };

/** Minimal structured (JSON-lines) logger; swap for pino in production without touching callers. */
export function createLogger({ level = 'info', bindings = {} } = {}) {
  const threshold = LEVELS[level] ?? LEVELS.info;

  const log = (lvl) => (msg, extra = {}) => {
    if (LEVELS[lvl] < threshold) return;
    const line = { time: new Date().toISOString(), level: lvl, msg, ...bindings, ...serialize(extra) };
    (lvl === 'error' || lvl === 'warn' ? process.stderr : process.stdout).write(`${JSON.stringify(line)}\n`);
  };

  return {
    debug: log('debug'),
    info: log('info'),
    warn: log('warn'),
    error: log('error'),
    child: (more) => createLogger({ level, bindings: { ...bindings, ...more } }),
  };
}

function serialize(extra) {
  if (extra instanceof Error) return { err: { message: extra.message, stack: extra.stack } };
  if (extra?.err instanceof Error) {
    return { ...extra, err: { message: extra.err.message, stack: extra.err.stack } };
  }
  return extra;
}
