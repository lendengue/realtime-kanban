import { createCard, decodeBoardState, readBoard, updateCard } from '@realtime-kanban/board-doc';
import { schema } from '@realtime-kanban/db';
import {
  snapshotEventSchema,
  type SnapshotEvent,
  type SnapshotRequestInput,
} from '@realtime-kanban/shared';
import { asc, eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import type * as Y from 'yjs';

import { seedBoard, useCollabServer, type ConnectedClient } from './test/harness.js';

const firstColumnId = (doc: Y.Doc) => readBoard(doc).columns[0]!.id;
const activeTitles = (doc: Y.Doc) =>
  readBoard(doc).columns.flatMap((column) => column.cards.map((card) => card.title));

/** Collects the snapshot events a client receives over the stateless channel. */
function events(client: ConnectedClient): SnapshotEvent[] {
  const received: SnapshotEvent[] = [];
  client.provider.on('stateless', ({ payload }: { payload: string }) => {
    received.push(snapshotEventSchema.parse(JSON.parse(payload)));
  });
  return received;
}

let requestCounter = 0;

/** A request without its id (distributes over the union of request types). */
type Message<T = SnapshotRequestInput> = T extends unknown ? Omit<T, 'requestId'> : never;

/** Sends a request and resolves with the server's reply to it. */
function request(client: ConnectedClient, message: Message) {
  const requestId = `r${++requestCounter}`;
  const reply = new Promise<SnapshotEvent>((resolve) => {
    client.provider.on('stateless', ({ payload }: { payload: string }) => {
      const event = snapshotEventSchema.parse(JSON.parse(payload));
      if (event.type === 'snapshot:result' && event.requestId === requestId) resolve(event);
    });
  });
  client.provider.sendStateless(JSON.stringify({ ...message, requestId }));
  return reply;
}

describe('version history on the collab server', () => {
  const t = useCollabServer();

  const snapshots = (boardId: string) =>
    t.database.db
      .select()
      .from(schema.boardSnapshots)
      .where(eq(schema.boardSnapshots.boardId, boardId))
      .orderBy(asc(schema.boardSnapshots.createdAt));

  it('saves the live document as a named version and tells everyone', async () => {
    const { boardId, users, tokens } = await seedBoard(t, ['owner', 'member']);
    const alice = t.connect({ boardId, token: tokens[0]! });
    const bob = t.connect({ boardId, token: tokens[1]! });
    await Promise.all([alice.synced, bob.synced]);
    const bobEvents = events(bob);

    // Saved right after the edit: the version holds it even before it is persisted.
    createCard(alice.doc, { columnId: firstColumnId(alice.doc), title: 'Fresh', createdBy: 'a' });
    const reply = await request(alice, { type: 'snapshot:save', label: '  Before launch ' });
    expect(reply).toMatchObject({ type: 'snapshot:result', ok: true });

    const manual = (await snapshots(boardId)).filter((row) => row.kind === 'manual');
    expect(manual).toHaveLength(1);
    expect(manual[0]).toMatchObject({
      id: reply.type === 'snapshot:result' ? reply.snapshotId : '',
      label: 'Before launch',
      createdBy: users[0]!.id,
    });
    expect(activeTitles(decodeBoardState(manual[0]!.state))).toEqual(['Fresh']);
    await vi.waitFor(() => expect(bobEvents).toContainEqual({ type: 'snapshots:changed' }));
  });

  it('refuses to save or restore from a read-only connection', async () => {
    const { boardId, tokens } = await seedBoard(t, ['owner', 'viewer']);
    const viewer = t.connect({ boardId, token: tokens[1]! });
    await viewer.synced;

    const [save, restore] = await Promise.all([
      request(viewer, { type: 'snapshot:save' }),
      request(viewer, { type: 'snapshot:restore', snapshotId: crypto.randomUUID() }),
    ]);
    expect(save).toMatchObject({ ok: false, error: 'read-only' });
    expect(restore).toMatchObject({ ok: false, error: 'read-only' });
    expect((await snapshots(boardId)).filter((row) => row.kind !== 'auto')).toEqual([]);
  });

  it('restores a version for every client and keeps a copy of what it replaced', async () => {
    const { boardId, tokens } = await seedBoard(t, ['owner', 'member']);
    const alice = t.connect({ boardId, token: tokens[0]! });
    const bob = t.connect({ boardId, token: tokens[1]! });
    await Promise.all([alice.synced, bob.synced]);

    const card = createCard(alice.doc, {
      columnId: firstColumnId(alice.doc),
      title: 'Original',
      createdBy: 'a',
    });
    const saved = await request(alice, { type: 'snapshot:save' });
    const versionId = saved.type === 'snapshot:result' ? saved.snapshotId! : '';

    updateCard(alice.doc, card, { title: 'Edited' });
    createCard(alice.doc, { columnId: firstColumnId(alice.doc), title: 'Later', createdBy: 'a' });
    await vi.waitFor(() => expect(activeTitles(bob.doc)).toEqual(['Edited', 'Later']));

    const restored = await request(bob, { type: 'snapshot:restore', snapshotId: versionId });
    expect(restored).toMatchObject({ ok: true });
    for (const client of [alice, bob]) {
      await vi.waitFor(() => expect(activeTitles(client.doc)).toEqual(['Original']));
    }
    expect(readBoard(alice.doc).archivedCards.map((c) => c.title)).toEqual(['Later']);

    const backup = (await snapshots(boardId)).find((row) => row.kind === 'restore');
    expect(backup?.id).toBe(restored.type === 'snapshot:result' ? restored.snapshotId : '');
    expect(activeTitles(decodeBoardState(backup!.state))).toEqual(['Edited', 'Later']);
  });

  it('only restores versions of the same board', async () => {
    const first = await seedBoard(t, ['owner']);
    const second = await seedBoard(t, ['owner']);
    const other = t.connect({ boardId: second.boardId, token: second.tokens[0]! });
    await other.synced;
    const saved = await request(other, { type: 'snapshot:save' });

    const alice = t.connect({ boardId: first.boardId, token: first.tokens[0]! });
    await alice.synced;
    const reply = await request(alice, {
      type: 'snapshot:restore',
      snapshotId: saved.type === 'snapshot:result' ? saved.snapshotId! : '',
    });
    expect(reply).toMatchObject({ ok: false, error: 'not-found' });
  });

  it('takes one automatic version per interval of activity', async () => {
    const { boardId, tokens } = await seedBoard(t, ['owner']);
    const alice = t.connect({ boardId, token: tokens[0]! });
    await alice.synced;
    const aliceEvents = events(alice);

    createCard(alice.doc, { columnId: firstColumnId(alice.doc), title: 'One', createdBy: 'a' });
    await vi.waitFor(async () => expect(await snapshots(boardId)).toHaveLength(1), {
      timeout: 2000,
    });
    expect((await snapshots(boardId))[0]?.kind).toBe('auto');
    await vi.waitFor(() => expect(aliceEvents).toContainEqual({ type: 'snapshots:changed' }));

    // More edits within the interval are stored, but no second version is taken.
    createCard(alice.doc, { columnId: firstColumnId(alice.doc), title: 'Two', createdBy: 'a' });
    await vi.waitFor(
      async () => {
        const row = await t.database.db.query.boardDocuments.findFirst({
          where: eq(schema.boardDocuments.boardId, boardId),
        });
        expect(activeTitles(decodeBoardState(row!.state))).toEqual(['One', 'Two']);
      },
      { timeout: 2000 },
    );
    expect(await snapshots(boardId)).toHaveLength(1);
  });
});
