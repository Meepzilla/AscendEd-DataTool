'use client';

import * as React from 'react';
import { flushSync } from 'react-dom';
import { Textarea } from './textarea';

type NotesTextareaProps = Omit<React.ComponentProps<'textarea'>, 'value' | 'onChange'> & {
  value: string;
  onValueChange: (value: string) => void;
};

/**
 * A notes box that keeps the text being typed itself, so a keystroke redraws only this box. The text is passed on
 * to the page as a background (transition) update. Before, every keystroke redrew the whole Data Entry screen and
 * saved the draft before the next key was shown; on a tablet or phone keyboard that could put the cursor a
 * character behind, or show a character that then disappeared.
 *
 * The page always ends up with the text: it is passed on at once when the box loses focus (so tapping Save
 * right after typing saves all of it) and on Ctrl/Cmd+Enter. Text changed from outside (the card cleared after
 * Save, Reset, a restored draft) replaces what the box shows.
 */
export const NotesTextarea = React.forwardRef<HTMLTextAreaElement, NotesTextareaProps>(
  ({ value, onValueChange, onBlur, onKeyDown, ...props }, ref) => {
    const [text, setText] = React.useState(value);
    // The text this box last passed on, and the page's value it last saw.
    const sent = React.useRef(value);
    // Texts passed on that the page hasn't shown back yet. While one is pending, the page's value can still be an
    // earlier text from this box: that is not a change from outside, and adopting it would undo the latest keys.
    const pending = React.useRef<string[]>([]);
    React.useLayoutEffect(() => {
      const at = pending.current.indexOf(value);
      if (at >= 0) {
        pending.current = pending.current.slice(at + 1);
      } else {
        pending.current = [];
        sent.current = value;
        setText(value);
      }
    }, [value]);

    const latest = React.useRef(onValueChange);
    latest.current = onValueChange;

    // Passes on text the page doesn't have yet, straight away (not in the background).
    const flush = () => {
      if (pending.current.length === 0) return;
      const now = sent.current;
      flushSync(() => latest.current(now));
    };

    return (
      <Textarea
        ref={ref}
        {...props}
        value={text}
        onChange={e => {
          const next = e.target.value;
          setText(next);
          sent.current = next;
          pending.current.push(next);
          React.startTransition(() => latest.current(next));
        }}
        onBlur={e => {
          flush();
          onBlur?.(e);
        }}
        onKeyDown={e => {
          // Ctrl/Cmd+Enter saves; the page must have every key typed first.
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') flush();
          onKeyDown?.(e);
        }}
      />
    );
  },
);
NotesTextarea.displayName = 'NotesTextarea';
