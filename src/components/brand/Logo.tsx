import { useId } from 'react';
import { cn } from '@/lib/utils';
import geometry from './logo-geometry.json';

// The Tallymetrics logo: four tally strokes that rise like a bar chart, struck through by the fifth
// tally, which is also a rising trend line. The shapes are in logo-geometry.json, which the app icon
// generator (scripts/generate-brand-icons.mjs) reads too, so the two can't drift apart.
//
// Two weights of the same mark: 'standard' for 48 px and up, 'small' (heavier blade, wider bars) for
// favicons and marks of 32 px or less, where the thin end of the standard blade would disappear.

export type LogoVariant = 'standard' | 'small';

interface LogoMarkProps {
  className?: string;
  /** Colour of the four tally strokes. Defaults to the current text colour. */
  barColor?: string;
  /** Colour of the strike-through. Defaults to the theme's primary (gold). */
  slashColor?: string;
  /** 'small' for marks of 32 px or less. */
  variant?: LogoVariant;
}

/** The mark alone. Decorative: put the app name next to it, or label the link or button it sits in. */
export function LogoMark({ className, barColor = 'currentColor', slashColor = 'hsl(var(--primary))', variant = 'standard' }: LogoMarkProps) {
  const shape = geometry[variant];
  const size = geometry.viewBox;
  // The strike is cut out of the strokes with a mask, so the mark works on any background.
  const maskId = `tally-mask-${useId().replace(/:/g, '')}`;
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox={`0 0 ${size} ${size}`} className={cn('shrink-0', className)} aria-hidden focusable="false">
      <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width={size} height={size}>
        <rect width={size} height={size} fill="white" />
        <path d={shape.blade} fill="black" stroke="black" strokeWidth={shape.gap * 2} strokeLinejoin="round" />
      </mask>
      <g fill={barColor} mask={`url(#${maskId})`}>
        {shape.bars.map(b => (
          <rect key={b.x} x={b.x} y={b.y} width={b.w} height={b.h} rx={b.w / 2} />
        ))}
      </g>
      <path d={shape.blade} fill={slashColor} />
    </svg>
  );
}

/** "Tallymetrics" set as the wordmark: "Tally" in the text colour, "metrics" in gold. Reads as one word. */
export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn('tracking-tight', className)}>
      <span className="font-bold">Tally</span>
      <span className="font-bold text-primary">metrics</span>
    </span>
  );
}
