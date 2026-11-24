import { Database as DatabaseExtension } from '@hocuspocus/extension-database';
import {
  Server,
  type Connection,
  type Document,
  type onTokenSyncPayload,
} from '@hocuspocus/server';
import { decodeBoardState, restoreBoard, upgradeBoard } from '@realtime-kanban/board-doc';
import type { Database } from '@realtime-kanban/db';
import {
  snapshotRequestSchema,
  type SnapshotEvent,
  type SnapshotRequest,
} from '@realtime-kanban/shared';
import type { AccessTokenService } from '@realtime-kanban/shared/access-token';
import type { Logger } from 'pino';
import * as Y from 'yjs';

import { getBoardAccess, type BoardAccess } from './access.js';
import { loadBoardState, parseDocumentName, storeBoardState } from './documents.js';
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
}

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
export const PERMISSIONS_CHANGED = 'permissions-changed';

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
}: CreateCollabServerOptions): Server {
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

  return new Server({
    name: 'realtime-kanban-collab',
    address: host,
    port,
    quiet: true,
    // Shutdown is orchestrated by our entrypoint so documents can be flushed first.
    stopOnSignals: false,
    debounce: debounceMs,
    maxDebounce: maxDebounceMs,

    onListen: ({ port: boundPort }) => {
      logger.info({ host, port: boundPort }, 'collab server listening');
      return Promise.resolve();
    },

    onRequest: async ({ request, response }) => {
      const path = new URL(request.url ?? '/', 'http://localhost').pathname;
      if (request.method === 'GET' && path === '/health') {
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ status: 'ok', service: 'collab' }));
        // Hocuspocus convention: rejecting with an empty value stops the hook chain
        // and skips its default "Welcome to Hocuspocus!" response.
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
        return Promise.reject();
      }
    },

    onAuthenticate: async ({
      token,
      documentName,
      connectionConfig,
    }): Promise<ConnectionContext> => {
      const boardId = parseDocumentName(documentName);
      if (!boardId) throw new AccessDeniedError('invalid-document');

      const claims = await accessTokens.verify(token);
      if (!claims) throw new AccessDeniedError('invalid-token');

      const access = await getBoardAccess(db, boardId, claims.userId);
      if (!access) throw new AccessDeniedError('forbidden');

      connectionConfig.readOnly = access.readOnly;
      logger.debug(
        { boardId, userId: claims.userId, role: access.role },
        'connection authenticated',
      );
      return { userId: claims.userId, boardId, ...access };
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
      return Promise.resolve();
    },

    extensions: [
      new DatabaseExtension({
        fetch: ({ documentName }) => loadBoardState(db, requireBoardId(documentName)),
        store: async ({ documentName, state, document }) => {
          const boardId = requireBoardId(documentName);
          await storeBoardState(db, boardId, state, document);
          logger.debug({ documentName }, 'document stored');
          if (await createAutoSnapshotIfDue(db, boardId, state, autoSnapshotIntervalMs)) {
            logger.info({ boardId }, 'automatic version saved');
            send(document, { type: 'snapshots:changed' });
          }
        },
      }),
    ],
  });
}
