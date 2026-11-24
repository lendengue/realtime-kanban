import {
  addChecklistItem,
  createLabel,
  LABEL_COLORS,
  removeChecklistItem,
  renameChecklistItem,
  toggleCardAssignee,
  toggleCardLabel,
  toggleChecklistItem,
  updateCard,
  type CardView,
  type LabelColor,
  type LabelView,
} from '@realtime-kanban/board-doc';
import { CalendarClock, Plus, Tag, Trash2, UserPlus, X } from 'lucide-react';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type * as Y from 'yjs';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

import { useBoardData } from './board-data';
import { dueStatus, formatDueDate, LABEL_STYLES, localDate } from './card-meta';
import { InlineEdit } from './inline-edit';
import { local } from './origin';
import { UserAvatar } from './presence-avatars';

interface FieldProps {
  doc: Y.Doc;
  card: CardView;
  readOnly: boolean;
}

export function LabelChip({ label, className }: { label: LabelView; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex max-w-40 items-center truncate rounded px-1.5 py-0.5 text-xs font-medium',
        LABEL_STYLES[label.color].chip,
        className,
      )}
    >
      {label.name}
    </span>
  );
}

export function ColorPicker({
  value,
  onChange,
}: {
  value: LabelColor;
  onChange: (color: LabelColor) => void;
}) {
  const { t } = useTranslation();
  return (
    <div role="radiogroup" aria-label={t('board.labels.color')} className="flex flex-wrap gap-1.5">
      {LABEL_COLORS.map((color) => (
        <button
          key={color}
          type="button"
          role="radio"
          aria-checked={value === color}
          aria-label={t(`board.labels.colors.${color}`)}
          title={t(`board.labels.colors.${color}`)}
          className={cn(
            'size-6 rounded-full ring-offset-2 ring-offset-background focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            LABEL_STYLES[color].swatch,
            value === color && 'ring-2 ring-foreground',
          )}
          onClick={() => onChange(color)}
        />
      ))}
    </div>
  );
}

/** New label form; `onCreate` receives the new label's id. */
export function CreateLabelForm({
  doc,
  onCreate,
}: {
  doc: Y.Doc;
  onCreate?: (labelId: string) => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [color, setColor] = useState<LabelColor>('blue');

  const submit = (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!name.trim()) return;
    const id = createLabel(doc, { name, color }, local);
    setName('');
    onCreate?.(id);
  };

  return (
    <form className="grid gap-2" onSubmit={submit}>
      <Input
        value={name}
        maxLength={40}
        placeholder={t('board.labels.newLabel')}
        aria-label={t('board.labels.newLabel')}
        className="h-8"
        onChange={(event) => setName(event.target.value)}
      />
      <ColorPicker value={color} onChange={setColor} />
      <Button type="submit" size="sm" disabled={!name.trim()}>
        {t('board.labels.create')}
      </Button>
    </form>
  );
}

export function CardLabels({ doc, card, readOnly }: FieldProps) {
  const { t } = useTranslation();
  const { labels, labelsById } = useBoardData();
  const selected = card.labels.flatMap((id) => labelsById.get(id) ?? []);

  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid="card-labels">
      {selected.map((label) => (
        <LabelChip key={label.id} label={label} />
      ))}
      {!readOnly && (
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="outline" size="sm" className="h-6 px-2 text-xs">
              <Tag aria-hidden />
              {t('board.labels.edit')}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="grid w-64 gap-3">
            {labels.length > 0 && (
              <ul className="grid gap-1" aria-label={t('board.labels.title')}>
                {labels.map((label) => (
                  <li key={label.id}>
                    <label className="flex cursor-pointer items-center gap-2 rounded px-1 py-0.5 hover:bg-accent">
                      <Checkbox
                        checked={card.labels.includes(label.id)}
                        onCheckedChange={() => toggleCardLabel(doc, card.id, label.id, local)}
                      />
                      <LabelChip label={label} />
                    </label>
                  </li>
                ))}
              </ul>
            )}
            <CreateLabelForm
              doc={doc}
              onCreate={(labelId) => toggleCardLabel(doc, card.id, labelId, local)}
            />
          </PopoverContent>
        </Popover>
      )}
      {readOnly && selected.length === 0 && (
        <span className="text-sm text-muted-foreground">{t('board.labels.none')}</span>
      )}
    </div>
  );
}

