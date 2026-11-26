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
