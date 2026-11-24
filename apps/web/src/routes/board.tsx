import { setBoardTitle } from '@realtime-kanban/board-doc';
import type { User, Workspace } from '@realtime-kanban/shared';
import { useQuery } from '@tanstack/react-query';
import { getRouteApi, Link } from '@tanstack/react-router';
import { Archive, ChevronLeft, Eye, History, Keyboard, Redo2, Tags, Undo2 } from 'lucide-react';
import { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { LoadError, Loading, WorkspaceNotFound } from '@/components/page-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { membersQuery } from '@/lib/queries';
import { useSession } from '@/lib/use-session';
import { useWorkspaceBySlug } from '@/lib/use-workspace';

import { ArchivedPanel } from '../board/archived-panel';
import { BoardCanvas } from '../board/board-canvas';
import { BoardDataProvider } from '../board/board-data-provider';
import { BoardToolbar } from '../board/board-toolbar';
import { ConnectionBadge } from '../board/connection-badge';
import { EMPTY_FILTER, filterColumns, isFilterActive, type BoardFilter } from '../board/filter';
import { InlineEdit } from '../board/inline-edit';
import { LabelsDialog } from '../board/labels-dialog';
import { local } from '../board/origin';
import { toPresenceUser, type PresenceUser } from '../board/presence';
import { PresenceAvatars } from '../board/presence-avatars';
import { useBoardConnection, type BoardConnection } from '../board/use-board-connection';
import { useBoardView } from '../board/use-board-view';
import { ShortcutsDialog } from '../board/shortcuts-dialog';
import { useBoardShortcuts } from '../board/use-board-shortcuts';
import { useUndo } from '../board/use-undo';
import { VersionHistory } from '../board/version-history';

const routeApi = getRouteApi('/authed/w/$workspaceSlug/b/$boardId');

export function BoardPage() {
  const session = useSession();
  // The board lives under the authenticated layout, so the user is always known here.
  if (session.status !== 'authenticated') return <Loading />;
  return <BoardRoute user={session.user} />;
}

function BoardRoute({ user }: { user: User }) {
  const { workspaceSlug, boardId } = routeApi.useParams();
  const { workspace, isPending, isError, error, refetch } = useWorkspaceBySlug(workspaceSlug);
  const self = useMemo(() => toPresenceUser(user), [user]);
  const connection = useBoardConnection(boardId, self);

  // With the cached workspace list (offline-first), the board also opens without a network.
  if (isPending) return <Loading />;
  if (isError && !workspace) return <LoadError error={error} onRetry={() => void refetch()} />;
  if (!workspace) return <WorkspaceNotFound />;
  if (!connection) return <Loading />;

  return (
    <Board
      boardId={boardId}
      connection={connection}
      workspace={workspace}
      workspaceSlug={workspaceSlug}
      self={self}
    />
  );
}

type Panel = 'archived' | 'history' | 'labels' | 'shortcuts';

function Board({
  boardId,
  connection,
  workspace,
  workspaceSlug,
  self,
}: {
  boardId: string;
  connection: BoardConnection;
  workspace: Workspace;
  workspaceSlug: string;
  self: PresenceUser;
}) {
  const { t } = useTranslation();
  const { readOnly, status, ready, doc, provider, awareness, undoManager } = connection;
  const view = useBoardView(doc);
  const members = useQuery(membersQuery(workspace.id));
  const { canUndo, canRedo, undo, redo } = useUndo(undoManager, ready && !readOnly);
  const [filter, setFilter] = useState<BoardFilter>(EMPTY_FILTER);
  const [panel, setPanel] = useState<Panel | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const total = view.columns.reduce((sum, column) => sum + column.cards.length, 0);
  const matching = useMemo(
    () =>
      isFilterActive(filter)
        ? filterColumns(view.columns, filter).reduce((sum, c) => sum + c.cards.length, 0)
        : total,
    [view.columns, filter, total],
  );

  const panelProps = (name: Panel) => ({
    open: panel === name,
    onOpenChange: (open: boolean) => setPanel(open ? name : null),
  });
  useBoardShortcuts({
    enabled: ready && status !== 'forbidden',
    canAddCards: !readOnly,
    onSearch: useCallback(() => searchRef.current?.focus(), []),
    onHelp: useCallback(() => setPanel('shortcuts'), []),
  });

  return (
    <BoardDataProvider members={members.data} labels={view.labels}>
      <div className="flex h-[calc(100vh-8rem)] flex-col gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <Button asChild variant="ghost" size="icon" aria-label={t('common.back')}>
            <Link to="/w/$workspaceSlug" params={{ workspaceSlug }}>
              <ChevronLeft />
            </Link>
          </Button>
          <h1 className="min-w-0 text-2xl font-semibold tracking-tight">
            {ready ? (
              <InlineEdit
                value={view.title}
                label={t('board.renameBoard')}
                disabled={readOnly}
                onSave={(title) => setBoardTitle(doc, title, local)}
              />
            ) : (
              '…'
            )}
          </h1>
          <ConnectionBadge status={status} />
          {ready && readOnly && status !== 'forbidden' && (
            <Badge variant="secondary">
              <Eye aria-hidden />
              {t('board.readOnly')}
            </Badge>
          )}

          <div className="ml-auto flex items-center gap-3">
            {!readOnly && (
              <div className="flex">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('board.undo')}
                  title={`${t('board.undo')} (Ctrl+Z)`}
                  disabled={!canUndo}
                  onClick={undo}
                >
                  <Undo2 />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('board.redo')}
                  title={`${t('board.redo')} (Ctrl+Shift+Z)`}
                  disabled={!canRedo}
                  onClick={redo}
                >
                  <Redo2 />
                </Button>
              </div>
            )}
            <div className="flex">
              <Button
                variant="ghost"
                size="sm"
                disabled={!ready}
                onClick={() => setPanel('archived')}
              >
                <Archive aria-hidden />
                {t('board.archived.button')}
                {ready && view.archivedCards.length > 0 && (
                  <span className="text-xs text-muted-foreground">{view.archivedCards.length}</span>
                )}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={!ready}
                onClick={() => setPanel('history')}
              >
                <History aria-hidden />
                {t('board.history.button')}
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('board.shortcuts.title')}
                title={`${t('board.shortcuts.title')} (?)`}
                onClick={() => setPanel('shortcuts')}
              >
                <Keyboard />
              </Button>
            </div>
            <PresenceAvatars awareness={awareness} self={self} />
          </div>
        </div>

        {ready && status !== 'forbidden' && (
          <div className="flex flex-wrap items-center gap-2">
            <BoardToolbar
              filter={filter}
              onFilterChange={setFilter}
              searchRef={searchRef}
              matching={matching}
              total={total}
            />
            <Button
              variant="ghost"
              size="sm"
              className="ml-auto h-8"
              onClick={() => setPanel('labels')}
            >
              <Tags aria-hidden />
              {t('board.labels.manage')}
            </Button>
          </div>
        )}

        {status === 'forbidden' ? (
          <p className="text-destructive">{t('board.forbidden')}</p>
        ) : ready ? (
          <BoardCanvas
            doc={doc}
            view={view}
            userId={self.id}
            readOnly={readOnly}
            awareness={awareness}
            filter={filter}
          />
        ) : (
          <Loading />
        )}

        {ready && (
          <>
            <ArchivedPanel doc={doc} view={view} readOnly={readOnly} {...panelProps('archived')} />
            <LabelsDialog doc={doc} readOnly={readOnly} {...panelProps('labels')} />
            <VersionHistory
              boardId={boardId}
              provider={provider}
              readOnly={readOnly}
              connected={status === 'online' || status === 'syncing'}
              {...panelProps('history')}
            />
          </>
        )}
        <ShortcutsDialog {...panelProps('shortcuts')} />
      </div>
    </BoardDataProvider>
  );
}