export function CardAssignees({ doc, card, readOnly }: FieldProps) {
  const { t } = useTranslation();
  const { members, membersById } = useBoardData();
  // Assignees who left the workspace stay listed so they can be removed.
  const former = card.assigneeIds.filter((id) => !membersById.has(id));

  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid="card-assignees">
      {card.assigneeIds.flatMap((id) => {
        const user = membersById.get(id);
        return user
          ? [
              <span key={id} className="flex items-center gap-1.5 text-sm">
                <UserAvatar user={user} label={user.name} size="sm" />
                {user.name}
              </span>,
            ]
          : [];
      })}
      {!readOnly && (
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="outline" size="sm" className="h-6 px-2 text-xs">
              <UserPlus aria-hidden />
              {t('board.assignees.edit')}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-64 p-2">
            <ul className="grid gap-1" aria-label={t('board.assignees.title')}>
              {members.map((user) => (
                <li key={user.id}>
                  <label className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 text-sm hover:bg-accent">
                    <Checkbox
                      checked={card.assigneeIds.includes(user.id)}
                      onCheckedChange={() => toggleCardAssignee(doc, card.id, user.id, local)}
                    />
                    <UserAvatar user={user} label="" size="sm" />
                    {user.name}
                  </label>
                </li>
              ))}
              {former.map((id) => (
                <li key={id}>
                  <label className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 text-sm text-muted-foreground hover:bg-accent">
                    <Checkbox
                      checked
                      onCheckedChange={() => toggleCardAssignee(doc, card.id, id, local)}
                    />
                    {t('board.assignees.former')}
                  </label>
                </li>
              ))}
              {members.length === 0 && former.length === 0 && (
                <li className="px-1 py-1 text-sm text-muted-foreground">{t('common.loading')}</li>
              )}
            </ul>
          </PopoverContent>
        </Popover>
      )}
      {readOnly && card.assigneeIds.length === 0 && (
        <span className="text-sm text-muted-foreground">{t('board.assignees.none')}</span>
      )}
    </div>
  );
}

export function DueDateBadge({ dueDate, className }: { dueDate: string; className?: string }) {
  const { t, i18n } = useTranslation();
  const today = localDate();
  const status = dueStatus(dueDate, today);
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium',
        status === 'overdue' && 'bg-destructive text-white',
        status === 'today' && 'bg-amber-100 text-amber-900',
        status === 'upcoming' && 'bg-muted text-muted-foreground',
        className,
      )}
      data-testid="due-date"
      data-status={status}
    >
      <CalendarClock className="size-3" aria-hidden />
      <span className="sr-only">{t(`board.dueDate.${status}`)}</span>
      {formatDueDate(dueDate, today, i18n.language)}
    </span>
  );
}

export function CardDueDate({ doc, card, readOnly }: FieldProps) {
  const { t } = useTranslation();
  const id = useId();

  if (readOnly) {
    return card.dueDate ? (
      <DueDateBadge dueDate={card.dueDate} />
    ) : (
      <span className="text-sm text-muted-foreground">{t('board.dueDate.none')}</span>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <label htmlFor={id} className="sr-only">
        {t('board.dueDate.title')}
      </label>
      <Input
        id={id}
        type="date"
        className="h-8 w-40"
        value={card.dueDate ?? ''}
        onChange={(event) => {
          // While a date is typed, browsers report '' or years like 0002: wait for a full year.
          const value = event.target.value;
          if (value >= '1900') updateCard(doc, card.id, { dueDate: value }, local);
        }}
      />
      {card.dueDate && (
        <>
          <DueDateBadge dueDate={card.dueDate} />
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label={t('board.dueDate.clear')}
            onClick={() => updateCard(doc, card.id, { dueDate: null }, local)}
          >
            <X />
          </Button>
        </>
      )}
    </div>
  );
}

export function ChecklistProgress({ done, total }: { done: number; total: number }) {
  const { t } = useTranslation();
  const percent = total === 0 ? 0 : Math.round((done / total) * 100);
  return (
    <div className="flex items-center gap-2 text-xs text-muted-foreground">
      <span className="w-8 tabular-nums">{percent}%</span>
      <div
        role="progressbar"
        aria-label={t('board.checklist.progress')}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
        aria-valuetext={t('board.checklist.progressText', { done, total })}
        className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"
      >
        <div
          className={cn('h-full transition-all', done === total ? 'bg-green-600' : 'bg-primary')}
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}

export function CardChecklist({ doc, card, readOnly }: FieldProps) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const done = card.checklist.filter((item) => item.done).length;

  return (
    <div className="grid gap-2" data-testid="checklist">
      {card.checklist.length > 0 && <ChecklistProgress done={done} total={card.checklist.length} />}
      <ul className="grid gap-1">
        {card.checklist.map((item) => (
          <li key={item.id} className="group flex items-center gap-2" data-testid="checklist-item">
            <Checkbox
              checked={item.done}
              disabled={readOnly}
              aria-label={item.text}
              onCheckedChange={() => toggleChecklistItem(doc, card.id, item.id, local)}
            />
            <div
              className={cn(
                'min-w-0 flex-1 text-sm',
                item.done && 'text-muted-foreground line-through',
              )}
            >
              <InlineEdit
                value={item.text}
                label={t('board.checklist.rename')}
                disabled={readOnly}
                onSave={(value) => renameChecklistItem(doc, card.id, item.id, value, local)}
              />
            </div>
            {!readOnly && (
              <Button
                variant="ghost"
                size="icon"
                className="size-7 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
                aria-label={`${t('board.checklist.remove')}: ${item.text}`}
                onClick={() => removeChecklistItem(doc, card.id, item.id, local)}
              >
                <Trash2 />
              </Button>
            )}
          </li>
        ))}
      </ul>
      {!readOnly && (
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!text.trim()) return;
            addChecklistItem(doc, card.id, { text }, local);
            setText('');
          }}
        >
          <Input
            value={text}
            maxLength={200}
            placeholder={t('board.checklist.add')}
            aria-label={t('board.checklist.add')}
            className="h-8"
            onChange={(event) => setText(event.target.value)}
          />
          <Button type="submit" size="sm" variant="secondary" disabled={!text.trim()}>
            <Plus aria-hidden />
            {t('common.add')}
          </Button>
        </form>
      )}
    </div>
  );
}
