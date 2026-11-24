import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { CardView, ColumnView } from '@realtime-kanban/board-doc';
import { Archive, Gauge, GripVertical, MoreHorizontal } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

import { AddCard } from './add-card';
import { CardItem } from './card-item';
import { cardDragId, columnDragId } from './dnd';
import { InlineEdit } from './inline-edit';
import type { PresenceUser } from './presence';

const NO_EDITORS: PresenceUser[] = [];

interface ColumnItemProps {
  column: ColumnView;
  /** The cards to show: all of them, or the ones matching the board filter. */
  cards: CardView[];
  readOnly: boolean;
  editorsByCard: Record<string, PresenceUser[]>;
  onOpenCard: (cardId: string) => void;
  onRename: (columnId: string, title: string) => void;
  onArchive: (columnId: string) => void;
  onSetWipLimit: (columnId: string, wipLimit: number | null) => void;
  onAddCard: (columnId: string, title: string) => void;
  onArchiveCard: (cardId: string) => void;
}

/** WIP limit editor: a number, or empty for no limit. */
function WipLimitForm({
  value,
  onSave,
}: {
  value: number | null;
  onSave: (wipLimit: number | null) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [draft, setDraft] = useState(value === null ? '' : String(value));
  const parsed = draft.trim() === '' ? null : Number(draft);
  const valid = parsed === null || (Number.isInteger(parsed) && parsed >= 1 && parsed <= 999);

  return (
    <form
      className="grid gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid) onSave(parsed);
      }}
    >
      <label htmlFor={id} className="text-sm font-medium">
        {t('board.wipLimit.title')}
      </label>
      <Input
        id={id}
        type="number"
        inputMode="numeric"
        min={1}
        max={999}
        value={draft}
        placeholder={t('board.wipLimit.none')}
        aria-invalid={!valid}
        className="h-8"
        autoFocus
        onChange={(event) => setDraft(event.target.value)}
      />
      <p className="text-xs text-muted-foreground">{t('board.wipLimit.hint')}</p>
      <Button type="submit" size="sm" disabled={!valid}>
        {t('common.save')}
      </Button>
    </form>
  );
}

export function ColumnItem({
  column,
  cards,
  readOnly,
  editorsByCard,
  onOpenCard,
  onRename,
  onArchive,
  onSetWipLimit,
  onAddCard,
  onArchiveCard,
}: ColumnItemProps) {
  const { t } = useTranslation();
  const [editingWip, setEditingWip] = useState(false);
  // The WIP popover opens once the menu has closed, so the menu does not move focus back to its
  // trigger (which would dismiss the popover).
  const openWipOnClose = useRef(false);
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: columnDragId(column.id), disabled: readOnly });
  const overLimit = column.wipLimit !== null && column.cards.length > column.wipLimit;

  return (
    <section
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      aria-label={column.title}
      data-testid="column"
      data-over-limit={overLimit || undefined}
      className={cn(
        'flex max-h-full w-72 shrink-0 flex-col gap-3 rounded-lg border bg-muted/60 p-3',
        overLimit && 'border-destructive bg-destructive/10',
        isDragging && 'opacity-50',
      )}
    >
      <header className="flex items-center gap-1">
        {!readOnly && (
          <button
            ref={setActivatorNodeRef}
            {...attributes}
            {...listeners}
            type="button"
            aria-roledescription={t('board.draggableColumn')}
            aria-label={t('board.moveColumn', { column: column.title })}
            className="cursor-grab rounded p-0.5 text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:cursor-grabbing"
          >
            <GripVertical className="size-4" aria-hidden />
          </button>
        )}
        <h2 className="flex min-w-0 flex-1 items-center gap-2 text-sm font-semibold">
          <InlineEdit
            value={column.title}
            label={t('board.renameColumn')}
            disabled={readOnly}
            onSave={(title) => onRename(column.id, title)}
          />
          <span
            className={cn(
              'text-xs font-normal text-muted-foreground',
              overLimit && 'font-semibold text-destructive',
            )}
            title={overLimit ? t('board.wipLimit.exceeded') : undefined}
            data-testid="column-count"
          >
            {column.wipLimit === null
              ? column.cards.length
              : `${column.cards.length}/${column.wipLimit}`}
          </span>
        </h2>
        {!readOnly && (
          <Popover open={editingWip} onOpenChange={setEditingWip}>
            <DropdownMenu>
              <PopoverAnchor asChild>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7"
                    aria-label={t('board.columnActions', { column: column.title })}
                  >
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
              </PopoverAnchor>
              <DropdownMenuContent
                align="end"
                onCloseAutoFocus={(event) => {
                  if (!openWipOnClose.current) return;
                  openWipOnClose.current = false;
                  event.preventDefault();
                  setEditingWip(true);
                }}
              >
                <DropdownMenuItem onSelect={() => (openWipOnClose.current = true)}>
                  <Gauge aria-hidden />
                  {t('board.wipLimit.set')}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => onArchive(column.id)}>
                  <Archive aria-hidden />
                  {t('board.archiveColumn')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <PopoverContent align="end" className="w-56">
              <WipLimitForm
                value={column.wipLimit}
                onSave={(wipLimit) => {
                  onSetWipLimit(column.id, wipLimit);
                  setEditingWip(false);
                }}
              />
            </PopoverContent>
          </Popover>
        )}
      </header>

      <SortableContext
        items={cards.map((card) => cardDragId(card.id))}
        strategy={verticalListSortingStrategy}
      >
        <ul
          className="flex min-h-8 flex-col gap-2 overflow-y-auto"
          aria-label={t('board.cardsIn', { column: column.title })}
        >
          {cards.map((card) => (
            <CardItem
              key={card.id}
              card={card}
              readOnly={readOnly}
              editors={editorsByCard[card.id] ?? NO_EDITORS}
              onOpen={onOpenCard}
              onArchive={onArchiveCard}
            />
          ))}
        </ul>
      </SortableContext>

      {!readOnly && (
        <AddCard columnTitle={column.title} onAdd={(title) => onAddCard(column.id, title)} />
      )}
    </section>
  );
}
