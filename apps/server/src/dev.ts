// Development entry: API only. The web UI is served by Vite (which proxies /api here).
import { createLogger } from '@worklyn/shared/log';
import { loadConfig } from './config.js';
import { startServer } from './server.js';

const log = createLogger('server');
const server = await startServer({ ...loadConfig(), log });
log.success(`API (dev) listening on ${server.url}`);
if (server.setupUrl) {
  const fragment = server.setupUrl.slice(server.setupUrl.indexOf('#'));
  log.info(`First run: open the web UI with ${fragment} at the end of its address`);
}
