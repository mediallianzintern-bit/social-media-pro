// Layer 7 — the client report view's data.
//
// This is the artifact a client actually reads, so it is deliberately narrower
// than the agency console: growth, what worked, and how the system's own advice
// has held up. No competitor names, no unpublished suggestions, no cost figures.
//
// The honesty rule from Layer 4 carries through here unchanged. Where a niche
// has not graduated, this returns the cold-start calibration report and the view
// says plainly that accuracy improves as more posts are tracked.
import { trackedCompetitorSnapshots } from "./competitors";
import { activeClient } from "./clients/context";
import {
  clientCompetitorSnapshots,
  readClientBenchmarks,
  readClientCompetitors,
} from "./clients/store";
import { hasInstagramGraph } from "./graph/client";
import { fetchFollowFlow } from "./graph/follows";
import { ownerAccount } from "./apify/accounts";
import { calibrationReport, currentNiche } from "./predict";
import {
  growthSeries,
  latestSnapshot,
  readClient,
  readOutcomes,
  readPosts,
  readEras,
  readInsights,
} from "./store";
import { hasDurableStore } from "./store";
import {
  PLATFORM_IDS,
  lanePerformance,
  organicPosts,
  viewsOf,
  type GrowthPoint,
  type PostRecord,
} from "@/lib/analytics-types";
import {
  DEFAULT_PRIMARY_METRIC,
  GOAL_LABEL,
  growthTrajectory,
  periodTrajectory,
  type GrowthTrajectory,
} from "@/lib/growth";
import { goalScorecard } from "@/lib/goal-scorecard";
import { followersIn, monthlyReview, type MonthlyReview } from "@/lib/monthly-review";
import {
  asMonth,
  istDay,
  lastFullMonth,
  lastFullWeek,
  periodWindow,
  previousWindow,
  shiftMonth,
  shiftWeek,
  weekStart,
} from "@/lib/report-periods";
import { laneScorecard, type LaneColumn } from "@/lib/lane-scorecard";
import { withLinkedIn } from "@/lib/linkedin-review";
import { workflowSummary } from "./workflow-report";
import { readLinkedInAnalytics, readLinkedInDays, readLinkedInPeriod } from "./linkedin-analytics";
import type { ReportRange } from "@/lib/report-types";
import type { ClientReport, ClientReportPlatform, PeriodTotals } from "@/lib/report-types";

/** What the account published and earned across `posts`: organic only. */
export function periodTotals(posts: PostRecord[]): PeriodTotals {
  const organic = posts.filter((post) => !post.pinned);
  const likes = organic.reduce((sum, post) => sum + post.likes, 0);
  const comments = organic.reduce((sum, post) => sum + post.comments, 0);
  const formats: PeriodTotals["formats"] = {};
  for (const post of organic) formats[post.format] = (formats[post.format] ?? 0) + 1;
  return {
    posts: organic.length,
    views: organic.reduce((sum, post) => sum + viewsOf(post), 0),
    likes,
    comments,
    interactionsPerPost: organic.length ? Math.round((likes + comments) / organic.length) : 0,
    formats,
  };
}

/** The follower change across `points`, oldest to newest; null without two of them. */
export function followerChange(points: GrowthPoint[]): number | null {
  const first = points[0];
  const last = points[points.length - 1];
  return first && last && points.length > 1 ? last.followers - first.followers : null;
}

/** Posts worth showing a client: their own, organic, best first. */
function bestPosts(posts: PostRecord[], limit: number): PostRecord[] {
  return organicPosts(posts)
    .slice()
    .sort((a, b) => {
      const aScore = a.insight?.reach || a.insight?.views || a.views || a.likes;
      const bScore = b.insight?.reach || b.insight?.views || b.views || b.likes;
      return bScore - aScore;
    })
    .slice(0, limit);
}

// Where a period starts and ends, and the period it is compared with, live in
// lib/report-periods.ts (26 Nov 2026) so the period dropdown agrees with them.
export { periodWindow, previousWindow };

