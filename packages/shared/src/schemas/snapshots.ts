import { z } from 'zod';

import { idSchema, isoDateTimeSchema } from './common.js';

/**
 * - `auto`: taken by the collab server after every 30 minutes of activity on a board
 * - `manual`: "Save version"
 * - `restore`: the state right before someone restored an older version (so a restore can be
 *   undone by restoring this one)
 */
export const SNAPSHOT_KINDS = ['auto', 'manual', 'restore'] as const;
export type SnapshotKind = (typeof SNAPSHOT_KINDS)[number];

export const snapshotLabelSchema = z.string().trim().max(80);

export const snapshotSchema = z.object({
  id: idSchema,
  boardId: idSchema,
  kind: z.enum(SNAPSHOT_KINDS),
  label: z.string().nullable(),
  /** `null` for automatic snapshots, or when the author's account no longer exists. */
  author: z.object({ id: idSchema, name: z.string() }).nullable(),
  createdAt: isoDateTimeSchema,
});
export type Snapshot = z.infer<typeof snapshotSchema>;

export const snapshotListResponseSchema = z.object({ snapshots: z.array(snapshotSchema) });

export const snapshotDetailResponseSchema = z.object({
  snapshot: snapshotSchema.extend({
    /** `Y.encodeStateAsUpdate` of the board at that time, base64-encoded. */
    state: z.base64(),
  }),
});

// ------------------------------------------------------- collab stateless messages

/**
 * Saving and restoring versions go through the collaboration server, which holds the live
 * document: a version saved there includes edits that are not persisted yet, and a restore is
 * applied to the document everyone is connected to (ADR 0023). Messages are JSON strings sent
 * with Hocuspocus' stateless channel.
 */
const requestIdSchema = z.string().min(1).max(64);

export const snapshotRequestSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('snapshot:save'),
    requestId: requestIdSchema,
    label: snapshotLabelSchema
      .nullable()
      .default(null)
      .transform((label) => (label === '' ? null : label)),
  }),
  z.object({
    type: z.literal('snapshot:restore'),
    requestId: requestIdSchema,
    snapshotId: idSchema,
  }),
]);
/** What a client sends. */
export type SnapshotRequestInput = z.input<typeof snapshotRequestSchema>;
/** What the server works with after validation. */
export type SnapshotRequest = z.output<typeof snapshotRequestSchema>;

export const SNAPSHOT_ERRORS = ['read-only', 'not-found', 'failed'] as const;
export type SnapshotError = (typeof SNAPSHOT_ERRORS)[number];

export const snapshotEventSchema = z.discriminatedUnion('type', [
  /** Reply to one request, sent only to the connection that made it. */
  z.object({
    type: z.literal('snapshot:result'),
    requestId: requestIdSchema,
    ok: z.boolean(),
    snapshotId: idSchema.optional(),
    error: z.enum(SNAPSHOT_ERRORS).optional(),
  }),
  /** Broadcast to everyone on the board when a snapshot was taken (lists can refetch). */
  z.object({ type: z.literal('snapshots:changed') }),
]);
export type SnapshotEvent = z.infer<typeof snapshotEventSchema>;
