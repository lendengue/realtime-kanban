import { describe, expect, it } from 'vitest';

import { dueStatus, formatDueDate, localDate } from './card-meta';

describe('due dates', () => {
  it('classifies a date against today', () => {
    expect(dueStatus('2026-11-23', '2026-11-24')).toBe('overdue');
    expect(dueStatus('2026-11-24', '2026-11-24')).toBe('today');
    expect(dueStatus('2026-12-01', '2026-11-24')).toBe('upcoming');
  });

  it("uses the user's local calendar day", () => {
    expect(localDate(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
  });

  it('formats without shifting the day, adding the year only when it differs', () => {
    expect(formatDueDate('2026-12-01', '2026-11-24', 'en-US')).toBe('Dec 1');
    expect(formatDueDate('2027-01-01', '2026-11-24', 'en-US')).toBe('Jan 1, 2027');
  });
});
