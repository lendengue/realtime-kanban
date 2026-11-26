import type { Duplex } from 'node:stream';

import { Database as DatabaseExtension } from '@hocuspocus/extension-database';
import { Redis as RedisExtension } from '@hocuspocus/extension-redis';
import {
  Server,
  type Connection,
  type Document,
  type Extension,
  type onTokenSyncPayload,
  type WebSocketLike,
} from '@hocuspocus/server';
import { decodeBoardState, restoreBoard, upgradeBoard } from '@realtime-kanban/board-doc';
import type { Database } from '@realtime-kanban/db';
import {
  collabCloseReasons,
  snapshotRequestSchema,
  type SnapshotEvent,
  type SnapshotRequest,
} from '@realtime-kanban/shared';
import type { AccessTokenService } from '@realtime-kanban/shared/access-token';
import { Redis as RedisClient } from 'ioredis';
import type { Logger } from 'pino';
import { messageYjsSyncStep2, messageYjsUpdate } from 'y-protocols/sync';
import * as Y from 'yjs';

import { getBoardAccess, type BoardAccess } from './access.js';
import { loadBoardState, parseDocumentName, storeBoardState } from './documents.js';
import { ConnectionLimiter, DocumentSizeGuard, LimitExceededError } from './limits.js';
import { CollabMetrics } from './metrics.js';
import { createAutoSnapshotIfDue, createSnapshot, loadSnapshotState } from './snapshots.js';

export interface CreateCollabServerOptions {
  host: string;
  /** Use `0` to let the OS pick a free port (useful in tests). */
  port: number;
  logger: Logger;
  db: Database;
  accessTokens: AccessTokenService;
  debounceMs?: number;
  maxDebounceMs?: number;
  /** Minimum time between automatic snapshots of a board that is being edited (spec 6.7). */
  autoSnapshotIntervalMs?: number;
  /**
   * Redis used to share documents and awareness with the other instances (ADR 0025). Without
   * it the server runs standalone.
   */
  redis?: { url: string; prefix?: string } | undefined;
  /** Largest WebSocket message accepted; bigger ones close the socket (code 1009). */
  maxMessageBytes?: number;
  /** Largest encoded board document; updates that would exceed it are rejected. */
  maxDocumentBytes?: number;
  /** Open document connections one user may hold on this instance. */
  maxConnectionsPerUser?: number;
  metrics?: CollabMetrics;
  /** When set, `GET /metrics` requires `Authorization: Bearer <token>`. */
  metricsToken?: string | undefined;
}

const MB = 1024 * 1024;

/** WebSocket close code 1012 ("service restart"): the client should reconnect. */
const SERVICE_RESTART = 1012;

/** Per-connection context returned by `onAuthenticate`. */
export interface ConnectionContext extends BoardAccess {
  userId: string;
  boardId: string;
}

/**
 * Thrown to reject a connection (reported to the client as an authentication failure) or, from
 * `onTokenSync`, to close it. Hocuspocus reads `reason` and sends it to the client.
 */
export class AccessDeniedError extends Error {
  readonly reason: string;

  constructor(reason: string) {
    super(reason);
    this.name = 'AccessDeniedError';
    this.reason = reason;
  }
}

/** Close reason sent when a renewed token carries a different role: the client reconnects. */
export const PERMISSIONS_CHANGED = collabCloseReasons.permissionsChanged;

/** Transaction origin of server-side schema upgrades. */
const UPGRADE_ORIGIN = 'realtime-kanban:upgrade';

/** Transaction origin of version restores. */
export const RESTORE_ORIGIN = 'realtime-kanban:restore';

const send = (target: Connection | Document, event: SnapshotEvent) => {
  const payload = JSON.stringify(event);
  if ('broadcastStateless' in target) target.broadcastStateless(payload);
  else target.sendStateless(payload);
};

