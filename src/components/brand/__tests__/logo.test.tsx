import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { LogoMark, Wordmark } from '../Logo';
import geometry from '../logo-geometry.json';

describe('Tallymetrics logo', () => {
  it('has four rising bars and a blade in both weights, inside the viewBox', () => {
    for (const key of ['standard', 'small'] as const) {
      const v = geometry[key];
      expect(v.bars).toHaveLength(4);
      // Each bar starts higher than the one before it (a rising bar chart) and all share a bottom edge.
      const tops = v.bars.map(b => b.y);
      expect([...tops].sort((a, b) => b - a)).toEqual(tops);
      expect(new Set(v.bars.map(b => Math.round(b.y + b.h))).size).toBe(1);
      for (const b of v.bars) {
        expect(b.x).toBeGreaterThanOrEqual(0);
        expect(b.x + b.w).toBeLessThanOrEqual(geometry.viewBox);
        expect(b.y).toBeGreaterThanOrEqual(0);
        expect(b.y + b.h).toBeLessThanOrEqual(geometry.viewBox);
      }
      expect(v.blade).toMatch(/^M[\d. -]+C[\d. -]+L[\d. -]+C[\d. -]+Z$/);
    }
  });

  it('the small weight is heavier than the standard one', () => {
    expect(geometry.small.bars[0].w).toBeGreaterThan(geometry.standard.bars[0].w);
    expect(geometry.small.gap).toBeGreaterThanOrEqual(geometry.standard.gap);
    expect(geometry.small.blade).not.toBe(geometry.standard.blade);
  });

  it('renders either weight, hidden from screen readers, with the blade in the given colour', () => {
    const standard = renderToStaticMarkup(<LogoMark slashColor="#123456" />);
    const small = renderToStaticMarkup(<LogoMark slashColor="#123456" variant="small" />);
    for (const html of [standard, small]) {
      expect(html).toContain('aria-hidden="true"');
      expect(html).toContain('fill="#123456"');
      expect((html.match(/<rect /g) ?? []).length).toBe(5); // mask background + four bars
    }
    expect(standard).toContain(geometry.standard.blade);
    expect(small).toContain(geometry.small.blade);
    expect(standard).not.toBe(small);
  });

  it('sets the wordmark as one word', () => {
    // "Tally" and "metrics" are adjacent spans with no space between them.
    expect(renderToStaticMarkup(<Wordmark />)).toMatch(/>Tally<\/span><span[^>]*>metrics<\/span>/);
  });
});
