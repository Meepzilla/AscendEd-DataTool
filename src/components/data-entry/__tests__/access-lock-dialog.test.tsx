// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import AccessLockDialog from '../AccessLockDialog';
import { setAccessPin, hasAccessPin } from '@/lib/access-pin';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// A teacher who enters the right PIN can also remove it, which is the only way to change it.
async function unlock(remove: boolean, pin: string) {
  const onDone = vi.fn();
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(<AccessLockDialog uid="u1" mode="unlock" onClose={() => {}} onDone={onDone} onForgot={() => {}} />);
  });
  const set = async (el: HTMLInputElement, value: string) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => { setter.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); });
  };
  await set(document.getElementById('access-pin') as HTMLInputElement, pin);
  if (remove) {
    const box = document.querySelector('input[type=checkbox]') as HTMLInputElement;
    await act(async () => { box.click(); });
  }
  await act(async () => {
    (document.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await act(async () => { await new Promise(r => setTimeout(r, 50)); });
  await act(async () => root.unmount());
  return onDone;
}

describe('AccessLockDialog PIN removal', () => {
  beforeEach(async () => {
    localStorage.clear();
    document.body.innerHTML = '';
    expect(await setAccessPin('u1', '1234')).toBe(true);
  });

  it('keeps the PIN when unlocking normally', async () => {
    const done = await unlock(false, '1234');
    expect(done).toHaveBeenCalled();
    expect(hasAccessPin('u1')).toBe(true);
  });

  it('removes the PIN after the right PIN with the box ticked', async () => {
    const done = await unlock(true, '1234');
    expect(done).toHaveBeenCalled();
    expect(hasAccessPin('u1')).toBe(false);
  });

  it('does not remove the PIN when the entered PIN is wrong', async () => {
    const done = await unlock(true, '9999');
    expect(done).not.toHaveBeenCalled();
    expect(hasAccessPin('u1')).toBe(true);
  });
});
