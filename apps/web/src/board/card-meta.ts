import type { LabelColor } from '@realtime-kanban/board-doc';

/**
 * Styles for each label color. Labels store a palette name (never a CSS value, see
 * `LABEL_COLORS`), and the class strings are spelled out so Tailwind can find them.
 */
export const LABEL_STYLES: Record<LabelColor, { chip: string; swatch: string }> = {
  gray: { chip: 'bg-zinc-200 text-zinc-800', swatch: 'bg-zinc-400' },
  red: { chip: 'bg-red-100 text-red-800', swatch: 'bg-red-500' },
  orange: { chip: 'bg-orange-100 text-orange-800', swatch: 'bg-orange-500' },
  amber: { chip: 'bg-amber-100 text-amber-900', swatch: 'bg-amber-400' },
  green: { chip: 'bg-green-100 text-green-800', swatch: 'bg-green-500' },
  teal: { chip: 'bg-teal-100 text-teal-800', swatch: 'bg-teal-500' },
  blue: { chip: 'bg-blue-100 text-blue-800', swatch: 'bg-blue-500' },
  violet: { chip: 'bg-violet-100 text-violet-800', swatch: 'bg-violet-500' },
  pink: { chip: 'bg-pink-100 text-pink-800', swatch: 'bg-pink-500' },
};

export type DueStatus = 'overdue' | 'today' | 'upcoming';

/** Today as a calendar date in the user's time zone (`YYYY-MM-DD`). */
export function localDate(now = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Calendar dates compare as strings: `YYYY-MM-DD` sorts chronologically. */
export function dueStatus(dueDate: string, today: string): DueStatus {
  if (dueDate < today) return 'overdue';
  return dueDate === today ? 'today' : 'upcoming';
}

/** "Dec 1", or "Dec 1, 2027" outside the current year. The date has no time zone of its own. */
export function formatDueDate(dueDate: string, today: string, locale?: string): string {
  const sameYear = dueDate.slice(0, 4) === today.slice(0, 4);
  return new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    ...(!sameYear && { year: 'numeric' }),
    timeZone: 'UTC',
  }).format(new Date(`${dueDate}T00:00:00Z`));
}
