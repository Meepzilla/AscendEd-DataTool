import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CHANGELOG } from '@/data/changelog';
import { CHANGELOG_CATEGORIES, changelogCategoryCounts, filterChangelog, formatReleaseDate } from '../changelog';

// What's New stays complete and in step with the app's version: the newest release is package.json's version,
// versions only go up, and every release is well formed.

const packageVersion = (JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }).version;
const parse = (v: string) => v.split('.').map(Number);
const compare = (a: string, b: string) => {
  const [x, y] = [parse(a), parse(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
};

describe("What's New releases", () => {
  it('keeps package-lock.json on package.json\'s version', () => {
    // npm keeps its own copy of the app's version; left alone it drifted (it read 1.33.0 at version 4.6.0).
    const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')) as { version: string; packages: Record<string, { version?: string }> };
    expect(lock.version).toBe(packageVersion);
    expect(lock.packages[''].version).toBe(packageVersion);
  });

  it('lists package.json\'s version as the newest release', () => {
    expect(packageVersion).toMatch(/^\d+\.\d+\.\d+$/);
    expect(CHANGELOG[0].version).toBe(packageVersion);
  });

  it('has unique versions and dates in order, newest first', () => {
    const versions = CHANGELOG.map(r => r.version);
    expect(new Set(versions).size).toBe(versions.length);
    for (let i = 1; i < CHANGELOG.length; i++) {
      expect(compare(CHANGELOG[i - 1].version, CHANGELOG[i].version)).toBeGreaterThan(0);
      expect(CHANGELOG[i - 1].date >= CHANGELOG[i].date).toBe(true);
    }
  });

  it('gives every release a real date, a title, a summary and well-formed changes', () => {
    for (const release of CHANGELOG) {
      expect(release.version).toMatch(/^\d+\.\d+\.\d+$/);
      expect(release.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(formatReleaseDate(release.date)).not.toBe(release.date);
      expect(release.title.trim()).not.toBe('');
      expect(release.summary.trim()).not.toBe('');
      expect(release.changes.length).toBeGreaterThan(0);
      for (const item of release.changes) {
        expect(CHANGELOG_CATEGORIES).toContain(item.category);
        expect(item.summary.trim()).not.toBe('');
      }
    }
  });

  it('bumps the minor version for a release that adds something', () => {
    for (let i = 0; i < CHANGELOG.length - 1; i++) {
      const [newer, older] = [parse(CHANGELOG[i].version), parse(CHANGELOG[i + 1].version)];
      if (CHANGELOG[i].changes.some(c => c.category === 'added')) {
        expect(newer[1] > older[1] || newer[0] > older[0]).toBe(true);
      }
    }
  });
});

describe('What\'s New helpers', () => {
  it('counts changes by kind', () => {
    const counts = changelogCategoryCounts(CHANGELOG);
    expect(counts.total).toBe(CHANGELOG.reduce((n, r) => n + r.changes.length, 0));
    expect(counts.added + counts.improved + counts.fixed).toBe(counts.total);
  });

  it('filters by kind and by search text, version or date', () => {
    for (const release of filterChangelog(CHANGELOG, '', 'fixed')) {
      expect(release.changes.every(c => c.category === 'fixed')).toBe(true);
    }
    const newest = CHANGELOG[0];
    // A version (with or without the v) keeps the whole release.
    for (const q of [newest.version, `v${newest.version}`]) {
      const hit = filterChangelog(CHANGELOG, q, 'all').find(r => r.version === newest.version);
      expect(hit?.changes.length).toBe(newest.changes.length);
    }
    expect(filterChangelog(CHANGELOG, formatReleaseDate(newest.date), 'all').some(r => r.version === newest.version)).toBe(true);
    // A word from one change keeps that change.
    const word = newest.changes[0].summary.split(' ').find(w => w.length > 6)!;
    expect(filterChangelog(CHANGELOG, word.toUpperCase(), 'all')[0].changes.some(c => c.summary.includes(word))).toBe(true);
    expect(filterChangelog(CHANGELOG, 'no-such-text-xyz', 'all')).toEqual([]);
  });

  it('formats calendar dates without a time zone shift', () => {
    expect(formatReleaseDate('2026-11-28')).toBe('Nov 28, 2026');
    expect(formatReleaseDate('2026-01-01')).toBe('Jan 1, 2026');
    expect(formatReleaseDate('not a date')).toBe('not a date');
  });
});
