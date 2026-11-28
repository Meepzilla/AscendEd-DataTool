// What's New: the app's release history. The releases themselves are in src/data/changelog.ts (newest first);
// this file holds their shape and the helpers the What's New page uses (filtering, counts, dates).
//
// Each release has a version, a date, a short title, a one-sentence summary and its changes, each marked
// Added, Improved or Fixed with a one-line summary and, optionally, a longer detail. The newest release's
// version is the app's version: it must match "version" in package.json (src/lib/__tests__/changelog.test.ts
// checks this), which the build passes to the app as NEXT_PUBLIC_APP_VERSION (next.config.ts).

export type ChangelogCategory = 'added' | 'improved' | 'fixed';

export interface ChangelogItem {
  category: ChangelogCategory;
  /** One line: what changed, in plain words. */
  summary: string;
  /** Optional: more about it (where it is in the app, what it means for you). */
  detail?: string;
}

export interface ChangelogRelease {
  version: string;
  /** Calendar date, YYYY-MM-DD. */
  date: string;
  title: string;
  summary: string;
  changes: ChangelogItem[];
}

export const CHANGELOG_CATEGORIES: readonly ChangelogCategory[] = ['added', 'improved', 'fixed'];

export const CATEGORY_LABELS: Record<ChangelogCategory, string> = {
  added: 'Added',
  improved: 'Improved',
  fixed: 'Fixed',
};

export interface CategoryCounts {
  total: number;
  added: number;
  improved: number;
  fixed: number;
}

export function changelogCategoryCounts(releases: readonly ChangelogRelease[]): CategoryCounts {
  const counts: CategoryCounts = { total: 0, added: 0, improved: 0, fixed: 0 };
  for (const release of releases) {
    for (const item of release.changes) {
      counts[item.category] += 1;
      counts.total += 1;
    }
  }
  return counts;
}

/**
 * The releases with only the changes in `category` (all of them for 'all') that match `query`. A query that
 * matches a release's version ("1.2.0" or "v1.2.0"), date, title or summary keeps all of that release's
 * changes (in the category); otherwise a change is kept when its summary or detail matches. Releases left
 * with no changes are dropped. Matching ignores case.
 */
export function filterChangelog(
  releases: readonly ChangelogRelease[],
  query: string,
  category: 'all' | ChangelogCategory,
): ChangelogRelease[] {
  const q = query.trim().toLowerCase();
  const out: ChangelogRelease[] = [];
  for (const release of releases) {
    const headerMatches = q.length > 0 && (
      release.version.toLowerCase().includes(q.replace(/^v(?=\d)/, '')) ||
      release.date.includes(q) ||
      formatReleaseDate(release.date).toLowerCase().includes(q) ||
      release.title.toLowerCase().includes(q) ||
      release.summary.toLowerCase().includes(q)
    );
    const changes = release.changes.filter(item => {
      if (category !== 'all' && item.category !== category) return false;
      if (!q || headerMatches) return true;
      return item.summary.toLowerCase().includes(q) || (item.detail?.toLowerCase().includes(q) ?? false);
    });
    if (changes.length) out.push({ ...release, changes });
  }
  return out;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/** "Nov 28, 2026" from "2026-11-28", read as a calendar date (no time zone shift); other text is returned as is. */
export function formatReleaseDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) return isoDate;
  const month = MONTHS[Number(match[2]) - 1];
  const day = Number(match[3]);
  if (!month || day < 1 || day > 31) return isoDate;
  return `${month} ${day}, ${match[1]}`;
}
