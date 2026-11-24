import type { LabelView } from '@realtime-kanban/board-doc';
import type { Member } from '@realtime-kanban/shared';
import { createContext, useContext } from 'react';

import { colorFor, type PresenceUser } from './presence';

/** Board-wide lookups used by cards: workspace members (for assignees) and labels by id. */
export interface BoardData {
  /** Workspace members, in the order the API returns them. */
  members: PresenceUser[];
  membersById: ReadonlyMap<string, PresenceUser>;
  labels: LabelView[];
  labelsById: ReadonlyMap<string, LabelView>;
}

export const BoardDataContext = createContext<BoardData | null>(null);

export const memberToUser = (member: Member): PresenceUser => ({
  id: member.userId,
  name: member.name,
  color: colorFor(member.userId),
  avatarUrl: member.avatarUrl,
});

export function useBoardData(): BoardData {
  const value = useContext(BoardDataContext);
  if (!value) throw new Error('useBoardData must be used inside <BoardDataProvider>');
  return value;
}
