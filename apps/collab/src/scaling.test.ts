import { createCard, readBoard, updateCard } from '@realtime-kanban/board-doc';
import { schema } from '@realtime-kanban/db';
import { snapshotEventSchema, type SnapshotEvent } from '@realtime-kanban/shared';
import { eq } from 'drizzle-orm';
import { describe, expect, inject, it, vi } from 'vitest';
import * as Y from 'yjs';

import { seedBoard, useCollabServer, type ConnectedClient } from './test/harness.js';

const firstColumnId = (doc: Y.Doc) => readBoard(doc).columns[0]!.id;
const cardTitles = (doc: Y.Doc) =>
  readBoard(doc).columns.flatMap((column) => column.cards.map((card) => card.title));

/** Resolves with the first stateless event of `type` the client receives. */
const nextEvent = (client: ConnectedClient, type: SnapshotEvent['type']) =>
  new Promise<SnapshotEvent>((resolve) => {
    client.provider.on('stateless', ({ payload }: { payload: string }) => {
      const event = snapshotEventSchema.parse(JSON.parse(payload));
      if (event.type === type) resolve(event);
    });
  });

// Two instances on one Postgres and one Redis, as behind the load balancer in production.
describe('horizontal scaling (Redis)', () => {
  const t = useCollabServer({ redis: { url: inject('redisUrl') } });

  /** Alice on the harness instance, Bob on a second one. */
  async function twoInstances() {
    const seeded = await seedBoard(t, ['owner', 'member']);
    const second = await t.startServer({ redis: { url: inject('redisUrl') } });
    const alice = t.connect({ boardId: seeded.boardId, token: seeded.tokens[0]! });
    const bob = t.connect({ boardId: seeded.boardId, token: seeded.tokens[1]!, url: second.url });
    await Promise.all([alice.synced, bob.synced]);
    return { ...seeded, second, alice, bob };
  }

  it('syncs edits between clients connected to different instances', async () => {
    const { users, alice, bob, second } = await twoInstances();
    expect(t.server.hocuspocus.getConnectionsCount()).toBe(1);
    expect(second.server.hocuspocus.getConnectionsCount()).toBe(1);

    createCard(alice.doc, {
      columnId: firstColumnId(alice.doc),
      title: 'From instance 1',
      createdBy: users[0]!.id,
    });
    await vi.waitFor(() => expect(cardTitles(bob.doc)).toEqual(['From instance 1']));

    createCard(bob.doc, {
      columnId: firstColumnId(bob.doc),
      title: 'From instance 2',
      createdBy: users[1]!.id,
    });
    await vi.waitFor(() =>
      expect(cardTitles(alice.doc)).toEqual(['From instance 1', 'From instance 2']),
    );
    expect(readBoard(alice.doc)).toEqual(readBoard(bob.doc));
  });

  it('converges when both instances apply concurrent edits to the same card', async () => {
    const { users, alice, bob } = await twoInstances();
    const cardId = createCard(alice.doc, {
      columnId: firstColumnId(alice.doc),
      title: 'Original',
      createdBy: users[0]!.id,
    });
    await vi.waitFor(() => expect(cardTitles(bob.doc)).toEqual(['Original']));

    updateCard(alice.doc, cardId, { title: 'Alice' });
    updateCard(bob.doc, cardId, { title: 'Bob' });

    await vi.waitFor(() => {
      expect(cardTitles(alice.doc)).toHaveLength(1);
      expect(Y.encodeStateVector(alice.doc)).toEqual(Y.encodeStateVector(bob.doc));
      expect(readBoard(alice.doc)).toEqual(readBoard(bob.doc));
    });
  });

  it('shares presence across instances', async () => {
    const { alice, bob } = await twoInstances();
    alice.provider.setAwarenessField('user', { id: 'alice', name: 'Alice' });

    await vi.waitFor(() => {
      const names = [...bob.provider.awareness!.getStates().values()].map(
        (state) => (state.user as { name?: string } | undefined)?.name,
      );
      expect(names).toContain('Alice');
    });
  });

  it('relays version events and restores to clients of the other instance', async () => {
    const { users, alice, bob } = await twoInstances();
    createCard(alice.doc, {
      columnId: firstColumnId(alice.doc),
      title: 'Before',
      createdBy: users[0]!.id,
    });
    await vi.waitFor(() => expect(cardTitles(bob.doc)).toEqual(['Before']));

    const changed = nextEvent(bob, 'snapshots:changed');
    const saved = nextEvent(alice, 'snapshot:result');
    alice.provider.sendStateless(JSON.stringify({ type: 'snapshot:save', requestId: 'save' }));
    const result = await saved;
    await changed;
    if (result.type !== 'snapshot:result' || !result.ok) throw new Error('save failed');

    createCard(bob.doc, {
      columnId: firstColumnId(bob.doc),
      title: 'After',
      createdBy: users[1]!.id,
    });
    await vi.waitFor(() => expect(cardTitles(alice.doc)).toEqual(['Before', 'After']));

    // Alice's instance restores; Bob, on the other one, sees the result.
    alice.provider.sendStateless(
      JSON.stringify({
        type: 'snapshot:restore',
        requestId: 'restore',
        snapshotId: result.snapshotId,
      }),
    );
    await vi.waitFor(() => expect(cardTitles(bob.doc)).toEqual(['Before']));
  });

  it('persists edits made on either instance', async () => {
    const { boardId, users, alice, bob } = await twoInstances();
    createCard(alice.doc, {
      columnId: firstColumnId(alice.doc),
      title: 'A',
      createdBy: users[0]!.id,
    });
    createCard(bob.doc, { columnId: firstColumnId(bob.doc), title: 'B', createdBy: users[1]!.id });

    await vi.waitFor(
      async () => {
        const [row] = await t.database.db
          .select()
          .from(schema.boardDocuments)
          .where(eq(schema.boardDocuments.boardId, boardId));
        const stored = new Y.Doc();
        Y.applyUpdate(stored, row!.state);
        expect(cardTitles(stored).sort()).toEqual(['A', 'B']);
      },
      { timeout: 5000, interval: 100 },
    );
  });

  it('lets clients of a stopped instance continue on the other one', async () => {
    const { boardId, tokens, users, alice, bob, second } = await twoInstances();
    createCard(bob.doc, {
      columnId: firstColumnId(bob.doc),
      title: 'Written on instance 2',
      createdBy: users[1]!.id,
    });
    await vi.waitFor(() => expect(cardTitles(alice.doc)).toEqual(['Written on instance 2']));

    await second.server.destroy();

    // Behind the load balancer, Bob's reconnect lands on the remaining instance.
    const rejoined = t.connect({ boardId, token: tokens[1]! });
    await rejoined.synced;
    expect(cardTitles(rejoined.doc)).toEqual(['Written on instance 2']);
  });
});
