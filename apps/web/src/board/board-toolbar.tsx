import { Filter, Search, X } from 'lucide-react';
import type { RefObject } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';

import { useBoardData } from './board-data';
import { LabelChip } from './card-fields';
import { EMPTY_FILTER, isFilterActive, type BoardFilter } from './filter';
import { UserAvatar } from './presence-avatars';

interface BoardToolbarProps {
  filter: BoardFilter;
  onFilterChange: (filter: BoardFilter) => void;
  searchRef: RefObject<HTMLInputElement | null>;
  matching: number;
  total: number;
}

const toggle = (values: readonly string[], value: string) =>
  values.includes(value) ? values.filter((v) => v !== value) : [...values, value];

/** Search and filters. They only change what this user sees (spec 6.5). */
export function BoardToolbar({
  filter,
  onFilterChange,
  searchRef,
  matching,
  total,
}: BoardToolbarProps) {
  const { t } = useTranslation();
  const { labels, members } = useBoardData();
  const active = isFilterActive(filter);
  const criteria = filter.labelIds.length + filter.assigneeIds.length;

  return (
    <div className="flex flex-wrap items-center gap-2" role="search">
      <div className="relative w-64">
        <Search
          className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          ref={searchRef}
          type="search"
          value={filter.text}
          placeholder={t('board.filter.search')}
          aria-label={t('board.filter.search')}
          className="h-8 pl-8"
          onChange={(event) => onFilterChange({ ...filter, text: event.target.value })}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && filter.text) {
              event.stopPropagation();
              onFilterChange({ ...filter, text: '' });
            }
          }}
        />
      </div>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" className="h-8">
            <Filter aria-hidden />
            {t('board.filter.filter')}
            {criteria > 0 && (
              <span className="rounded-full bg-primary px-1.5 text-xs text-primary-foreground">
                {criteria}
              </span>
            )}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="max-h-96 w-60 overflow-y-auto">
          <DropdownMenuLabel>{t('board.labels.title')}</DropdownMenuLabel>
          {labels.length === 0 && (
            <p className="px-2 py-1 text-sm text-muted-foreground">{t('board.labels.empty')}</p>
          )}
          {labels.map((label) => (
            <DropdownMenuCheckboxItem
              key={label.id}
              checked={filter.labelIds.includes(label.id)}
              onSelect={(event) => event.preventDefault()}
              onCheckedChange={() =>
                onFilterChange({ ...filter, labelIds: toggle(filter.labelIds, label.id) })
              }
            >
              <LabelChip label={label} />
            </DropdownMenuCheckboxItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuLabel>{t('board.assignees.title')}</DropdownMenuLabel>
          {members.map((user) => (
            <DropdownMenuCheckboxItem
              key={user.id}
              checked={filter.assigneeIds.includes(user.id)}
              onSelect={(event) => event.preventDefault()}
              onCheckedChange={() =>
                onFilterChange({ ...filter, assigneeIds: toggle(filter.assigneeIds, user.id) })
              }
            >
              <UserAvatar user={user} label="" size="sm" className="size-5" />
              {user.name}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      {active && (
        <>
          <span className="text-sm text-muted-foreground" role="status">
            {t('board.filter.matching', { matching, total })}
          </span>
          <Button
            variant="ghost"
            size="sm"
            className="h-8"
            onClick={() => onFilterChange(EMPTY_FILTER)}
          >
            <X aria-hidden />
            {t('board.filter.clear')}
          </Button>
        </>
      )}
    </div>
  );
}
