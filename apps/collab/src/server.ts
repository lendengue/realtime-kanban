import { createDatabase } from '@realtime-kanban/db';
import { AccessTokenService } from '@realtime-kanban/shared/access-token';
import { pino } from 'pino';

import { createCollabServer } from './collab-server.js';
import { loadEnv } from './env.js';
import { createShutdownHandler } from './shutdown.js';

const env = loadEnv();
const logger = pino({ name: 'collab', level: env.LOG_LEVEL });
const database = createDatabase(env.DATABASE_URL);
const server = createCollabServer({
  host: env.HOST,
  port: env.PORT,
  logger,
  db: database.db,
  // The TTL is irrelevant here: this service only verifies tokens.
  accessTokens: new AccessTokenService(env.JWT_SECRET, 0),
  debounceMs: env.STORE_DEBOUNCE_MS,
  maxDebounceMs: env.STORE_MAX_DEBOUNCE_MS,
  autoSnapshotIntervalMs: env.AUTO_SNAPSHOT_INTERVAL_MS,
  redis: env.REDIS_URL ? { url: env.REDIS_URL } : undefined,
  maxMessageBytes: env.MAX_MESSAGE_BYTES,
  maxDocumentBytes: env.MAX_DOCUMENT_BYTES,
  maxConnectionsPerUser: env.MAX_CONNECTIONS_PER_USER,
  metricsToken: env.METRICS_TOKEN,
});

const shutdown = createShutdownHandler({
  logger,
  stopServer: async () => {
    const progress = setInterval(() => {
      const { hocuspocus } = server;
      logger.info(
        {
          documents: [...hocuspocus.documents.keys()],
          connections: hocuspocus.getConnectionsCount(),
        },
        'still storing documents',
      );
    }, 5000);
    try {
      await server.destroy();
    } finally {
      clearInterval(progress);
    }
  },
  close: () => database.close(),
  timeoutMs: env.SHUTDOWN_TIMEOUT_MS,
});

process.on('SIGINT', (signal) => void shutdown(signal));
process.on('SIGTERM', (signal) => void shutdown(signal));

try {
  await server.listen();
  logger.info({ redis: Boolean(env.REDIS_URL) }, 'collab server ready');
} catch (error) {
  logger.error(error, 'failed to start collab server');
  process.exit(1);
}
