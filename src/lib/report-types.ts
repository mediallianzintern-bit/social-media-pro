// Shapes for the client report view. Client-safe — no server imports.
import type {
  ContentFormat,
  GrowthPoint,
  LanePerformance,
  PlatformId,
  PostRecord,
} from "@/lib/analytics-types";
import type { CalibrationReport } from "@/lib/prediction";
import type { GrowthGoal, GrowthTrajectory } from "@/lib/growth";
import type { GoalScorecard } from "@/lib/goal-scorecard";
import type { MonthlyReview } from "@/lib/monthly-review";
import type { LaneScorecard } from "@/lib/lane-scorecard";
import type { WorkflowSummary } from "@/lib/workflow-types";

/**
 * T49 — the reporting period a client report covers.
 *
 * Calendar periods only. "Era" is the agency's own word for a strategy change
 * and means nothing to a client reading a report, so it stays on the internal
 * dashboard and never appears here.
 */
export type ReportPeriod = "7d" | "30d" | "90d" | "all" | "week" | "month" | "custom";

/** The quick choices; "custom" is chosen with its own dates. */
export const REPORT_PERIODS: Exclude<ReportPeriod, "custom" | "month" | "week">[] = [
  "7d",
  "30d",
  "90d",
  "all",
];

export const REPORT_PERIOD_LABEL: Record<ReportPeriod, string> = {
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  "90d": "Last 90 days",
  all: "All time",
  week: "A week",
  month: "A month",
  custom: "Custom dates",
};

/**
 * What a report covers (19 Nov 2026): a quick period, or "custom" with its
 * own first and last day, both YYYY-MM-DD and both included.
 */
export interface ReportRange {
  period: ReportPeriod;
  from?: string | undefined;
  to?: string | undefined;
  /** For "month": the calendar month, YYYY-MM (26 Nov 2026). */
  month?: string | undefined;
  /** For "week": the week's Monday, YYYY-MM-DD, in IST (8 Dec 2026). */
  week?: string | undefined;
}

/**
 * What the account published and earned in a period (26 Nov 2026), for the
 * client-facing report. Organic posts only, counted by when they went up.
 */
export interface PeriodTotals {
  posts: number;
  /** Views as the platform counts them; 0 when it publishes none (still images, most LinkedIn). */
  views: number;
  likes: number;
  comments: number;
  /** Likes + comments per post, rounded. 0 with no posts. */
  interactionsPerPost: number;
  formats: Partial<Record<ContentFormat, number>>;
}

export interface ClientReportPlatform {
  platform: PlatformId;
  handle: string;
  displayName: string;
  followers: number;
  /** Oldest first. One point per stored sync. */
  growth: GrowthPoint[];
  /** Change across the whole stored history, not a rolling window. */
  followersGained: number;
  /** Days the growth figure spans, so it is never quoted without its period. */
  periodDays: number;
  postsTracked: number;
  topPosts: PostRecord[];
  lanes: LanePerformance[];
  /**
   * Predicted vs actual. In cold-start this carries no numeric prediction.
   * For a period (27 Nov 2026) it is that period's: ideas suggested in it and
   * posts published in it.
   */
  calibration: CalibrationReport;
  /** All time, beside a period's `calibration`; null for "All time" itself. */
  calibrationAll: CalibrationReport | null;
  /** The period before's lanes, its follower change and posts, to compare with. */
  previousLanes: LanePerformance[] | null;
  previousFollowersGained: number | null;
  previousPostsTracked: number | null;
  /** Addendum A.2 — the primary metric's trajectory. Null without history. */
  trajectory: GrowthTrajectory | null;
  /**
   * Addendum A.5 — did our advice move the primary metric? Correlational.
   * For a period (27 Nov 2026), the period's own weeks.
   */
  goalScore: GoalScorecard | null;
  /** All time, beside a period's `goalScore`; null for "All time" itself. */
  goalScoreAll: GoalScorecard | null;
  /**
   * The team's work in the period (27 Nov 2026): topics ticked, crossed and
   * saved, scripts written and approved, filmed, 14-day reviews and their
   * lessons, and the AI spend. Technical report only; null for a client.
   */
  workflow: WorkflowSummary | null;
  /** T58 — confirmed eras, for markers on the growth chart. */
  eras: Array<{ startsAt: string; label: string }>;
  /**
   * The window the follower change, best posts and lanes were computed over,
   * in words — for "Current era" that names the era, or says it fell back.
   */
  periodLabel: string;
  /** This period's totals, for the client-facing report. */
  totals: PeriodTotals;
  /**
   * The same totals for the period just before, of the same length, and the
   * follower change over it (null without two syncs in it). Null for "All
   * time" and an open-ended custom period, which have no period before them.
   */
  previous: (PeriodTotals & { followersGained: number | null }) | null;
  /**
   * The monthly report (26 Nov 2026), laid out like the agency's monthly
   * report: this period against the one before, topic by topic and post by
   * post. Present when the period is about a month; null otherwise.
   */
  monthly: MonthlyReview | null;
  /**
   * The content-lane scorecard (8 Dec 2026), Instagram's monthly and weekly
   * reports only: the period and the two before it, lane by lane, and the
   * plan for the next one.
   */
  laneCard:
    | (LaneScorecard & {
        unit: "month" | "week";
        planFor: {
          /** The saved plan's key: "month:2026-12", "week:2026-11-30". */
          key: string;
          /** "December", "30 Nov – 6 Dec". */
          name: string;
          /** The plan period's last day, "31 December". */
          reviewOn: string;
        };
      })
    | null;
}

export interface ClientReport {
  generatedAt: string;
  /** The period this report was asked for. */
  period: ReportPeriod;
  /** How the period reads: "Last 30 days", or "1 Oct 2026 – 31 Oct 2026". */
  periodLabel: string;
  /** How the period before reads in full: "September 2026 (1–30 Sep)"; null when there is none. */
  previousLabel: string | null;
  /** The period before inside a sentence: "September", "the 30 days before". */
  previousName: string | null;
  /** The period itself inside a sentence: "October", "the last 30 days" (27 Nov 2026). */
  periodName: string;
  /** The period is about a month, so the report is the monthly one. */
  monthly: boolean;
  /** Addendum A.6 — the goal the whole report is written against. */
  goal: { growthGoal: GrowthGoal; primaryMetric: string; label: string } | null;
  platforms: ClientReportPlatform[];
  /** How many accounts the benchmark set covers. Deliberately a count, not names. */
  benchmarkedAgainst: number;
  /** False for a client from Studio, which has no suggestions to score yet. */
  suggestions: boolean;
  /**
   * The viewer is an admin (27 Nov 2026), so may open the Technical
   * performance report. For anyone else its figures are not sent at all.
   */
  admin: boolean;
  ephemeral: boolean;
}
