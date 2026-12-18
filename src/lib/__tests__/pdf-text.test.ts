import { describe, expect, it } from 'vitest';
import { createCachedLoader, toLines } from '../pdf-text';

// pdf-text.ts: a failed pdf.js load used to stay rejected forever for the session, because the
// cached import promise was never reset. The loader behind it now retries after a failure.
describe('createCachedLoader', () => {
  it('retries after a failure and then caches the success', async () => {
    let attempts = 0;
    const load = createCachedLoader(async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('pdf.js failed to load');
      return { ok: true };
    });
    await expect(load()).rejects.toThrow('pdf.js failed to load');
    await expect(load()).resolves.toEqual({ ok: true });
    await expect(load()).resolves.toEqual({ ok: true });
    expect(attempts).toBe(2);
  });

  it('shares one in-flight load between concurrent callers', async () => {
    let attempts = 0;
    const load = createCachedLoader(async () => {
      attempts += 1;
      await new Promise(resolve => setTimeout(resolve, 10));
      return 42;
    });
    const [a, b] = await Promise.all([load(), load()]);
    expect([a, b]).toEqual([42, 42]);
    expect(attempts).toBe(1);
  });

  it('shares one failure between concurrent callers, then retries', async () => {
    let attempts = 0;
    const load = createCachedLoader(async () => {
      attempts += 1;
      await new Promise(resolve => setTimeout(resolve, 5));
      throw new Error('nope');
    });
    await expect(Promise.all([load(), load()])).rejects.toThrow('nope');
    expect(attempts).toBe(1);
    await expect(load()).rejects.toThrow('nope');
    expect(attempts).toBe(2);
  });
});

describe('toLines', () => {
  it('groups pieces on the same baseline into one line, left to right', () => {
    const lines = toLines([
      { str: 'Name:', transform: [1, 0, 0, 1, 10, 100], width: 30 },
      { str: 'Ava', transform: [1, 0, 0, 1, 50, 100], width: 20 },
      { str: 'Goal 1', transform: [1, 0, 0, 1, 10, 80], width: 40 },
    ]);
    expect(lines).toEqual(['Name: Ava', 'Goal 1']);
  });

  it('joins a piece to the first row within 2 points, as a search of every row would, across band edges', () => {
    const piece = (str: string, x: number, y: number) => ({ str, transform: [1, 0, 0, 1, x, y], width: 10 });
    // 99.5 and 101.2 are in different 2-point bands but under 2 points apart; 103 is 1.8 from 101.2 but not from 99.5.
    expect(toLines([piece('a', 0, 99.5), piece('b', 20, 101.2), piece('c', 40, 103), piece('d', 60, 97.6)]))
      .toEqual(['c', 'a b d']);
  });

  it('groups 20,000 pieces on distinct lines in well under a second', () => {
    const items = Array.from({ length: 20_000 }, (_, i) => ({ str: `x${i}`, transform: [1, 0, 0, 1, 0, i * 3], width: 10 }));
    const start = performance.now();
    const lines = toLines(items);
    expect(performance.now() - start).toBeLessThan(300);
    expect(lines).toHaveLength(20_000);
    expect(lines[0]).toBe('x19999');
  });
});
