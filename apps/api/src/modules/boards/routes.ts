import { createInitialBoardState } from '@realtime-kanban/board-doc';
import { schema } from '@realtime-kanban/db';
import {
  boardListResponseSchema,
  boardResponseSchema,
  createBoardBodySchema,
  errorResponseSchema,
  idSchema,
  listBoardsQuerySchema,
  snapshotDetailResponseSchema,
  snapshotListResponseSchema,
  updateBoardBodySchema,
  type Permission,
} from '@realtime-kanban/shared';
import { and, asc, desc, eq, isNotNull, isNull } from 'drizzle-orm';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';

import type { AppContext } from '../../context.js';
import { createAuthenticate, requireUserId } from '../../lib/authenticate.js';
import { notFound } from '../../lib/errors.js';
import { toBoard, toSnapshot } from '../../lib/mappers.js';
import { requireWorkspacePermission } from '../workspaces/access.js';

const SNAPSHOT_PAGE = 200;

const errors = {
  400: errorResponseSchema,
  401: errorResponseSchema,
  403: errorResponseSchema,
  404: errorResponseSchema,
};

export function boardRoutes(ctx: AppContext): FastifyPluginCallbackZod {
  return (app, _options, done) => {
    const { db } = ctx;
    app.addHook('preHandler', createAuthenticate(ctx.accessTokens));

    const common = { tags: ['boards'], security: [{ bearerAuth: [] }] };

    /** Loads a board and checks the user's permission in its workspace. */
    const requireBoard = async (boardId: string, userId: string, permission: Permission) => {
      const board = await db.query.boards.findFirst({ where: eq(schema.boards.id, boardId) });
      if (!board) throw notFound('Board');
      try {
        await requireWorkspacePermission(db, board.workspaceId, userId, permission);
      } catch (error) {
        // Do not reveal that the board exists to non-members.
        if (error instanceof Error && 'statusCode' in error && error.statusCode === 404) {
          throw notFound('Board');
        }
        throw error;
      }
      return board;
    };

    const updateBoard = async (
      boardId: string,
      values: Partial<typeof schema.boards.$inferInsert>,
    ) => {
      const [updated] = await db
        .update(schema.boards)
        .set({ ...values, updatedAt: new Date() })
        .where(eq(schema.boards.id, boardId))
        .returning();
      if (!updated) throw notFound('Board');
      return { board: toBoard(updated) };
    };

    app.get(
      '/workspaces/:id/boards',
      {
        schema: {
          ...common,
          summary: 'List boards of a workspace',
          params: z.object({ id: idSchema }),
          querystring: listBoardsQuerySchema,
          response: { 200: boardListResponseSchema, ...errors },
        },
      },
      async (request) => {
        const { id } = request.params;
        await requireWorkspacePermission(db, id, requireUserId(request), 'workspace:view');
        const rows = await db
          .select()
          .from(schema.boards)
          .where(
            and(
              eq(schema.boards.workspaceId, id),
              request.query.archived
                ? isNotNull(schema.boards.archivedAt)
                : isNull(schema.boards.archivedAt),
            ),
          )
          .orderBy(asc(schema.boards.createdAt));
        return { boards: rows.map(toBoard) };
      },
    );

    app.post(
      '/workspaces/:id/boards',
      {
        schema: {
          ...common,
          summary: 'Create a board (owner, admin, member)',
          params: z.object({ id: idSchema }),
          body: createBoardBodySchema,
          response: { 201: boardResponseSchema, ...errors },
        },
      },
      async (request, reply) => {
        const userId = requireUserId(request);
        await requireWorkspacePermission(db, request.params.id, userId, 'boards:manage');
        // The board row and its initial Yjs document (default columns) are created together.
        const board = await db.transaction(async (tx) => {
          const [created] = await tx
            .insert(schema.boards)
            .values({
              workspaceId: request.params.id,
              title: request.body.title,
              createdBy: userId,
            })
            .returning();
          if (!created) throw new Error('Board insert returned no row');
          await tx
            .insert(schema.boardDocuments)
            .values({ boardId: created.id, state: createInitialBoardState(created.title) });
          return created;
        });
        return reply.status(201).send({ board: toBoard(board) });
      },
    );

    const boardParams = z.object({ id: idSchema });

    app.patch(
      '/boards/:id',
      {
        schema: {
          ...common,
          summary: 'Rename a board (owner, admin, member)',
          params: boardParams,
          body: updateBoardBodySchema,
          response: { 200: boardResponseSchema, ...errors },
        },
      },
      async (request) => {
        await requireBoard(request.params.id, requireUserId(request), 'boards:manage');
        return updateBoard(request.params.id, { title: request.body.title });
      },
    );

    app.post(
      '/boards/:id/archive',
      {
        schema: {
          ...common,
          summary: 'Archive a board (owner, admin, member)',
          params: boardParams,
          response: { 200: boardResponseSchema, ...errors },
        },
      },
      async (request) => {
        const board = await requireBoard(
          request.params.id,
          requireUserId(request),
          'boards:manage',
        );
        return updateBoard(board.id, { archivedAt: board.archivedAt ?? new Date() });
      },
    );

    app.post(
      '/boards/:id/restore',
      {
        schema: {
          ...common,
          summary: 'Restore an archived board (owner, admin, member)',
          params: boardParams,
          response: { 200: boardResponseSchema, ...errors },
        },
      },
      async (request) => {
        await requireBoard(request.params.id, requireUserId(request), 'boards:manage');
        return updateBoard(request.params.id, { archivedAt: null });
      },
    );

    // Version history. Snapshots are taken by the collab server, which holds the live document
    // (automatically, or on request over the WebSocket); the API only reads them (ADR 0023).
    const snapshotWithAuthor = (withState: boolean) =>
      db
        .select({
          id: schema.boardSnapshots.id,
          boardId: schema.boardSnapshots.boardId,
          kind: schema.boardSnapshots.kind,
          label: schema.boardSnapshots.label,
          createdBy: schema.boardSnapshots.createdBy,
          createdAt: schema.boardSnapshots.createdAt,
          ...(withState && { state: schema.boardSnapshots.state }),
          authorName: schema.users.name,
        })
        .from(schema.boardSnapshots)
        .leftJoin(schema.users, eq(schema.users.id, schema.boardSnapshots.createdBy));

    app.get(
      '/boards/:id/snapshots',
      {
        schema: {
          ...common,
          summary: `List a board's saved versions, newest first (latest ${SNAPSHOT_PAGE})`,
          params: boardParams,
          response: { 200: snapshotListResponseSchema, ...errors },
        },
      },
      async (request) => {
        const board = await requireBoard(
          request.params.id,
          requireUserId(request),
          'workspace:view',
        );
        const rows = await snapshotWithAuthor(false)
          .where(eq(schema.boardSnapshots.boardId, board.id))
          .orderBy(desc(schema.boardSnapshots.createdAt), desc(schema.boardSnapshots.id))
          .limit(SNAPSHOT_PAGE);
        return { snapshots: rows.map((row) => toSnapshot(row, row.authorName)) };
      },
    );

    app.get(
      '/boards/:id/snapshots/:snapshotId',
      {
        schema: {
          ...common,
          summary: 'Get a saved version with its encoded Yjs state',
          params: z.object({ id: idSchema, snapshotId: idSchema }),
          response: { 200: snapshotDetailResponseSchema, ...errors },
        },
      },
      async (request) => {
        const board = await requireBoard(
          request.params.id,
          requireUserId(request),
          'workspace:view',
        );
        const [row] = await snapshotWithAuthor(true).where(
          and(
            eq(schema.boardSnapshots.boardId, board.id),
            eq(schema.boardSnapshots.id, request.params.snapshotId),
          ),
        );
        if (!row?.state) throw notFound('Snapshot');
        return {
          snapshot: {
            ...toSnapshot(row, row.authorName),
            state: Buffer.from(row.state).toString('base64'),
          },
        };
      },
    );
    done();
  };
}
