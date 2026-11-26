import { createCard, getCardDescription, readBoard } from '@realtime-kanban/board-doc';
import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

import {
  ConnectionLimiter,
  DOCUMENT_TOO_LARGE,
  DocumentSizeGuard,
  TOO_MANY_CONNECTIONS,
} from './limits.js';
import { seedBoard, useCollabServer, type ConnectedClient } from './test/harness.js';

const firstColumnId = (doc: Y.Doc) => readBoard(doc).columns[0]!.id;
const cardTitles = (doc: Y.Doc) =>
  readBoard(doc).columns.flatMap((column) => column.cards.map((card) => card.title));

/** Creates a card whose description holds `bytes` characters (titles are capped at 500). */
function createLargeCard(doc: Y.Doc, createdBy: string, bytes: number) {
  // One transaction, so the card and its description travel in a single update.
  doc.transact(() => {
    const cardId = createCard(doc, { columnId: firstColumnId(doc), title: 'Large', createdBy });
    const paragraph = new Y.XmlText();
    paragraph.insert(0, 'x'.repeat(bytes));
    getCardDescription(doc, cardId).insert(0, [paragraph]);
  });
}

/** Resolves with the next close the client sees (code and reason). */
const nextClose = (client: ConnectedClient) =>
  new Promise<{ code: number; reason: string }>((resolve) => {
    client.provider.on('close', ({ event }: { event: { code: number; reason: string } }) =>
      resolve({ code: event.code, reason: event.reason }),
    );
  });

describe('ConnectionLimiter', () => {
  it('counts connections by key and frees them on close', () => {
    const limiter = new ConnectionLimiter(2);
    limiter.opened('u', 'a');
    limiter.opened('u', 'b');
    expect(() => limiter.check('u')).toThrow(TOO_MANY_CONNECTIONS);
    expect(() => limiter.check('other')).not.toThrow();

    limiter.closed('u', 'a');
    // A close for a connection that never opened does not free a slot twice.
    limiter.closed('u', 'never-opened');
    expect(limiter.count('u')).toBe(1);
    expect(() => limiter.check('u')).not.toThrow();
  });
});

describe('DocumentSizeGuard', () => {
  it('adds incoming updates to the measured size and resets on measure', () => {
    const guard = new DocumentSizeGuard(100);
    guard.measured('d', 60);
    guard.accept('d', 30);
    expect(() => guard.accept('d', 20)).toThrow(DOCUMENT_TOO_LARGE);
    // A store reports the real size, which is usually smaller than the running bound.
    guard.measured('d', 50);
    expect(() => guard.accept('d', 20)).not.toThrow();
  });
});

describe('collab server limits', () => {
  const t = useCollabServer({
    maxMessageBytes: 64 * 1024,
    maxDocumentBytes: 32 * 1024,
    maxConnectionsPerUser: 2,
  });

  it('closes the socket of a client that sends a message over the size limit', async () => {
    const { boardId, users, tokens } = await seedBoard(t, ['owner', 'member']);
    const alice = t.connect({ boardId, token: tokens[0]! });
    const bob = t.connect({ boardId, token: tokens[1]! });
    await Promise.all([alice.synced, bob.synced]);

    const closed = nextClose(alice);
    createLargeCard(alice.doc, users[0]!.id, 100 * 1024);
    // 1009: "message too big" (RFC 6455).
    expect((await closed).code).toBe(1009);
    expect(cardTitles(bob.doc)).toEqual([]);
  });

  it('rejects updates that would take the document over the size limit', async () => {
    const { boardId, users, tokens } = await seedBoard(t, ['owner', 'member']);
    const alice = t.connect({ boardId, token: tokens[0]! });
    const bob = t.connect({ boardId, token: tokens[1]! });
    await Promise.all([alice.synced, bob.synced]);

    createCard(alice.doc, {
      columnId: firstColumnId(alice.doc),
      title: 'Small',
      createdBy: users[0]!.id,
    });
    await vi.waitFor(() => expect(cardTitles(bob.doc)).toEqual(['Small']));

    const closed = nextClose(alice);
    createLargeCard(alice.doc, users[0]!.id, 40 * 1024);
    expect((await closed).reason).toBe(DOCUMENT_TOO_LARGE);
    expect(cardTitles(bob.doc)).toEqual(['Small']);
  });

  it('limits the connections one user can open', async () => {
    const { boardId, tokens } = await seedBoard(t, ['owner', 'member']);
    const first = t.connect({ boardId, token: tokens[0]! });
    const second = t.connect({ boardId, token: tokens[0]! });
    await Promise.all([first.synced, second.synced]);

    const third = t.connect({ boardId, token: tokens[0]! });
    expect(await third.authFailure).toBe(TOO_MANY_CONNECTIONS);
    third.provider.destroy();

    // Other users are not affected...
    await t.connect({ boardId, token: tokens[1]! }).synced;

    // ...and closing a connection frees a slot.
    first.provider.destroy();
    await vi.waitFor(() => expect(t.server.hocuspocus.getConnectionsCount()).toBe(2));
    await t.connect({ boardId, token: tokens[0]! }).synced;
  });
});

describe('metrics', () => {
  const t = useCollabServer({ metricsToken: 'metrics-token-for-tests' });
  const metricsUrl = () => t.url.replace('ws://', 'http://') + '/metrics';

  it('exposes connections and loaded documents in the Prometheus format', async () => {
    const { boardId, tokens } = await seedBoard(t, ['owner', 'member']);
    await Promise.all([
      t.connect({ boardId, token: tokens[0]! }).synced,
      t.connect({ boardId, token: tokens[1]! }).synced,
    ]);

    const response = await fetch(metricsUrl(), {
      headers: { authorization: 'Bearer metrics-token-for-tests' },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toMatch(/^text\/plain/);
    const body = await response.text();
    expect(body).toMatch(/^collab_connections 2$/m);
    expect(body).toMatch(/^collab_documents_loaded 1$/m);
    expect(body).toContain('process_cpu_seconds_total');
  });

  it('requires the token when one is configured', async () => {
    expect((await fetch(metricsUrl())).status).toBe(401);
  });
});
