import { schema, type Database } from '@realtime-kanban/db';
import type { SnapshotKind } from '@realtime-kanban/shared';
import { and, eq, gt, sql } from 'drizzle-orm';

export interface NewSnapshot {
  boardId: string;
  state: Uint8Array;
  kind: SnapshotKind;
  label?: string | null;
  createdBy?: string | null;
}

/** Stores a version of a board and returns its id. */
export async function createSnapshot(db: Database, snapshot: NewSnapshot): Promise<string> {
  const [row] = await db
    .insert(schema.boardSnapshots)
    .values(snapshot)
    .returning({ id: schema.boardSnapshots.id });
  if (!row) throw new Error('Snapshot insert returned no row');
  return row.id;
}

/**
 * Takes an automatic snapshot unless the board already has one (of any kind) younger than
 * `intervalMs`. Called after every store, so a board being edited gets one version per interval
 * of activity and an idle board gets none. The check and the insert are one statement, so two
 * instances storing the same board at once do not both insert.
 */
export async function createAutoSnapshotIfDue(
  db: Database,
  boardId: string,
  state: Uint8Array,
  intervalMs: number,
): Promise<boolean> {
  const since = new Date(Date.now() - intervalMs);
  const recent = db
    .select({ one: sql`1` })
    .from(schema.boardSnapshots)
    .where(
      and(eq(schema.boardSnapshots.boardId, boardId), gt(schema.boardSnapshots.createdAt, since)),
    );
  const result = await db.execute(sql`
    INSERT INTO ${schema.boardSnapshots} (board_id, state, kind)
    SELECT ${boardId}, ${Buffer.from(state)}, 'auto'
    WHERE NOT EXISTS (${recent})
  `);
  return (result.rowCount ?? 0) > 0;
}

/** Encoded state of a snapshot that belongs to `boardId`, or `null`. */
export async function loadSnapshotState(
  db: Database,
  boardId: string,
  snapshotId: string,
): Promise<Uint8Array | null> {
  const row = await db.query.boardSnapshots.findFirst({
    columns: { state: true },
    where: and(
      eq(schema.boardSnapshots.id, snapshotId),
      eq(schema.boardSnapshots.boardId, boardId),
    ),
  });
  return row?.state ?? null;
}
