import { createCard, initializeBoard, readBoard } from '@realtime-kanban/board-doc';
import { schema } from '@realtime-kanban/db';
import type { Snapshot } from '@realtime-kanban/shared';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';

import { createBoard, workspaceWithAllRoles } from '../../test/fixtures.js';
import { useTestApp, type TestUser } from '../../test/harness.js';

function boardState(cardTitle: string): Uint8Array {
  const doc = new Y.Doc();
  initializeBoard(doc, { title: 'Board' });
  const columnId = readBoard(doc).columns[0]!.id;
  createCard(doc, { columnId, title: cardTitle, createdBy: 'someone' });
  return Y.encodeStateAsUpdate(doc);
}

describe('board snapshots', () => {
  const t = useTestApp();

  const get = (user: TestUser, url: string) =>
    t.app.inject({ method: 'GET', url: `/api/v1${url}`, headers: user.headers });

  /** Snapshots are written by the collab server; tests insert them directly. */
  const insertSnapshots = (rows: (typeof schema.boardSnapshots.$inferInsert)[]) =>
    t.database.db.insert(schema.boardSnapshots).values(rows).returning();

  it('lists versions newest first, with their author', async () => {
    const { workspace, owner, viewer } = await workspaceWithAllRoles(t.app, t.lastAcceptUrl);
    const board = await createBoard(t.app, owner, workspace.id);
    await insertSnapshots([
      {
        boardId: board.id,
        state: boardState('v1'),
        kind: 'auto',
        createdAt: new Date('2026-01-01T10:00:00Z'),
      },
      {
        boardId: board.id,
        state: boardState('v2'),
        kind: 'manual',
        label: 'Before launch',
        createdBy: owner.user.id,
        createdAt: new Date('2026-01-01T11:00:00Z'),
      },
    ]);

    // Viewers can browse the history (restoring is a write, done through the collab server).
    const response = await get(viewer, `/boards/${board.id}/snapshots`);
    expect(response.statusCode).toBe(200);
    const { snapshots } = response.json<{ snapshots: Snapshot[] }>();
    expect(snapshots).toEqual([
      {
        id: expect.any(String),
        boardId: board.id,
        kind: 'manual',
        label: 'Before launch',
        author: { id: owner.user.id, name: owner.user.name },
        createdAt: '2026-01-01T11:00:00.000Z',
      },
      expect.objectContaining({ kind: 'auto', label: null, author: null }),
    ]);
    expect(snapshots[0]).not.toHaveProperty('state');
  });

  it('returns one version with its encoded state', async () => {
    const { workspace, owner, member } = await workspaceWithAllRoles(t.app, t.lastAcceptUrl);
    const board = await createBoard(t.app, owner, workspace.id);
    const [snapshot] = await insertSnapshots([
      { boardId: board.id, state: boardState('Saved card'), kind: 'manual' },
    ]);

    const response = await get(member, `/boards/${board.id}/snapshots/${snapshot!.id}`);
    expect(response.statusCode).toBe(200);
    const body = response.json<{ snapshot: Snapshot & { state: string } }>();
    expect(body.snapshot).toMatchObject({ id: snapshot!.id, kind: 'manual', author: null });

    const doc = new Y.Doc();
    Y.applyUpdate(doc, Buffer.from(body.snapshot.state, 'base64'));
    expect(readBoard(doc).columns[0]?.cards.map((card) => card.title)).toEqual(['Saved card']);
  });

  it('hides versions of other boards and from non-members', async () => {
    const { workspace, owner, outsider } = await workspaceWithAllRoles(t.app, t.lastAcceptUrl);
    const board = await createBoard(t.app, owner, workspace.id);
    const other = await createBoard(t.app, owner, workspace.id, 'Other');
    const [snapshot] = await insertSnapshots([
      { boardId: other.id, state: boardState('x'), kind: 'auto' },
    ]);

    const responses = await Promise.all([
      get(owner, `/boards/${board.id}/snapshots/${snapshot!.id}`),
      get(outsider, `/boards/${other.id}/snapshots`),
      get(outsider, `/boards/${other.id}/snapshots/${snapshot!.id}`),
    ]);
    expect(responses.map((r) => r.statusCode)).toEqual([404, 404, 404]);
    expect(responses[0].json()).toMatchObject({ error: { message: 'Snapshot not found' } });
  });
});
