import { deleteLabel, updateLabel } from '@realtime-kanban/board-doc';
import { Trash2 } from 'lucide-react';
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
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

import { useBoardData } from './board-data';
import { ColorPicker, CreateLabelForm } from './card-fields';
import { LABEL_STYLES } from './card-meta';
import { InlineEdit } from './inline-edit';
import { local } from './origin';

interface LabelsDialogProps {
  doc: Y.Doc;
  readOnly: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Board labels: rename, recolor, delete (removes it from every card) and create. */
export function LabelsDialog({ doc, readOnly, open, onOpenChange }: LabelsDialogProps) {
  const { t } = useTranslation();
  const { labels } = useBoardData();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('board.labels.title')}</DialogTitle>
          <DialogDescription>{t('board.labels.description')}</DialogDescription>
        </DialogHeader>

        {labels.length === 0 && (
          <p className="text-sm text-muted-foreground">{t('board.labels.empty')}</p>
        )}
        <ul className="grid gap-1">
          {labels.map((label) => (
            <li key={label.id} className="flex items-center gap-2">
              <Popover>
                <PopoverTrigger asChild disabled={readOnly}>
                  <button
                    type="button"
                    aria-label={t('board.labels.recolor', { label: label.name })}
                    className={cn(
                      'size-5 shrink-0 rounded-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                      LABEL_STYLES[label.color].swatch,
                    )}
                  />
                </PopoverTrigger>
                <PopoverContent align="start" className="w-auto">
                  <ColorPicker
                    value={label.color}
                    onChange={(color) => updateLabel(doc, label.id, { color }, local)}
                  />
                </PopoverContent>
              </Popover>
              <div className="min-w-0 flex-1 text-sm">
                <InlineEdit
                  value={label.name}
                  label={t('board.labels.rename')}
                  disabled={readOnly}
                  onSave={(name) => updateLabel(doc, label.id, { name }, local)}
                />
              </div>
              {!readOnly && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7"
                  aria-label={`${t('board.labels.delete')}: ${label.name}`}
                  onClick={() => deleteLabel(doc, label.id, local)}
                >
                  <Trash2 />
                </Button>
              )}
            </li>
          ))}
        </ul>

        {!readOnly && (
          <section className="grid gap-2 border-t pt-4">
            <h3 className="text-sm font-medium">{t('board.labels.newLabel')}</h3>
            <CreateLabelForm doc={doc} />
          </section>
        )}
      </DialogContent>
    </Dialog>
  );
}
