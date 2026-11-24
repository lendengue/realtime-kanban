import type { BoardView } from '@realtime-kanban/board-doc';
import { CheckSquare } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { DueDateBadge, LabelChip } from './card-fields';

/** Static, read-only rendering of a board (used to preview saved versions). */
export function BoardPreview({ view }: { view: BoardView }) {
  const { t } = useTranslation();
  const labels = new Map(view.labels.map((label) => [label.id, label]));

  return (
    <div className="grid gap-3" data-testid="version-preview">
      <p className="font-semibold">{view.title}</p>
      <div className="flex items-start gap-3 overflow-x-auto pb-2">
        {view.columns.map((column) => (
          <section
            key={column.id}
            aria-label={column.title}
            className="flex w-52 shrink-0 flex-col gap-2 rounded-lg border bg-muted/60 p-2"
          >
            <h3 className="px-1 text-sm font-semibold">
              {column.title}{' '}
              <span className="text-xs font-normal text-muted-foreground">
                {column.cards.length}
              </span>
            </h3>
            <ul className="flex flex-col gap-1.5">
              {column.cards.map((card) => {
                const done = card.checklist.filter((item) => item.done).length;
                return (
                  <li key={card.id} className="rounded-md border bg-card p-2 text-xs shadow-xs">
                    {card.labels.length > 0 && (
                      <div className="mb-1 flex flex-wrap gap-1">
                        {card.labels.flatMap((id) => {
                          const label = labels.get(id);
                          return label
                            ? [<LabelChip key={id} label={label} className="px-1 py-0" />]
                            : [];
                        })}
                      </div>
                    )}
                    <p className="break-words">{card.title}</p>
                    {(card.dueDate !== null || card.checklist.length > 0) && (
                      <div className="mt-1 flex items-center gap-2 text-muted-foreground">
                        {card.dueDate && <DueDateBadge dueDate={card.dueDate} />}
                        {card.checklist.length > 0 && (
                          <span className="flex items-center gap-1">
                            <CheckSquare className="size-3" aria-hidden />
                            {done}/{card.checklist.length}
                          </span>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
      {view.archivedCards.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {t('board.history.archivedCount', { count: view.archivedCards.length })}
        </p>
      )}
    </div>
  );
}
