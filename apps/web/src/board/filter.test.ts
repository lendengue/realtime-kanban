import type { CardView, ColumnView } from '@realtime-kanban/board-doc';
import { describe, expect, it } from 'vitest';

import { EMPTY_FILTER, filterColumns, isFilterActive, matchesFilter } from './filter';

const card = (patch: Partial<CardView>): CardView => ({
  id: 'c1',
  columnId: 'col',
  position: 'a0',
  title: 'Card',
  description: '',
  labels: [],
  assigneeIds: [],
  dueDate: null,
  checklist: [],
  createdBy: 'u',
  createdAt: '2026-01-01T00:00:00.000Z',
  archived: false,
  ...patch,
});

describe('matchesFilter', () => {
  it('matches every word in the title or description, ignoring case and accents', () => {
    const target = card({ title: 'Café menu', description: 'Print the new prices' });
    expect(matchesFilter(target, { ...EMPTY_FILTER, text: 'cafe' })).toBe(true);
    expect(matchesFilter(target, { ...EMPTY_FILTER, text: '  MENU prices ' })).toBe(true);
    expect(matchesFilter(target, { ...EMPTY_FILTER, text: 'menu tea' })).toBe(false);
  });

  it('keeps cards with any of the selected labels or assignees', () => {
    const target = card({ labels: ['bug', 'ui'], assigneeIds: ['bob'] });
    expect(matchesFilter(target, { ...EMPTY_FILTER, labelIds: ['ui', 'docs'] })).toBe(true);
    expect(matchesFilter(target, { ...EMPTY_FILTER, labelIds: ['docs'] })).toBe(false);
    expect(matchesFilter(target, { ...EMPTY_FILTER, assigneeIds: ['alice', 'bob'] })).toBe(true);
    expect(matchesFilter(target, { ...EMPTY_FILTER, assigneeIds: ['alice'] })).toBe(false);
  });

  it('combines criteria with AND', () => {
    const target = card({ title: 'Fix login', labels: ['bug'] });
    expect(matchesFilter(target, { text: 'login', labelIds: ['bug'], assigneeIds: [] })).toBe(true);
    expect(matchesFilter(target, { text: 'signup', labelIds: ['bug'], assigneeIds: [] })).toBe(
      false,
    );
  });
});

describe('filterColumns', () => {
  const columns: ColumnView[] = [
    {
      id: 'col',
      title: 'To do',
      position: 'a0',
      wipLimit: null,
      createdAt: '',
      archived: false,
      cards: [card({ id: 'a', title: 'Alpha' }), card({ id: 'b', title: 'Beta' })],
    },
  ];

  it('returns the columns untouched without a filter', () => {
    expect(isFilterActive(EMPTY_FILTER)).toBe(false);
    expect(isFilterActive({ ...EMPTY_FILTER, text: '  ' })).toBe(false);
    expect(filterColumns(columns, EMPTY_FILTER)).toEqual(columns);
  });

  it('keeps every column but only the matching cards', () => {
    const [column] = filterColumns(columns, { ...EMPTY_FILTER, text: 'beta' });
    expect(column?.cards.map((c) => c.id)).toEqual(['b']);
    expect(filterColumns(columns, { ...EMPTY_FILTER, text: 'zeta' })[0]?.cards).toEqual([]);
  });
});
