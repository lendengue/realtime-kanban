import { restoreCard, restoreColumn, type BoardView } from '@realtime-kanban/board-doc';
import { ArchiveRestore } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type * as Y from 'yjs';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

import { local } from './origin';

interface ArchivedPanelProps {
  doc: Y.Doc;
  view: BoardView;
  readOnly: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Archived cards and columns, with restore. */
export function ArchivedPanel({ doc, view, readOnly, open, onOpenChange }: ArchivedPanelProps) {
  const { t } = useTranslation();
  const columnTitles = new Map(
    [...view.columns, ...view.archivedColumns].map((column) => [column.id, column.title]),
  );
  const empty = view.archivedCards.length === 0 && view.archivedColumns.length === 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg" data-testid="archived">
        <DialogHeader>
          <DialogTitle>{t('board.archived.title')}</DialogTitle>
          <DialogDescription>{t('board.archived.description')}</DialogDescription>
        </DialogHeader>

        {empty && <p className="text-sm text-muted-foreground">{t('board.archived.empty')}</p>}

        {view.archivedColumns.length > 0 && (
          <section className="grid gap-2">
            <h3 className="text-sm font-medium">{t('board.archived.columns')}</h3>
            <ul className="grid gap-1">
              {view.archivedColumns.map((column) => (
                <li
                  key={column.id}
                  className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm"
                >
                  <span className="min-w-0 flex-1 truncate font-medium">{column.title}</span>
                  {!readOnly && (
                    <Button
                      size="sm"
                      variant="outline"
                      aria-label={`${t('board.archived.restore')}: ${column.title}`}
                      onClick={() => restoreColumn(doc, column.id, local)}
                    >
                      <ArchiveRestore aria-hidden />
                      {t('board.archived.restore')}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {view.archivedCards.length > 0 && (
          <section className="grid gap-2">
            <h3 className="text-sm font-medium">{t('board.archived.cards')}</h3>
            <ul className="grid gap-1">
              {view.archivedCards.map((card) => (
                <li
                  key={card.id}
                  className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm"
                  data-testid="archived-card"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{card.title}</p>
                    {columnTitles.has(card.columnId) && (
                      <p className="truncate text-xs text-muted-foreground">
                        {t('board.cardDialog.inColumn', {
                          column: columnTitles.get(card.columnId),
                        })}
                      </p>
                    )}
                  </div>
                  {!readOnly && view.columns.length > 0 && (
                    <Button
                      size="sm"
                      variant="outline"
                      aria-label={`${t('board.archived.restore')}: ${card.title}`}
                      onClick={() => restoreCard(doc, card.id, local)}
                    >
                      <ArchiveRestore aria-hidden />
                      {t('board.archived.restore')}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
      </DialogContent>
    </Dialog>
  );
}
