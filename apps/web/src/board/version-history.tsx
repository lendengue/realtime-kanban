import type { HocuspocusProvider } from '@hocuspocus/provider';
import { decodeBoardState, readBoard, type BoardView } from '@realtime-kanban/board-doc';
import type { Snapshot } from '@realtime-kanban/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { History, RotateCcw, Save } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { FormError } from '@/components/form-error';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { queryKeys, snapshotQuery, snapshotsQuery } from '@/lib/queries';
import { cn } from '@/lib/utils';

import { BoardPreview } from './board-preview';
import {
  sendSnapshotRequest,
  SnapshotRequestError,
  useSnapshotsChanged,
} from './snapshot-requests';

interface VersionHistoryProps {
  boardId: string;
  provider: HocuspocusProvider;
  readOnly: boolean;
  /** Saving and restoring need the live connection to the collab server. */
  connected: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function decodeBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function useErrorText() {
  const { t } = useTranslation();
  return (error: unknown) =>
    error instanceof SnapshotRequestError
      ? t(`board.history.errors.${error.code}`)
      : t('common.unexpectedError');
}

function SnapshotTitle({ snapshot }: { snapshot: Snapshot }) {
  const { t } = useTranslation();
  if (snapshot.label) return <>{snapshot.label}</>;
  return <>{t(`board.history.kind.${snapshot.kind}`)}</>;
}

export function VersionHistory({
  boardId,
  provider,
  readOnly,
  connected,
  open,
  onOpenChange,
}: VersionHistoryProps) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const errorText = useErrorText();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const [confirming, setConfirming] = useState(false);

  const snapshots = useQuery({ ...snapshotsQuery(boardId), enabled: open });
  const selected = useQuery({
    ...snapshotQuery(boardId, selectedId ?? ''),
    enabled: open && selectedId !== null,
  });
  const preview: BoardView | null = useMemo(() => {
    if (!selected.data) return null;
    const doc = decodeBoardState(decodeBase64(selected.data.state));
    const view = readBoard(doc);
    doc.destroy();
    return view;
  }, [selected.data]);

  const refresh = useCallback(
    () => void queryClient.invalidateQueries({ queryKey: queryKeys.snapshots(boardId) }),
    [queryClient, boardId],
  );
  useSnapshotsChanged(provider, refresh);

  const save = useMutation({
    mutationFn: () => sendSnapshotRequest(provider, { type: 'snapshot:save', label }),
    onSuccess: (snapshotId) => {
      setLabel('');
      if (snapshotId) setSelectedId(snapshotId);
      refresh();
    },
  });
  const restore = useMutation({
    mutationFn: (snapshotId: string) =>
      sendSnapshotRequest(provider, { type: 'snapshot:restore', snapshotId }),
    onSuccess: () => {
      setConfirming(false);
      onOpenChange(false);
    },
  });

  const dateFormat = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  const canWrite = !readOnly && connected;

  const onSave = (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setConfirming(false);
          restore.reset();
        }
        onOpenChange(next);
      }}
    >
      <DialogContent className="max-h-[90vh] gap-4 overflow-hidden sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <History className="size-5" aria-hidden />
            {t('board.history.title')}
          </DialogTitle>
          <DialogDescription>{t('board.history.description')}</DialogDescription>
        </DialogHeader>

        <div className="grid min-h-0 gap-4 md:grid-cols-[18rem_1fr]">
          <div className="flex min-h-0 flex-col gap-3">
            {!readOnly && (
              <form className="grid gap-2" onSubmit={onSave}>
                <Input
                  value={label}
                  maxLength={80}
                  placeholder={t('board.history.labelPlaceholder')}
                  aria-label={t('board.history.labelPlaceholder')}
                  className="h-8"
                  onChange={(event) => setLabel(event.target.value)}
                />
                <Button type="submit" size="sm" disabled={!canWrite || save.isPending}>
                  <Save aria-hidden />
                  {t('board.history.save')}
                </Button>
                {!connected && (
                  <p className="text-xs text-muted-foreground">{t('board.history.offline')}</p>
                )}
                <FormError message={save.error ? errorText(save.error) : null} />
              </form>
            )}

            <ul
              className="flex max-h-[55vh] flex-col gap-1 overflow-y-auto"
              aria-label={t('board.history.versions')}
              data-testid="version-list"
            >
              {snapshots.isPending && (
                <li className="text-sm text-muted-foreground">{t('common.loading')}</li>
              )}
              {snapshots.data?.length === 0 && (
                <li className="text-sm text-muted-foreground">{t('board.history.empty')}</li>
              )}
              {snapshots.data?.map((snapshot) => (
                <li key={snapshot.id}>
                  <button
                    type="button"
                    aria-current={snapshot.id === selectedId || undefined}
                    className={cn(
                      'grid w-full gap-0.5 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                      snapshot.id === selectedId && 'bg-accent',
                    )}
                    onClick={() => {
                      setSelectedId(snapshot.id);
                      setConfirming(false);
                      restore.reset();
                    }}
                  >
                    <span className="truncate font-medium">
                      <SnapshotTitle snapshot={snapshot} />
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {dateFormat.format(new Date(snapshot.createdAt))}
                      {snapshot.author && ` · ${snapshot.author.name}`}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <div className="flex min-h-0 min-w-0 flex-col gap-3 overflow-y-auto">
            {selectedId === null ? (
              <p className="text-sm text-muted-foreground">{t('board.history.pick')}</p>
            ) : !preview ? (
              <p className="text-sm text-muted-foreground">
                {selected.isError ? t('common.unexpectedError') : t('common.loading')}
              </p>
            ) : (
              <>
                {!readOnly && (
                  <div className="flex flex-wrap items-center gap-2">
                    {confirming ? (
                      <>
                        <p className="text-sm">{t('board.history.confirm')}</p>
                        <Button
                          size="sm"
                          disabled={!canWrite || restore.isPending}
                          onClick={() => restore.mutate(selectedId)}
                        >
                          {t('board.history.restoreConfirm')}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>
                          {t('common.cancel')}
                        </Button>
                      </>
                    ) : (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!canWrite}
                        onClick={() => setConfirming(true)}
                      >
                        <RotateCcw aria-hidden />
                        {t('board.history.restore')}
                      </Button>
                    )}
                    <FormError message={restore.error ? errorText(restore.error) : null} />
                  </div>
                )}
                <BoardPreview view={preview} />
              </>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
