import type { LabelView } from '@realtime-kanban/board-doc';
import type { Member } from '@realtime-kanban/shared';
import { useMemo, type ReactNode } from 'react';

import { BoardDataContext, memberToUser } from './board-data';

export function BoardDataProvider({
  members,
  labels,
  children,
}: {
  /** `undefined` while the member list loads (or offline without a cached copy). */
  members: Member[] | undefined;
  labels: LabelView[];
  children: ReactNode;
}) {
  const value = useMemo(() => {
    const users = (members ?? []).map(memberToUser);
    return {
      members: users,
      membersById: new Map(users.map((user) => [user.id, user])),
      labels,
      labelsById: new Map(labels.map((label) => [label.id, label])),
    };
  }, [members, labels]);
  return <BoardDataContext value={value}>{children}</BoardDataContext>;
}
