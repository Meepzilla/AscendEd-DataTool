// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

// The Goals page's Add, Edit and Archive/Delete template dialogs live in app-wide state (use-modal-state.ts). One
// left open when the page was left (Back, a sidebar link) came back on the next visit and, confirmed, archived the
// template from the stale copy. They now close when the page closes, as the profile's dialogs do.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const closeAddGoalTemplateModal = vi.fn();
const closeEditGoalTemplateModal = vi.fn();
const closeDeleteConfirmationModal = vi.fn();
let deletingStudent: { item: unknown; type: string } | null = null;

vi.mock('@/hooks/use-student-data', () => ({
  useStudentData: () => ({
    goalTemplates: [], loading: false, error: null,
    isAddGoalTemplateModalOpen: true, openAddGoalTemplateModal: () => {}, closeAddGoalTemplateModal,
    openEditGoalTemplateModal: () => {}, closeEditGoalTemplateModal, openDeleteConfirmationModal: () => {},
    editingGoalTemplate: { id: 't1', name: 'Template' }, deletingStudent,
    updateGoalTemplate: async () => true, deleteGoalTemplate: async () => {}, closeDeleteConfirmationModal,
  }),
}));
vi.mock('@/components/modals/add-goal-template-modal', () => ({ default: () => null }));
vi.mock('@/components/modals/edit-goal-template-modal', () => ({ default: () => null }));
vi.mock('@/components/modals/confirmation-modal', () => ({ default: () => null }));
vi.mock('@/components/goal-templates/GoalTemplateFilters', () => ({ default: () => null }));

import GoalTemplatesPage from '@/app/(app)/goal-templates/page';

const visit = () => {
  const root = createRoot(document.createElement('div'));
  act(() => root.render(<GoalTemplatesPage />));
  return root;
};

beforeEach(() => {
  closeAddGoalTemplateModal.mockClear();
  closeEditGoalTemplateModal.mockClear();
  closeDeleteConfirmationModal.mockClear();
});

describe('Goals page dialogs', () => {
  it('close when the page is left', () => {
    deletingStudent = { item: { id: 't1', name: 'Template', isDefault: true }, type: 'goalTemplate' };
    const root = visit();
    expect(closeAddGoalTemplateModal).not.toHaveBeenCalled();
    act(() => root.unmount());
    expect(closeAddGoalTemplateModal).toHaveBeenCalled();
    expect(closeEditGoalTemplateModal).toHaveBeenCalled();
    expect(closeDeleteConfirmationModal).toHaveBeenCalled();
  });

  it('leave a delete confirmation for something else (a student) alone', () => {
    deletingStudent = { item: { id: 's1', name: 'Ava' }, type: 'student' };
    const root = visit();
    act(() => root.unmount());
    expect(closeDeleteConfirmationModal).not.toHaveBeenCalled();
  });
});
