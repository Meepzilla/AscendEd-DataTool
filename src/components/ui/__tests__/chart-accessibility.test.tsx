// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
vi.mock('recharts', async (orig) => {
  const actual = await orig<typeof import('recharts')>();
  return { ...actual, ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <>{children}</> };
});

import { ChartContainer, ChartLegendContent } from '../chart';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('chart accessibility', () => {
  it('Escape hides tooltips until the pointer moves again', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(<ChartContainer config={{}}><div /></ChartContainer>);
    });
    const chart = host.querySelector('[data-chart]') as HTMLElement;
    expect(chart.hasAttribute('data-tooltip-dismissed')).toBe(false);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(chart.hasAttribute('data-tooltip-dismissed')).toBe(true);
    chart.dispatchEvent(new Event('pointermove'));
    expect(chart.hasAttribute('data-tooltip-dismissed')).toBe(false);
    await act(async () => root.unmount());
  });

  it('legend shows a dashed swatch for dashed series and a square for solid ones', () => {
    const config = { a: { label: 'Solid', color: '#111' }, b: { label: 'Dashed', color: '#222' } };
    const payload = [
      { value: 'Solid', dataKey: 'a', color: '#111', payload: {} },
      { value: 'Dashed', dataKey: 'b', color: '#222', payload: { strokeDasharray: '6 3' } },
    ] as never;
    const html = renderToStaticMarkup(
      <ChartContainer config={config}><div /></ChartContainer>,
    );
    expect(html).toContain('data-chart');
    // ChartLegendContent needs the chart context, so render it inside a container's tree.
    const Inner = () => <ChartLegendContent payload={payload} />;
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    return act(async () => {
      root.render(<ChartContainer config={config}><Inner /></ChartContainer>);
    }).then(() => {
      expect(host.querySelectorAll('line[stroke-dasharray="6 3"]').length).toBe(1);
      expect(host.querySelectorAll('div.rounded-\\[2px\\]').length).toBe(1);
    });
  });
});