async function platformReport(
  platform: (typeof PLATFORM_IDS)[number],
  primaryMetric: string,
  engagementStart: string | null,
  range: ReportRange,
): Promise<ClientReportPlatform | null> {
  const owner = ownerAccount(platform);
  // A client from Studio (Phase 5) has its own account figures, but no
  // suggestions, predictions or outcomes yet: those are Pritesh's alone, so
  // they are never read for a client and the sections built on them are left
  // out of its report.
  const forClient = activeClient() !== null;

  const [snapshot, allGrowth, allPosts, outcomes, eras] = await Promise.all([
    latestSnapshot(platform, owner.handle).catch(() => null),
    growthSeries(platform, owner.handle).catch(() => []),
    // Enough for a 90-day period and the 90 days before it (Pritesh posts
    // about twice a day across both platforms); the default 60 cut it short.
    readPosts(platform, owner.handle, 400).catch(() => [] as PostRecord[]),
    forClient ? Promise.resolve([]) : readOutcomes(platform).catch(() => []),
    readEras(platform, owner.handle).catch(() => []),
  ]);

  // The period scopes what the client reads as "this period": the follower
  // change, the best posts and the lanes. The track-record sections below —
  // calibration and the goal scorecard — stay cumulative on purpose: they
  // answer "has the advice worked", which a 30-day slice would answer from
  // a handful of posts.
  const window = periodWindow(range);
  const { since, until, label: periodLabel } = window;
  // Stored times are ISO strings, so they compare in time order.
  const inPeriod = (iso: string) => (!since || iso >= since) && (!until || iso < until);
  const growth = allGrowth.filter((point) => inPeriod(point.capturedAt));
  const posts = allPosts.filter((post) => inPeriod(post.publishedAt));
  const before = previousWindow(range);
  const inBefore = (iso: string) =>
    Boolean(before?.since && iso >= before.since && (!before.until || iso < before.until));

  // Nothing synced for this platform yet — omitted entirely rather than shown
  // as an empty section, which reads to a client as a broken report.
  if (!snapshot) return null;

  const noCalibration = {
    made: 0,
    scored: 0,
    directionalHits: 0,
    insideRange: 0,
    calibrated: false,
    note: "",
    samples: [],
  };
  const niche = forClient ? platform : await currentNiche(platform).catch(() => platform);
  // All time, and (27 Nov 2026) the chosen period on its own, so a calendar
  // month's Technical report scores that month's suggestions.
  const [calibrationAll, calibrationPeriod] = forClient
    ? [noCalibration, null]
    : await Promise.all([
        calibrationReport(platform, niche),
        since ? calibrationReport(platform, niche, { since, until }) : Promise.resolve(null),
      ]);
  const calibration = calibrationPeriod ?? calibrationAll;

  // From the last sync before the period (when it is within four days), so a
  // month's change runs from the end of the month before: the same figure as
  // the monthly report's (lib/monthly-review.ts), on both reports.
  const followers = followersIn(allGrowth, since, until);
  const followersGained = followers.followerChange ?? 0;
  const periodDays = followers.followerDays ?? 0;

  // Every period with one before it gets the same tabs as a month: custom
  // dates (30 Nov 2026), and the last 7 and 90 days (14 Dec 2026). The single
  // summary page left out the numbers, topics, posts and audience. Only "All
  // time", with nothing to compare, keeps it.
  const monthly = before
    ? await monthlyFor({
        platform,
        forClient,
        window,
        before,
        posts,
        previousPosts: allPosts.filter((post) => inBefore(post.publishedAt)),
        growth: allGrowth,
        handle: snapshot.handle,
        displayName: snapshot.displayName,
      }).catch((error: unknown) => {
        console.error(`[report:${platform}] monthly review failed:`, error);
        return null;
      })
    : null;

  // The team's work in the period (27 Nov 2026), read before the goal's
  // weeks below, which count the scripts that went live in it.
  const workflow = forClient
    ? null
    : await workflowSummary(
        platform,
        { since, until },
        before ? { since: before.since, until: before.until } : null,
        allPosts,
      ).catch((error: unknown) => {
        console.error(`[report:${platform}] workflow not read:`, error);
        return null;
      });

  return {
    platform,
    monthly,
    laneCard: platform === "instagram" ? laneCardFor(range, allPosts) : null,
    handle: snapshot.handle,
    displayName: snapshot.displayName,
    followers: snapshot.followers,
    growth,
    followersGained,
    periodDays,
    postsTracked: organicPosts(posts).length,
    topPosts: bestPosts(posts, 5),
    lanes: lanePerformance(posts),
    calibration,
    calibrationAll: calibrationPeriod ? calibrationAll : null,
    // A period's own trajectory against the period before (27 Nov 2026);
    // "All time" keeps the trailing reading.
    trajectory: (since
      ? periodTrajectory(
          allGrowth,
          { since, until, name: window.name },
          before ? { since: before.since, until: before.until, name: before.name } : null,
          primaryMetric,
          engagementStart,
        )
      : growthTrajectory(allGrowth, primaryMetric, engagementStart)) as GrowthTrajectory | null,
    workflow,
    previousLanes: before
      ? lanePerformance(allPosts.filter((post) => inBefore(post.publishedAt)))
      : null,
    previousFollowersGained: before
      ? followersIn(allGrowth, before.since, before.until).followerChange
      : null,
    previousPostsTracked: before
      ? organicPosts(allPosts.filter((post) => inBefore(post.publishedAt))).length
      : null,
    // A.5 — weeks containing a published suggestion, against the rest.
    eras: eras.map((era) => ({ startsAt: era.startsAt, label: era.label })),
    periodLabel,
    totals: periodTotals(posts),
    previous: before
      ? {
          ...periodTotals(allPosts.filter((post) => inBefore(post.publishedAt))),
          followersGained: followerChange(allGrowth.filter((point) => inBefore(point.capturedAt))),
        }
      : null,
    // The period's own weeks (27 Nov 2026), and all time beside them: a month
    // holds four weeks, too few to compare on its own, so the all-time
    // comparison stays as the context.
    ...(() => {
      if (forClient) return { goalScore: null, goalScoreAll: null };
      const published = outcomes
        .filter((row) => row.excludedReason == null)
        .map((row) => row.publishedAt ?? row.measuredAt)
        .filter((iso): iso is string => Boolean(iso));
      const all = goalScorecard(allGrowth, published, primaryMetric, engagementStart);
      if (!since) return { goalScore: all, goalScoreAll: null };
      const inside = (iso: string) => iso >= since && (!until || iso < until);
      const lead = allGrowth.filter((point) => point.capturedAt < since).pop();
      const points = [
        ...(lead && Date.parse(since) - Date.parse(lead.capturedAt) <= 4 * 86_400_000
          ? [lead]
          : []),
        ...allGrowth.filter((point) => inside(point.capturedAt)),
      ];
      return {
        // The period's weeks count the scripts that went live in them (the
        // posts found for "I filmed this"), not only those measured so far:
        // a measurement comes days after a post, so a week would read empty.
        goalScore: goalScorecard(
          points,
          workflow ? workflow.publishedAt : published.filter(inside),
          primaryMetric,
          engagementStart,
        ),
        goalScoreAll: all,
      };
    })(),
  };
}

