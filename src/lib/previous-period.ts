// The period before the one chosen in the header, of the same length (4 Dec
// 2026): every headline card says whether its figure went up or down against
// it, by how much, and what the figure was then.
//
// "Last 7 days" (27 Nov – 3 Dec) is compared with 20 Nov – 26 Nov; a custom
// 1 Nov – 15 Nov with 17 Oct – 31 Oct; "Since strategy change" with the same
// number of days before the change. "All time" has nothing before it.
//
// The previous figures are worked out exactly as the current ones are, by the
// same helpers (filterPlatform, accountSummary), over the unfiltered payload.
//
// Client-safe and pure.
import { accountSummary } from "@/lib/account-summary";
import {
  engagementRate,
  engagementRateBasis,
  organicPosts,
  type PlatformData,
} from "@/lib/analytics-types";
import { dayMonth, type ResolvedRange } from "@/lib/date-range";
import { filterPlatform } from "@/lib/filter";
import { followersForPeriod } from "@/lib/followers";

const DAY_MS = 86_400_000;

function startOfTomorrow(now: Date): Date {
  const copy = new Date(now);
  copy.setHours(0, 0, 0, 0);
  copy.setDate(copy.getDate() + 1);
  return copy;
}

/**
 * The same number of days just before `range`. An open-ended range ("Last 7
 * days", up to now) counts today as a whole day. Null for "All time".
 */
export function previousRange(range: ResolvedRange, now = new Date()): ResolvedRange | null {
  if (!range.from) return null;
  const end = range.to ?? startOfTomorrow(now);
  const days = Math.round((end.getTime() - range.from.getTime()) / DAY_MS);
  if (days < 1) return null;
  const from = new Date(range.from);
  from.setDate(from.getDate() - days);
  const to = new Date(range.from);
  const lastDay = new Date(to.getTime() - 1);
  const label = days === 1 ? dayMonth(from) : `${dayMonth(from)} – ${dayMonth(lastDay)}`;
  return { key: "custom", from, to, label };
}

/** The four Summary figures for a period; null where the period has no data for one. */
export interface PeriodFigures {
  followers: number | null;
  typical: number | null;
  rate: number | null;
  /** What the rate divides by; the two periods compare only when it is the same. */
  rateBasis: "views" | "followers";
  postsPerWeek: number | null;
  posts: number | null;
}

/**
 * The Summary figures for the period before `range`. Post figures are null
 * when the stored posts do not reach back that far, so a gap in the history
 * never reads as "up". Followers are null before the first follower snapshot.
 */
export function previousFigures(
  raw: PlatformData,
  range: ResolvedRange,
  now = new Date(),
): { range: ResolvedRange; figures: PeriodFigures } | null {
  const before = previousRange(range, now);
  if (!before?.from) return null;
  const { learning: _learning, ...rest } = raw;
  const data = filterPlatform(rest, before);
  const summary = accountSummary(data, before);

  const oldest = raw.posts.reduce<number>(
    (min, post) => Math.min(min, Date.parse(post.publishedAt) || Infinity),
    Infinity,
  );
  const covered = Number.isFinite(oldest) && oldest <= before.from.getTime();
  const organic = organicPosts(data.posts);
  const measured = covered && organic.length > 0;
  const followers = followersForPeriod(data);

  return {
    range: before,
    figures: {
      followers,
      typical: measured ? summary.typical : null,
      rate: measured ? engagementRate(data.posts, followers ?? raw.latest?.followers ?? 0) : null,
      rateBasis: engagementRateBasis(data.posts),
      postsPerWeek: covered ? summary.postsPerWeek : null,
      posts: covered ? summary.posts : null,
    },
  };
}

export interface Delta {
  direction: "up" | "down" | "same";
  /** Change as a share of the previous figure; null when that was zero. */
  ratio: number | null;
  /** Current minus previous. */
  difference: number;
}

/** How `current` moved from `previous`; null when either is unknown. */
export function delta(current: number | null, previous: number | null): Delta | null {
  if (current == null || previous == null) return null;
  if (!Number.isFinite(current) || !Number.isFinite(previous)) return null;
  const difference = current - previous;
  // Equal to within rounding: rates are fractions, so compare to a hair.
  const same = Math.abs(difference) < 1e-9;
  return {
    direction: same ? "same" : difference > 0 ? "up" : "down",
    ratio: previous === 0 ? null : difference / Math.abs(previous),
    difference,
  };
}

/** "12%", "3.4%", "0.2%": one decimal under 10%. */
export function ratioText(ratio: number): string {
  const value = Math.abs(ratio) * 100;
  return `${value < 10 ? value.toFixed(1).replace(/\.0$/, "") : Math.round(value)}%`;
}
