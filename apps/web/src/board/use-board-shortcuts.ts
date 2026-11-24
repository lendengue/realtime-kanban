import { useEffect } from 'react';

import { isEditableTarget } from '@/lib/utils';

interface ShortcutHandlers {
  enabled: boolean;
  /** `n`: no new cards on read-only boards. */
  canAddCards: boolean;
  onSearch: () => void;
  onHelp: () => void;
}

/** Puts the cursor in the quick-add input of the focused column (or the first column). */
export function focusAddCard(): boolean {
  const active = document.activeElement;
  const focused = active instanceof HTMLElement ? active.closest('[data-testid="column"]') : null;
  const column = focused ?? document.querySelector('[data-testid="column"]');
  const input = column?.querySelector<HTMLInputElement>('[data-add-card]');
  input?.focus();
  return Boolean(input);
}

/**
 * Board shortcuts (spec 6.6): `n` new card, `/` search, `?` help. Undo/redo live in `useUndo`
 * and Escape is handled by the dialogs. Ignored while typing, with modifiers, and while a dialog
 * is open.
 */
export function useBoardShortcuts({ enabled, canAddCards, onSearch, onHelp }: ShortcutHandlers) {
  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      if (isEditableTarget(event.target)) return;
      if (document.querySelector('[role="dialog"], [role="menu"]')) return;
      if (event.key === '/') {
        event.preventDefault();
        onSearch();
      } else if (event.key === '?') {
        event.preventDefault();
        onHelp();
      } else if (event.key.toLowerCase() === 'n' && !event.shiftKey && canAddCards) {
        if (focusAddCard()) event.preventDefault();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled, canAddCards, onSearch, onHelp]);
}