/**
 * The lane scorecard (8 Dec 2026), like the agency's "Reels Performance"
 * deck: the chosen month and the two before it, or the chosen week and the
 * two before it, and the plan for the month or week after. Monthly and weekly
 * reports only.
 */
function laneCardFor(range: ReportRange, allPosts: PostRecord[]): ClientReportPlatform["laneCard"] {
  const now = Date.now();
  const month =
    range.period === "month" || asMonth(range) ? (asMonth(range) ?? lastFullMonth(now)) : null;
  const week =
    range.period === "week"
      ? range.week && weekStart(range.week) !== null
        ? range.week
        : lastFullWeek(now)
      : null;
  if (!month && !week) return null;
  const rangeOf = (key: string): ReportRange =>
    month ? { period: "month", month: key } : { period: "week", week: key };
  const shift = (key: string, back: number) =>
    month ? shiftMonth(key, back) : shiftWeek(key, back);
  const key = (month ?? week)!;
  const columns: LaneColumn[] = [2, 1, 0].map((back) => {
    const column = shift(key, back);
    const window = periodWindow(rangeOf(column), now);
    return {
      key: column,
      // "Sep" for a month, as the deck heads its columns; "23–29 Nov" for a week.
      short: month ? window.short.replace(/ \d{4}/, "") : window.short,
      name: window.name,
      since: window.since!,
      until: window.until,
    };
  });
  const card = laneScorecard({ posts: allPosts, columns });
  if (!card) return null;
  const next = shift(key, -1);
  // Read as of before it starts, so a December already under way is still
  // "December", running to 31 December, not "December so far".
  const nextWindow = periodWindow(rangeOf(next), Date.parse(columns[0]!.since));
  const lastDay = new Date(Date.parse(nextWindow.until ?? nextWindow.since!) - 1);
  return {
    ...card,
    unit: month ? "month" : "week",
    planFor: {
      key: `${month ? "month" : "week"}:${next}`,
      name: month ? nextWindow.name : nextWindow.short,
      reviewOn: lastDay.toLocaleDateString("en-GB", {
        day: "numeric",
        month: "long",
        timeZone: "Asia/Kolkata",
      }),
    },
  };
}

/**
 * The monthly report for one platform (26 Nov 2026): the two periods' posts
 * and syncs, the tracked competitors as the dashboard reads them, and
 * Instagram's own panel. Read-only, like the rest of the report.
 */
