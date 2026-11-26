import net from 'node:net';

import { WebSocketStatus } from '@hocuspocus/provider';
import { createCard, readBoard } from '@realtime-kanban/board-doc';
import { schema } from '@realtime-kanban/db';
import { eq } from 'drizzle-orm';
import { pino } from 'pino';
import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

import { createShutdownHandler } from './shutdown.js';
import { seedBoard, useCollabServer } from './test/harness.js';

const logger = pino({ level: 'silent' });
const cardTitles = (doc: Y.Doc) =>
  readBoard(doc).columns.flatMap((column) => column.cards.map((card) => card.title));

describe('createShutdownHandler', () => {
  it('stops the server, then releases resources, then exits with 0', async () => {
    const calls: string[] = [];
    const exit = vi.fn();
    const shutdown = createShutdownHandler({
      logger,
      stopServer: () => Promise.resolve(void calls.push('stop')),
      close: () => Promise.resolve(void calls.push('close')),
      timeoutMs: 1000,
      exit,
    });

    await shutdown('SIGTERM');
    expect(calls).toEqual(['stop', 'close']);
    expect(exit).toHaveBeenCalledExactlyOnceWith(0);
  });

  it('ignores a second signal while the first is being handled', async () => {
    const stopServer = vi.fn(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
    const shutdown = createShutdownHandler({
      logger,
      stopServer,
      close: () => Promise.resolve(),
      timeoutMs: 1000,
      exit: vi.fn(),
    });

    await Promise.all([shutdown('SIGTERM'), shutdown('SIGINT')]);
    expect(stopServer).toHaveBeenCalledOnce();
  });

  it('exits with 1 when storing takes longer than the timeout', async () => {
    const exit = vi.fn();
    const shutdown = createShutdownHandler({
      logger,
      stopServer: () => new Promise(() => undefined),
      close: () => Promise.resolve(),
      timeoutMs: 20,
      exit,
    });

    void shutdown('SIGTERM');
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1));
  });
});

describe('graceful shutdown of the collab server', () => {
  // Debounces far longer than the test: only the shutdown can store the edit.
  const t = useCollabServer({ debounceMs: 60_000, maxDebounceMs: 120_000 });

  it('stores pending edits before the server stops', async () => {
    const { boardId, users, tokens } = await seedBoard(t, ['owner']);
    const alice = t.connect({ boardId, token: tokens[0]! });
    await alice.synced;
    const storedTitles = async () => {
      const [row] = await t.database.db
        .select()
        .from(schema.boardDocuments)
        .where(eq(schema.boardDocuments.boardId, boardId));
      const stored = new Y.Doc();
      if (row) Y.applyUpdate(stored, row.state);
      return row ? cardTitles(stored) : null;
    };
    const live = () => t.server.hocuspocus.documents.get(`board:${boardId}`);

    createCard(alice.doc, {
      columnId: readBoard(alice.doc).columns[0]!.id,
      title: 'Unsaved',
      createdBy: users[0]!.id,
    });
    await vi.waitFor(() => expect(cardTitles(live()!)).toEqual(['Unsaved']));
    expect(await storedTitles()).not.toEqual(['Unsaved']);

    await t.server.destroy();
    expect(await storedTitles()).toEqual(['Unsaved']);
  });
});

describe('draining during shutdown', () => {
  const t = useCollabServer();

  it('closes client sockets, so a client that re-authenticates on a board close moves on', async () => {
    const { boardId, tokens } = await seedBoard(t, ['owner']);
    const client = t.connect({ boardId, token: tokens[0]! });
    await client.synced;
    const socket = client.provider.configuration.websocketProvider;
    // Like the web app (ADR 0022): a board closed on an open socket is authenticated again.
    client.provider.on('close', () => {
      if (socket.status === WebSocketStatus.Connected) void client.provider.sendToken();
    });
    const socketClosed = new Promise<number>((resolve) =>
      socket.on('close', ({ event }: { event: { code: number } }) => resolve(event.code)),
    );

    await t.server.destroy();
    expect(await socketClosed).toBe(1012);
    expect(t.server.hocuspocus.getDocumentsCount()).toBe(0);
  });

  /**
   * Opens a connection and sends all of `request` but its final blank line, so the connection is
   * busy (not idle) when shutdown starts, like a proxy's keep-alive connection mid-request.
   */
  async function pendingRequest(request: string) {
    const socket = net.connect(t.server.address.port, '127.0.0.1');
    await new Promise((resolve) => socket.once('connect', resolve));
    socket.write(request);
    let received = '';
    socket.on('data', (chunk: Buffer) => (received += chunk.toString()));
    const closed = new Promise((resolve) => socket.once('close', resolve));
    return {
      finish: async () => {
        socket.write('\r\n');
        await closed;
        return received;
      },
    };
  }

  it('refuses WebSocket upgrades and reports unhealthy once shutdown has started', async () => {
    const { boardId, tokens } = await seedBoard(t, ['owner']);
    await t.connect({ boardId, token: tokens[0]! }).synced;
    const health = await pendingRequest('GET /health HTTP/1.1\r\nHost: collab\r\n');
    const upgrade = await pendingRequest(
      'GET / HTTP/1.1\r\nHost: collab\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
        'Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n',
    );

    const stopped = t.server.destroy();
    const [healthResponse, upgradeResponse] = await Promise.all([
      health.finish(),
      upgrade.finish(),
    ]);
    await stopped;

    expect(healthResponse).toMatch(/^HTTP\/1\.1 503/);
    expect(healthResponse).toContain('"status":"draining"');
    expect(upgradeResponse).toMatch(/^HTTP\/1\.1 503/);
    expect(t.server.hocuspocus.getDocumentsCount()).toBe(0);
  });
});
