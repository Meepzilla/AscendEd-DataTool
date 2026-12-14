import { useId } from 'react';
import { cn } from '@/lib/utils';

// The Tallymetrics logo: four tally strokes that rise like a bar chart, struck through by the fifth
// tally, which is also a rising trend line. The app icons are drawn from the same geometry by
// scripts/generate-brand-icons.mjs; change both together.

const BARS = [
  { x: 4.6, y: 9.5 },
  { x: 8.9, y: 7.5 },
  { x: 13.2, y: 5.5 },
  { x: 17.5, y: 3.5 },
];
const SLASH = { x1: 3, y1: 17.6, x2: 21.4, y2: 10 };

interface LogoMarkProps {
  className?: string;
  /** Colour of the four tally strokes. Defaults to the current text colour. */
  barColor?: string;
  /** Colour of the strike-through. Defaults to the theme's primary (gold). */
  slashColor?: string;
}

/** The mark alone. Decorative: put the app name next to it, or label the link or button it sits in. */
export function LogoMark({ className, barColor = 'currentColor', slashColor = 'hsl(var(--primary))' }: LogoMarkProps) {
  // The strike is cut out of the strokes with a mask, so the mark works on any background.
  const maskId = `tally-mask-${useId().replace(/:/g, '')}`;
  const line = { x1: SLASH.x1, y1: SLASH.y1, x2: SLASH.x2, y2: SLASH.y2, strokeLinecap: 'round' as const };
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" className={cn('shrink-0', className)} aria-hidden focusable="false">
      <mask id={maskId}>
        <rect width="24" height="24" fill="white" />
        <line {...line} stroke="black" strokeWidth={5.2} />
      </mask>
      <g fill={barColor} mask={`url(#${maskId})`}>
        {BARS.map(b => (
          <rect key={b.x} x={b.x} y={b.y} width={2.6} height={20.2 - b.y} rx={1.3} />
        ))}
      </g>
      <line {...line} stroke={slashColor} strokeWidth={2.6} />
    </svg>
  );
}

/** "Tallymetrics" set as the wordmark: "Tally" in the text colour, "metrics" in gold. Reads as one word. */
export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn('tracking-tight', className)}>
      <span className="font-bold">Tally</span>
      <span className="font-medium text-primary">metrics</span>
    </span>
  );
}