async function monthlyFor(input: {
  platform: (typeof PLATFORM_IDS)[number];
  forClient: boolean;
  window: ReturnType<typeof periodWindow>;
  before: NonNullable<ReturnType<typeof previousWindow>>;
  posts: PostRecord[];
  previousPosts: PostRecord[];
  growth: GrowthPoint[];
  handle: string;
  displayName: string;
}): Promise<MonthlyReview> {
  const { platform, window, before } = input;
  const chosen = activeClient();
  // The same competitors, and the same 60 stored posts each, as the
  // dashboard's competitor table, so the two never disagree.
  const [snapshots, aspirational, insights] = await Promise.all([
    chosen
      ? readClientCompetitors(chosen.id, platform)
          .then((handles) => clientCompetitorSnapshots(platform, handles))
          .catch(() => [])
      : trackedCompetitorSnapshots(platform).catch(() => []),
    chosen
      ? readClientBenchmarks(chosen.id, platform).catch(() => [] as string[])
      : Promise.resolve([] as string[]),
    platform === "instagram" && hasInstagramGraph() && !input.forClient
      ? readInsights(platform, ownerAccount(platform).handle).catch(() => null)
      : Promise.resolve(null),
  ]);
  const rivals = await Promise.all(
    snapshots.map(async (snapshot) => ({
      handle: snapshot.handle,
      displayName: snapshot.displayName,
      followers: snapshot.followers,
      posts: await readPosts(platform, snapshot.handle).catch(() => [] as PostRecord[]),
      ...(aspirational.includes(snapshot.handle) ? { aspirational: true } : {}),
    })),
  );
  const ends = window.until ? Date.parse(window.until) : Date.now();
  const previousDays = Math.max(
    1,
    Math.round(
      ((before.until ? Date.parse(before.until) : Date.now()) - Date.parse(before.since!)) /
        86_400_000,
    ),
  );
  const review = monthlyReview({
    platform,
    current: { posts: input.posts, since: window.since, until: window.until, days: window.days },
    previous: {
      posts: input.previousPosts,
      since: before.since,
      until: before.until,
      days: previousDays,
    },
    growth: input.growth,
    handle: input.handle,
    displayName: input.displayName,
    labels: {
      currentShort: window.short,
      previousShort: before.short,
      currentName: window.name,
      previousName: before.name,
    },
    rivals,
    insights,
    // Instagram's panel is the last 28 days up to its capture: it describes a
    // period only when that period ended within the last few days.
    periodIsRecent: Date.now() - ends <= 3 * 86_400_000,
  });
  if (platform === "instagram" && hasInstagramGraph() && !input.forClient)
    return withFollowFlow(review, window, before);
  return platform === "linkedin"
    ? withLinkedInFigures(review, input, window, before).catch((error: unknown) => {
        console.error("[report:linkedin] LinkedIn figures unavailable:", error);
        return review;
      })
    : review;
}

