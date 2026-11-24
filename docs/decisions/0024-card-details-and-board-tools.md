# 0024. Card details, filters and board tools

- **Status:** Accepted
- **Date:** 2026-11-24

## Context

Phase 4 adds labels, assignees, due dates, checklists, search and filters, the archive panel, WIP
limits and keyboard shortcuts. Some details need a rule because every client writes the shared
document and several people use the board at once.

## Decision

- **Label colors are palette names** (`gray`, `red`, … `pink`, `LABEL_COLORS`), never CSS values.
  The UI maps them to its own classes, and an unknown value (from a newer or misbehaving client)
  reads as `gray`. Labels are board-wide; deleting one removes it from every card.
- **Due dates are calendar days** (`YYYY-MM-DD`), not instants, so "due today" means the same day
  for everyone. `updateCard` rejects anything else, and a malformed value written by another client
  reads as no date. A card is _overdue_ when its date is before today in the viewer's time zone and
  _due today_ on that day. Partially typed dates (years below 1900) are not written.
- **Assignees are workspace members** (from the cached members list). An assignee who left the
  workspace is not shown on the card but stays listed in the picker as "Former member" so they
  can be removed.
- **Search and filters are local view state**: they never change the document and are not shared.
  Text search matches every word in the title or description, ignoring case and accents; label and
  assignee filters match any selected value; criteria combine with AND. Dragging stays enabled
  while filtering, and a drop lands between the _visible_ neighbours (`moveCard` positions relative
  to them among all cards).
- **WIP limits are advisory**: a column over its limit turns red for everyone, but adding or moving
  cards is never blocked (another user may push it over the limit concurrently anyway).
- **Archive panel**: archived cards are restored at the end of their column (or the first column
  when theirs is archived); archived columns are restored at the right end, without their cards.
- **Shortcuts** (`n`, `/`, `?`) are ignored while typing, with Ctrl/Cmd/Alt held, and while a
  dialog or menu is open. `n` focuses the quick-add input of the column that contains the focus,
  or of the first column.

## Consequences

- Adding a label color is a code change in `board-doc` and the web app, not data.
- Two people can see different cards on the same board when filtering, which is intended.