function parseRequest(payload: string): SnapshotRequest | null {
  try {
    const parsed = snapshotRequestSchema.safeParse(JSON.parse(payload));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function createCollabServer({
  host,
  port,
  logger,
  db,
  accessTokens,
  debounceMs = 2000,
  maxDebounceMs = 10_000,
  autoSnapshotIntervalMs = 30 * 60 * 1000,
  redis,
  maxMessageBytes = 5 * MB,
  maxDocumentBytes = 5 * MB,
  maxConnectionsPerUser = 20,
  metrics = new CollabMetrics(),
  metricsToken,
}: CreateCollabServerOptions): Server<ConnectionContext> {
  const connections = new ConnectionLimiter(maxConnectionsPerUser);
  const documentSizes = new DocumentSizeGuard(maxDocumentBytes);
  const connectionKey = (socketId: string, documentName: string) => `${socketId}:${documentName}`;

  const requireBoardId = (documentName: string): string => {
    const boardId = parseDocumentName(documentName);
    if (!boardId) throw new Error(`Invalid document name: ${documentName}`);
    return boardId;
  };

  /**
   * Saves or restores a version on the live document (ADR 0023). A restore first saves the
   * current state, so it can itself be undone by restoring that version.
   */
  const handleSnapshotRequest = async (
    request: SnapshotRequest,
    { connection, document }: { connection: Connection; document: Document },
  ): Promise<SnapshotEvent> => {
    const { requestId } = request;
    if (connection.readOnly) {
      return { type: 'snapshot:result', requestId, ok: false, error: 'read-only' };
    }
    const { boardId, userId } = connection.context as ConnectionContext;

    if (request.type === 'snapshot:save') {
      const snapshotId = await createSnapshot(db, {
        boardId,
        state: Y.encodeStateAsUpdate(document),
        kind: 'manual',
        label: request.label,
        createdBy: userId,
      });
      logger.info({ boardId, userId, snapshotId }, 'version saved');
      return { type: 'snapshot:result', requestId, ok: true, snapshotId };
    }

    const state = await loadSnapshotState(db, boardId, request.snapshotId);
    if (!state) return { type: 'snapshot:result', requestId, ok: false, error: 'not-found' };
    const version = decodeBoardState(state);
    const backupId = await createSnapshot(db, {
      boardId,
      state: Y.encodeStateAsUpdate(document),
      kind: 'restore',
      createdBy: userId,
    });
    restoreBoard(document, version, { origin: RESTORE_ORIGIN });
    version.destroy();
    logger.info({ boardId, userId, snapshotId: request.snapshotId, backupId }, 'version restored');
    return { type: 'snapshot:result', requestId, ok: true, snapshotId: backupId };
  };

  const extensions: Extension[] = [];
  if (redis) {
    extensions.push(
      new RedisExtension({
        prefix: redis.prefix ?? 'realtime-kanban',
        createClient: () => new RedisClient(redis.url),
      }),
    );
  }
  extensions.push(
    new DatabaseExtension({
      fetch: ({ documentName }) => loadBoardState(db, requireBoardId(documentName)),
      store: async ({ documentName, state, document }) => {
        const boardId = requireBoardId(documentName);
        await storeBoardState(db, boardId, state, document);
        metrics.storesTotal.inc();
        documentSizes.measured(documentName, state.byteLength);
        logger.debug({ documentName }, 'document stored');
        if (await createAutoSnapshotIfDue(db, boardId, state, autoSnapshotIntervalMs)) {
          logger.info({ boardId }, 'automatic version saved');
          send(document, { type: 'snapshots:changed' });
        }
      },
    }),
  );

  /**
   * Set when shutdown starts. The listener is closed then, but a proxy can still send a
   * WebSocket upgrade over a keep-alive connection it already holds (Caddy's health checks open
   * them); accepting it would reload a document on an instance that is waiting for every
   * document to unload, and the shutdown would never finish.
   */
  let draining = false;

  const server = new Server<ConnectionContext>({
    name: 'realtime-kanban-collab',
    address: host,
    port,
    quiet: true,
    // Shutdown is orchestrated by our entrypoint so documents can be flushed first.
    stopOnSignals: false,
    debounce: debounceMs,
    maxDebounce: maxDebounceMs,
    websocketOptions: { maxPayload: maxMessageBytes },

    onListen: ({ port: boundPort }) => {
      logger.info({ host, port: boundPort }, 'collab server listening');
      return Promise.resolve();
    },

    onUpgrade: ({ socket }: { socket: Duplex }) => {
      if (!draining) return Promise.resolve();
      socket.end(
        'HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n',
      );
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      return Promise.reject();
    },

    onRequest: async ({ request, response }) => {
      const path = new URL(request.url ?? '/', 'http://localhost').pathname;
      if (draining) response.setHeader('Connection', 'close');
      if (request.method === 'GET' && path === '/health') {
        // A draining instance reports itself unhealthy so the load balancer stops using it.
        response.writeHead(draining ? 503 : 200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ status: draining ? 'draining' : 'ok', service: 'collab' }));
        // Hocuspocus convention: rejecting with an empty value stops the hook chain
        // and skips its default "Welcome to Hocuspocus!" response.
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
        return Promise.reject();
      }
      if (request.method === 'GET' && path === '/metrics') {
        if (metricsToken && request.headers.authorization !== `Bearer ${metricsToken}`) {
          response.writeHead(401).end();
        } else {
          const body = await metrics.registry.metrics();
          response.writeHead(200, { 'Content-Type': metrics.registry.contentType });
          response.end(body);
        }
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
        return Promise.reject();
      }
    },

    onAuthenticate: async ({
      token,
      documentName,
      connectionConfig,
    }): Promise<ConnectionContext> => {
      const reject = (error: AccessDeniedError | LimitExceededError) => {
        metrics.rejectedTotal.inc({ reason: error.reason });
        return error;
      };
      const boardId = parseDocumentName(documentName);
      if (!boardId) throw reject(new AccessDeniedError('invalid-document'));

      const claims = await accessTokens.verify(token);
      if (!claims) throw reject(new AccessDeniedError('invalid-token'));

      const access = await getBoardAccess(db, boardId, claims.userId);
      if (!access) throw reject(new AccessDeniedError('forbidden'));

      try {
        connections.check(claims.userId);
      } catch (error) {
        if (!(error instanceof LimitExceededError)) throw error;
        logger.warn({ userId: claims.userId }, 'connection limit reached');
        throw reject(error);
      }

      connectionConfig.readOnly = access.readOnly;
      logger.debug(
        { boardId, userId: claims.userId, role: access.role },
        'connection authenticated',
      );
      return { userId: claims.userId, boardId, ...access };
    },

    connected: ({ context, socketId, documentName }) => {
      connections.opened(context.userId, connectionKey(socketId, documentName));
      return Promise.resolve();
    },

    onDisconnect: ({ context, socketId, documentName }) => {
      connections.closed(context.userId, connectionKey(socketId, documentName));
      return Promise.resolve();
    },

    // Only document data counts towards the size limit; awareness and sync requests do not.
    beforeSync: ({ type, payload, documentName, connection, context }) => {
      if (connection.readOnly) return Promise.resolve();
      if (type !== messageYjsSyncStep2 && type !== messageYjsUpdate) return Promise.resolve();
      try {
        documentSizes.accept(documentName, payload.byteLength);
      } catch (error) {
        if (!(error instanceof LimitExceededError)) throw error;
        metrics.rejectedTotal.inc({ reason: error.reason });
        logger.warn({ documentName, userId: context.userId }, 'document size limit reached');
        return Promise.reject(error);
      }
      return Promise.resolve();
    },

    // Clients send a renewed access token on the open connection whenever their session is
    // refreshed (ADR 0022). It must still be valid and belong to the same user; the role is
    // checked again, so a removed member is disconnected and a changed role reconnects with the
    // new scope.
    onTokenSync: async ({ token, context, connection }: onTokenSyncPayload<ConnectionContext>) => {
      const claims = await accessTokens.verify(token);
      if (claims?.userId !== context.userId) {
        throw new AccessDeniedError('invalid-token');
      }
      const access = await getBoardAccess(db, context.boardId, context.userId);
      if (!access) throw new AccessDeniedError('forbidden');
      if (access.readOnly !== connection.readOnly) {
        logger.debug({ boardId: context.boardId, userId: context.userId }, 'scope changed');
        connection.close({ code: 4000, reason: PERMISSIONS_CHANGED });
      }
    },

    onStateless: async ({ connection, document, payload }) => {
      const request = parseRequest(payload);
      if (!request) {
        logger.debug({ documentName: document.name }, 'ignored stateless message');
        return;
      }
      let result: SnapshotEvent;
      try {
        result = await handleSnapshotRequest(request, { connection, document });
      } catch (error) {
        logger.error({ err: error, documentName: document.name }, 'snapshot request failed');
        result = {
          type: 'snapshot:result',
          requestId: request.requestId,
          ok: false,
          error: 'failed',
        };
      }
      send(connection, result);
      if (result.type === 'snapshot:result' && result.ok)
        send(document, { type: 'snapshots:changed' });
    },

    afterLoadDocument: ({ document, documentName }) => {
      const upgraded = upgradeBoard(document, { origin: UPGRADE_ORIGIN });
      if (upgraded > 0) logger.info({ documentName, upgraded }, 'document upgraded');
      documentSizes.measured(documentName, Y.encodeStateAsUpdate(document).byteLength);
      return Promise.resolve();
    },

    afterUnloadDocument: ({ documentName, instance }) => {
      // A quick reconnect can load the document again before this runs.
      if (!instance.documents.has(documentName)) documentSizes.forget(documentName);
      return Promise.resolve();
    },

    extensions,
  });
  metrics.attach(server.hocuspocus);
  const destroy = server.destroy.bind(server);
  server.destroy = () => {
    draining = true;
    // Hocuspocus only closes each board on a socket and leaves the socket open, and the web app
    // answers a board close on an open socket by authenticating again on it (ADR 0022). Closing
    // the sockets first sends clients through the load balancer to another instance.
    const sockets = new Set<WebSocketLike>();
    for (const document of server.hocuspocus.documents.values()) {
      for (const connection of document.connections.keys()) sockets.add(connection.webSocket);
    }
    for (const socket of sockets) socket.close(SERVICE_RESTART, 'server-shutting-down');
    return destroy();
  };
  return server;
}