/** LinkedIn's day for an instant, as YYYY-MM-DD in IST, the report's days. */
const linkedInDay = (ms: number) => {
  const { year, month, day } = istDay(ms);
  return `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
};

/**
 * A period as whole days in IST: `start` inclusive, `end` exclusive, the day
 * after the last day touched, so "1–26 Oct" (ending mid-26 Oct, the same days
 * as November so far) includes 26 Oct; for "up to now", tomorrow.
 */
const daySpan = (since: string, until: string | null) => ({
  start: linkedInDay(Date.parse(since)),
  end: linkedInDay((until ? Date.parse(until) - 1 : Date.now()) + 86_400_000),
});

/**
 * Instagram's own count of who followed and who unfollowed in each period
 * (30 Nov 2026), the same count as the dashboard's "+26 followed · −44
 * unfollowed". Free: Instagram's API, asked when the report opens. Pritesh's
 * alone, as his is the one Meta connection. Left out for a period further
 * back than Instagram keeps (about a year).
 */
async function withFollowFlow(
  review: MonthlyReview,
  window: ReturnType<typeof periodWindow>,
  before: NonNullable<ReturnType<typeof previousWindow>>,
): Promise<MonthlyReview> {
  const [now, then] = await Promise.all([
    fetchFollowFlow(daySpan(window.since!, window.until)).catch(() => null),
    fetchFollowFlow(daySpan(before.since!, before.until)).catch(() => null),
  ]);
  const add = (figures: MonthlyReview["current"], flow: typeof now) =>
    flow && !flow.capped
      ? { ...figures, followed: flow.followed, unfollowed: flow.unfollowed }
      : figures;
  return { ...review, current: add(review.current, now), previous: add(review.previous, then) };
}

/**
 * LinkedIn's own figures for both periods (26 Nov 2026): stored days, each
 * post's impressions, and members reached, which LinkedIn is asked for once
 * per period a day (free; cached, as the LinkedIn page does). Without a
 * LinkedIn connection or stored days, the review is returned as it was.
 */
async function withLinkedInFigures(
  review: MonthlyReview,
  input: { posts: PostRecord[]; previousPosts: PostRecord[] },
  window: ReturnType<typeof periodWindow>,
  before: NonNullable<ReturnType<typeof previousWindow>>,
): Promise<MonthlyReview> {
  const days = await readLinkedInDays();
  if (!days.length) return review;
  const current = daySpan(window.since!, window.until);
  const previous = daySpan(before.since!, before.until);
  const [nowReach, thenReach, analytics] = await Promise.all([
    readLinkedInPeriod(current).catch(() => null),
    readLinkedInPeriod(previous).catch(() => null),
    readLinkedInAnalytics().catch(() => null),
  ]);
  const impressions: Record<string, number> = {};
  for (const row of analytics?.posts ?? [])
    if (row.impressions !== null) impressions[row.postId] = row.impressions;
  return withLinkedIn(review, {
    days,
    current: { ...current, membersReached: nowReach?.membersReached ?? null },
    previous: { ...previous, membersReached: thenReach?.membersReached ?? null },
    impressions,
    currentPosts: input.posts,
    previousPosts: input.previousPosts,
  });
}

/**
 * The whole report.
 *
 * Deliberately read-only and side-effect free: opening it must never trigger a
 * sync. A client may open this link at any hour, and a page that quietly spends
 * Apify credit each time it is viewed is a bill nobody agreed to.
 */
export async function loadReport(range: ReportRange = { period: "30d" }): Promise<ClientReport> {
  const client = await readClient().catch(() => null);
  const primaryMetric = client
    ? client.primaryMetric || DEFAULT_PRIMARY_METRIC[client.growthGoal]
    : "follower_growth_rate";

  const platforms = (
    await Promise.all(
      PLATFORM_IDS.map((platform) =>
        platformReport(platform, primaryMetric, client?.engagementStart ?? null, range).catch(
          (error: unknown) => {
            console.error(`[report:${platform}] failed:`, error);
            return null;
          },
        ),
      ),
    )
  ).filter((entry): entry is ClientReportPlatform => entry !== null);

  // Tracked-competitor COUNT only. A client report says how broad the benchmark
  // set is without naming anyone in it — those handles are the agency's
  // research, and a shareable link is the wrong place for them.
  const chosen = activeClient();
  const tracked = await Promise.all(
    PLATFORM_IDS.map((platform) =>
      chosen
        ? readClientCompetitors(chosen.id, platform).catch(() => [])
        : trackedCompetitorSnapshots(platform).catch(() => []),
    ),
  );

  return {
    generatedAt: new Date().toISOString(),
    period: range.period,
    periodLabel: periodWindow(range).label,
    previousLabel: previousWindow(range)?.label ?? null,
    previousName: previousWindow(range)?.name ?? null,
    periodName: periodWindow(range).name,
    monthly: periodWindow(range).monthly,
    goal: client
      ? {
          growthGoal: client.growthGoal,
          primaryMetric,
          label: GOAL_LABEL[client.growthGoal],
        }
      : null,
    platforms,
    benchmarkedAgainst: tracked.reduce((sum, list) => sum + list.length, 0),
    suggestions: !chosen,
    // Set per viewer by forViewer; loadReport itself does not know who asks.
    admin: false,
    ephemeral: !hasDurableStore(),
  };
}

/**
 * The report as one viewer may see it (27 Nov 2026). The Technical
 * performance report is for admins: anyone else gets the Performance
 * report's figures and none of the team's working out (the goal's trend,
 * whether our advice moved it, how our predictions have held up, the
 * strategy-change markers), so it cannot be read from the page's data either.
 */
export function forViewer(report: ClientReport, admin: boolean): ClientReport {
  if (admin) return { ...report, admin: true };
  return {
    ...report,
    admin: false,
    goal: null,
    benchmarkedAgainst: 0,
    platforms: report.platforms.map((entry) => ({
      ...entry,
      trajectory: null,
      goalScore: null,
      goalScoreAll: null,
      calibrationAll: null,
      workflow: null,
      eras: [],
      calibration: {
        made: 0,
        scored: 0,
        directionalHits: 0,
        insideRange: 0,
        calibrated: false,
        note: "",
        samples: [],
      },
    })),
  };
}
