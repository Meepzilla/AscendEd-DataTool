'use client';

import React, { useEffect, useState, type ComponentProps, type Ref } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, PlusCircle, RotateCcw, Save, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import TouchControls from '@/components/forms/touch-controls';
import LoadGroupMenu from '@/components/student-groups/LoadGroupMenu';
import type { StudentGroup } from '@/lib/student-groups';
import { KEY_PREFIX } from '@/lib/storage-names';

// Data Entry's bar at the bottom of the screen: Student and Goal at the left, Load Group, Remove All and the scroll
// arrows in the middle (on the Student button's line), and Add Student, Reset and the save buttons at the right.
// On a short screen (a phone turned sideways) it all goes on one line, with smaller buttons and shorter labels.
// The bar can be collapsed to a slim strip (the button in its top-right corner, above the save buttons), so the
// student cards get the room; the
// choice is remembered on this device. Keyboard shortcuts (save, next student, ...) still work while it is hidden.

const COLLAPSED_KEY = `${KEY_PREFIX}data_entry_bar_collapsed`;

// The large buttons at the right stay 44px tall on a short screen too (they were h-9 there, below the
// 44px touch target); only their horizontal padding shrinks.
const SHORT_BUTTON = 'short:px-3';

interface Props {
  barRef: Ref<HTMLDivElement>;
  touchControls: ComponentProps<typeof TouchControls>;
  onLoadGroup: (group: StudentGroup) => void;
  onRemoveAll: () => void;
  isStudentAccessLocked: boolean;
  cardScroll: { left: boolean; right: boolean };
  onScrollCards: (direction: -1 | 1) => void;
  canAddStudent: boolean;
  onAddStudent: () => void;
  onReset: () => void;
  onSave: () => void;
  onSaveAll: () => void;
  isSaving: boolean;
  isSavingAll: boolean;
}

export default function DataEntrySaveBar({
  barRef, touchControls, onLoadGroup, onRemoveAll, isStudentAccessLocked, cardScroll, onScrollCards,
  canAddStudent, onAddStudent, onReset, onSave, onSaveAll, isSaving, isSavingAll,
}: Props) {
  const busy = isSaving || isSavingAll;
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    try { setCollapsed(localStorage.getItem(COLLAPSED_KEY) === '1'); } catch { /* shown */ }
  }, []);
  const toggle = () => setCollapsed(prev => {
    try { localStorage.setItem(COLLAPSED_KEY, prev ? '0' : '1'); } catch { /* this visit only */ }
    return !prev;
  });

  return (
    <div ref={barRef} className="data-entry-save-bar sticky bottom-0 left-0 right-0 z-10 bg-background mt-auto">
      {collapsed && (
        <div className="flex justify-end border-t px-2 py-0.5">
          <Button type="button" variant="ghost" size="sm" className="min-h-11 px-4 text-muted-foreground" onClick={toggle}
            aria-expanded={false} aria-controls="data-entry-bar-controls" title="Show the Student and Goal selector and the save buttons">
            <ChevronUp className="mr-1.5 h-5 w-5" />
            Show Student &amp; Save<span className="hidden sm:inline">&nbsp;Controls</span>
          </Button>
        </div>
      )}
      <div id="data-entry-bar-controls" className={`${collapsed ? 'hidden' : 'flex'} relative flex-wrap short:flex-nowrap justify-between items-center gap-1.5 sm:gap-2 p-2 pr-14 short:py-1 border-t`}>
        {/* Hide: in the top-right corner, above the save buttons. The row keeps a column free for it (pr-14), so
            on a wide screen, where everything fits on one line, it sits beside Save All instead of over it. */}
        <Button type="button" variant="ghost" size="lg" className="absolute right-1.5 top-2 short:top-1 w-11 px-0 text-muted-foreground" onClick={toggle}
          aria-expanded={true} aria-controls="data-entry-bar-controls" aria-label="Hide the student and save controls"
          title="Hide this bar to give the student cards more room">
          <ChevronDown className="h-5 w-5" />
        </Button>
        <div className="self-start short:self-center">
          <TouchControls {...touchControls} />
        </div>

        {/* Takes the space between the two groups: Load Group, then the scroll arrows, centred on the
            Student button's line. */}
        {/* On a phone held upright the buttons are narrower (less padding, smaller gaps, shorter labels), so this
            group still fits on the Student button's line instead of wrapping below it. */}
        <div className="flex flex-1 justify-center gap-1.5 sm:gap-2 self-start short:self-center">
          <LoadGroupMenu onLoad={onLoadGroup} disabled={isStudentAccessLocked} size="lg" className="px-3 sm:px-8" />
          <Button type="button" variant="outline" size="sm" className="min-h-11 px-2.5 sm:px-3" onClick={onRemoveAll} disabled={isStudentAccessLocked || busy}
            aria-label="Remove all students" title="Remove every student from Data Entry">
            <XCircle className="mr-1.5 sm:mr-2 h-4 w-4 text-red-500" />
            <span className="hidden sm:inline short:hidden">Remove&nbsp;</span>All
          </Button>
          <div className="flex gap-1" role="group" aria-label="Scroll students">
            <Button type="button" variant="outline" size="sm" className="w-11 min-h-11 sm:w-14" onClick={() => onScrollCards(-1)} disabled={!cardScroll.left} aria-label="Scroll students left" title="Scroll students left">
              <ChevronLeft className="h-5 w-5" />
            </Button>
            <Button type="button" variant="outline" size="sm" className="w-11 min-h-11 sm:w-14" onClick={() => onScrollCards(1)} disabled={!cardScroll.right} aria-label="Scroll students right" title="Scroll students right">
              <ChevronRight className="h-5 w-5" />
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap short:flex-nowrap justify-end gap-2 ml-auto">
          {/* Always in view, unlike the Add a Student card at the far end of the cards. */}
          <Button variant="outline" onClick={onAddStudent} size="lg" className={SHORT_BUTTON} aria-label="Add Student"
            disabled={!canAddStudent} title="Add another student's card (Alt+W)">
            <PlusCircle className="mr-2 h-5 w-5" />
            Add<span className="hidden sm:inline short:hidden">&nbsp;Student</span>
          </Button>
          {/* "Student" is the highlighted (outlined) card's student; Save All saves every card. */}
          <Button variant="outline" onClick={onReset} disabled={busy} size="lg" className={SHORT_BUTTON} aria-label="Reset student"
            title="Clear what hasn't been saved for the highlighted student (the outlined card)">
            <RotateCcw className="mr-2 h-5 w-5" />
            Reset<span className="hidden sm:inline short:hidden">&nbsp;Student</span>
          </Button>
          <Button onClick={onSave} disabled={busy} size="lg" className={SHORT_BUTTON} aria-label="Save student"
            title="Save the highlighted student only (the outlined card). Save All saves every card.">
            <Save className="mr-2 h-5 w-5" />
            {isSaving ? 'Saving...' : <>Save<span className="hidden sm:inline short:hidden">&nbsp;Student</span></>}
          </Button>
          <Button onClick={onSaveAll} disabled={busy} size="lg" className={SHORT_BUTTON}>
            <Save className="mr-2 h-5 w-5" />
            {isSavingAll ? 'Saving All...' : 'Save All'}
          </Button>
        </div>
      </div>
    </div>
  );
}
