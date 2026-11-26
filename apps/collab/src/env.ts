import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().min(1).default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65_535).default(1234),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  DATABASE_URL: z.url(),
  /** Must match the API's secret: the collab server verifies the API's access tokens. */
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  /** Persist at most this long after the last change... */
  STORE_DEBOUNCE_MS: z.coerce.number().int().nonnegative().default(2000),
  /** ...and at least this often while changes keep coming. */
  STORE_MAX_DEBOUNCE_MS: z.coerce.number().int().positive().default(10_000),
  /** An edited board gets an automatic version at most this often (30 minutes). */
  AUTO_SNAPSHOT_INTERVAL_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(30 * 60 * 1000),

  /** Shares documents between instances. Required when running more than one (ADR 0025). */
  REDIS_URL: z.url().optional(),
  /** Largest WebSocket message and largest board document accepted (5 MB, spec 7). */
  MAX_MESSAGE_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .default(5 * 1024 * 1024),
  MAX_DOCUMENT_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .default(5 * 1024 * 1024),
  /** Open board connections per user on one instance (each tab opens one per board). */
  MAX_CONNECTIONS_PER_USER: z.coerce.number().int().positive().default(20),
  /** Protects `GET /metrics` with a bearer token when set. */
  METRICS_TOKEN: z.string().min(16).optional(),
  /** How long SIGTERM waits for documents to be stored before giving up. */
  SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().positive().default(25_000),
});

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    throw new Error(`Invalid environment variables:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
