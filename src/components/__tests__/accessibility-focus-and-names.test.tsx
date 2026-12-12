// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import React, { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { AlertDialog, AlertDialogContent, AlertDialogTitle, AlertDialogDescription, AlertDialogCancel } from '@/components/ui/alert-dialog';
import TallyButton from '@/components/forms/TallyButton';
import StatTile from '@/components/charts/analysis-charts/StatTile';

// Accessibility re-check for 5.3.0 (docs/accessibility-conformance-report.md):
// - 2.4.3: dialogs are opened from state, not a Radix trigger, so closing one left focus on the page body.
//   Focus now goes back to the element that opened it.
// - 2.5.3: a tally button and the Reports number tiles had names that didn't contain their visible text.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
const render = (element: React.ReactElement) => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(element));
};
afterEach(() => { act(() => root?.unmount()); root = null; document.body.innerHTML = ''; });
const press = (key: string) => act(() => {
  document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
});

function DialogFromState() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button id="opener" onClick={() => setOpen(true)}>Edit</button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent><DialogTitle>Edit Session</DialogTitle><DialogDescription>Form</DialogDescription><input /></DialogContent>
      </Dialog>
    </>
  );
}
function AlertFromState() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button id="opener" onClick={() => setOpen(true)}>Delete</button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent><AlertDialogTitle>Delete?</AlertDialogTitle><AlertDialogDescription>Sure</AlertDialogDescription><AlertDialogCancel>Cancel</AlertDialogCancel></AlertDialogContent>
      </AlertDialog>
    </>
  );
}

describe('Dialogs return focus to what opened them', () => {
  for (const [name, Component] of [['Dialog', DialogFromState], ['AlertDialog', AlertFromState]] as const) {
    it(`${name}: Escape puts focus back on the opener`, async () => {
      render(<Component />);
      const opener = document.getElementById('opener') as HTMLButtonElement;
      opener.focus();
      await act(async () => { opener.click(); });
      expect(document.activeElement).not.toBe(opener);
      press('Escape');
      await act(async () => {});
      expect(document.activeElement).toBe(opener);
    });
  }
});

describe('Names contain the visible text', () => {
  it('tally button', () => {
    render(<TallyButton label="Count" count={4} title="Behavior occurrences" onIncrement={() => {}} onDecrement={() => {}} />);
    const button = document.querySelector('button')!;
    expect(button.getAttribute('aria-label')!.startsWith('Count: 4')).toBe(true);
  });
  it('Reports number tile', () => {
    render(<StatTile label="Held" value={1} explanation="Goals held." />);
    const button = document.querySelector('button')!;
    expect(button.getAttribute('aria-label')!.startsWith('1 Held')).toBe(true);
  });
});
