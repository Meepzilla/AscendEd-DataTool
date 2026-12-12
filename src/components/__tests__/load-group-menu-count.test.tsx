// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

// Data Entry's Load Group menu showed each group's stored student count, which includes deleted and archived
// students that loading the group leaves out. It now counts only active students, as Today's Work does.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@/hooks/use-student-data', () => ({
  useStudentData: () => ({
    currentUser: { uid: 'u1' },
    students: [
      { id: 'a', name: 'Ava', goals: [] },
      { id: 'b', name: 'Ben', goals: [], isArchived: true },
      { id: 'c', name: 'Cal', goals: [] },
    ],
  }),
}));
vi.mock('@/hooks/use-student-groups', () => ({
  useStudentGroups: () => ({ groups: [{ id: 'g1', name: 'Tuesday group', studentIds: ['a', 'b', 'c', 'deleted'] }] }),
}));
// The menu's items render in place, so the test reads them without opening it.
vi.mock('@/components/ui/dropdown-menu', () => {
  const Pass = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>;
  return {
    DropdownMenu: Pass, DropdownMenuContent: Pass, DropdownMenuItem: Pass, DropdownMenuLabel: Pass,
    DropdownMenuSeparator: () => null, DropdownMenuTrigger: Pass,
  };
});

import LoadGroupMenu from '@/components/student-groups/LoadGroupMenu';

describe('Load Group menu', () => {
  it('counts only the group\'s active students', () => {
    const container = document.createElement('div');
    const root = createRoot(container);
    act(() => root.render(<LoadGroupMenu onLoad={() => {}} />));
    const item = Array.from(container.querySelectorAll('span')).find(s => s.textContent === 'Tuesday group')!;
    expect(item.nextElementSibling?.textContent).toBe('2');
    act(() => root.unmount());
  });
});
