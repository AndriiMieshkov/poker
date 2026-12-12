import { existsSync } from 'node:fs';
import { createApp } from './app.js';
import { loadConfig } from './config.js';

if (existsSync(new URL('../.env', import.meta.url))) process.loadEnvFile(new URL('../.env', import.meta.url));

const config = loadConfig();
const app = await createApp(config);
const { address, port } = await app.listen();
app.logger.info(`Server listening on http://${address}:${port}`, {
  env: config.nodeEnv,
  servingClient: Boolean(config.clientDist),
});

let shuttingDown = false;
const shutdown = async (signal) => {
  if (shuttingDown) return;
  shuttingDown = true;
  app.logger.info('Shutting down', { signal });
  const force = setTimeout(() => process.exit(1), 10_000).unref();
  await app.close();
  clearTimeout(force);
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
