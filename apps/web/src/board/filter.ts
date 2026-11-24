import type { CardView, ColumnView } from '@realtime-kanban/board-doc';

/** Local view filter: it only changes what this user sees, never the document. */
export interface BoardFilter {
  text: string;
  /** Cards with any of these labels. */
  labelIds: readonly string[];
  /** Cards assigned to any of these users. */
  assigneeIds: readonly string[];
}

export const EMPTY_FILTER: BoardFilter = { text: '', labelIds: [], assigneeIds: [] };

export const isFilterActive = (filter: BoardFilter) =>
  filter.text.trim() !== '' || filter.labelIds.length > 0 || filter.assigneeIds.length > 0;

/** Case- and accent-insensitive form used for search ("Café" matches "cafe"). */
const normalize = (value: string) =>
  value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

/** Every word of the query must appear in the title or the description. */
export function matchesFilter(card: CardView, filter: BoardFilter): boolean {
  const words = normalize(filter.text).split(/\s+/).filter(Boolean);
  if (words.length > 0) {
    const haystack = normalize(`${card.title}\n${card.description}`);
    if (!words.every((word) => haystack.includes(word))) return false;
  }
  if (filter.labelIds.length > 0 && !card.labels.some((id) => filter.labelIds.includes(id))) {
    return false;
  }
  if (
    filter.assigneeIds.length > 0 &&
    !card.assigneeIds.some((id) => filter.assigneeIds.includes(id))
  ) {
    return false;
  }
  return true;
}

/** Columns with only the matching cards. Columns are kept even when nothing in them matches. */
export function filterColumns(columns: readonly ColumnView[], filter: BoardFilter): ColumnView[] {
  if (!isFilterActive(filter)) return [...columns];
  return columns.map((column) => ({
    ...column,
    cards: column.cards.filter((card) => matchesFilter(card, filter)),
  }));
}
