// The content-lane scorecard (8 Dec 2026), laid out like the agency's "Reels
// Performance" deck (Sep–Nov 2026): each lane's reach, views, watch time,
// saves and engagement in each of three periods, the best lane on each
// metric, a score out of 10, the top reels on each metric, and a plan.
//
// The deck's own definitions, so the numbers match it:
//   - Reels only, pinned ones left out, each in its content lane.
//   - Reach, views, watch time and saves: the lane's median reel.
//   - Engagement %: (likes + comments + shares) ÷ views, pooled over the lane.
//   - Score: the lane's figure ÷ the best lane's figure that period, × 10, so
//     10 is the best lane on that metric that period.
//   - A lane's score on a metric: the average over the periods it posted in.
//   - Overall: the average of its five metric scores.
//
// Pure and client-safe: stored posts only, no model call, nothing spent.
import { engagementsOf, median, viewsOf, type PostRecord } from "@/lib/analytics-types";

export const LANE_METRICS = ["reach", "views", "watch", "saves", "engagement"] as const;
export type LaneMetric = (typeof LANE_METRICS)[number];

export const METRIC_LABEL: Record<LaneMetric, string> = {
  reach: "Reach",
  views: "Views",
  watch: "Watch time",
  saves: "Saves",
  engagement: "Engagement",
};

/** One period the scorecard covers: a month or a week. */
export interface LaneColumn {
  /** "2026-11" or "2026-11-23". */
  key: string;
  /** For a column: "Nov", "23–29 Nov". */
  short: string;
  /** Inside a sentence: "November", "23–29 Nov". */
  name: string;
  since: string;
  /** Exclusive; null for a period still running. */
  until: string | null;
}

export type MetricValues = Record<LaneMetric, number | null>;

export interface LaneCell {
  reels: number;
  values: MetricValues;
  /** Out of 10 against the best lane that period; null where the lane has no figure. */
  scores: MetricValues;
}

export interface LaneRow {
  lane: string;
  /** One per column; null where the lane posted no reels that period. */
  cells: Array<LaneCell | null>;
  /** Average of the period scores, per metric. */
  metricScores: MetricValues;
  /** Average of the five metric scores. */
  overall: number | null;
  /** The metrics it scores best on, strongest first: what the lane is good for. */
  strengths: LaneMetric[];
  /** At most two reels in every period: one reel can win a metric on its own. */
  indicative: boolean;
}

export interface ColumnTotals {
  reels: number;
  views: number;
  /** Null where no reel was measured. */
  saves: number | null;
  /** Mean of the reels' average watch, in seconds. */
  averageWatch: number | null;
  engagement: number | null;
}

export interface ReelRow {
  postId: string;
  url?: string;
  title: string;
  lane: string;
  publishedAt: string;
  values: MetricValues;
}

export interface BestLane {
  lane: string;
  value: number;
  reels: number;
}

export interface PlanDraft {
  lane: string;
  overall: number | null;
  /** The metrics suggested to grow: the lane's strengths. */
  metrics: LaneMetric[];
  /** A target per metric, from the lane's best period. */
  targets: Partial<Record<LaneMetric, string>>;
  /** Reels to post: the account's usual number a period, shared by output and score. */
  reels: number;
  /** What to change: two or three actions, each from the lane's own Reels. */
  actions: string[];
}

export interface LaneScorecard {
  columns: LaneColumn[];
  lanes: LaneRow[];
  totals: ColumnTotals[];
  /** Per metric, per column: the best lane. */
  best: Record<LaneMetric, Array<BestLane | null>>;
  /** Per metric, per column: the top three reels. */
  top: Record<LaneMetric, ReelRow[][]>;
  /** Reels in the periods with no lane yet, left out of the lane figures. */
  unlabelled: number;
  plan: PlanDraft[];
}

const isReel = (post: PostRecord) => post.format === "reel" && !post.pinned;
const laneKey = (name: string) => name.trim().toLowerCase();
const isOther = (name: string) => laneKey(name) === "other";
const mean = (values: number[]) =>
  values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
const medianOrNull = (values: number[]) => (values.length ? median(values) : null);

/** The caption's first line, clipped. */
function titleOf(caption: string): string {
  const line =
    caption
      .split("\n")
      .map((part) => part.trim())
      .find(Boolean) ?? "";
  if (!line) return "(no caption)";
  return line.length > 70 ? `${line.slice(0, 67).trimEnd()}…` : line;
}

function reelValues(post: PostRecord): MetricValues {
  const views = viewsOf(post);
  const watch = post.insight?.avgWatchMs;
  return {
    reach: post.insight ? post.insight.reach : null,
    views: views > 0 ? views : null,
    watch: watch && watch > 0 ? watch / 1000 : null,
    saves: post.insight ? post.insight.saved : null,
    engagement: views > 0 ? engagementsOf(post) / views : null,
  };
}

/** A lane's figures for one period, by the deck's definitions. */
function cellValues(reels: PostRecord[]): MetricValues {
  const rows = reels.map(reelValues);
  const pick = (metric: LaneMetric) =>
    rows.map((row) => row[metric]).filter((value): value is number => value !== null);
  const viewed = reels.filter((post) => viewsOf(post) > 0);
  const views = viewed.reduce((sum, post) => sum + viewsOf(post), 0);
  return {
    reach: medianOrNull(pick("reach")),
    views: medianOrNull(pick("views")),
    watch: medianOrNull(pick("watch")),
    saves: medianOrNull(pick("saves")),
    engagement:
      views > 0 ? viewed.reduce((sum, post) => sum + engagementsOf(post), 0) / views : null,
  };
}

/** Rounded down to two significant figures: 1,238 → 1,200; 7.8 → 7.8; 11 → 11. */
function floor2(value: number): number {
  if (value <= 0) return 0;
  const step = 10 ** (Math.floor(Math.log10(value)) - 1);
  return Math.floor(value / step) * step;
}

const thousands = (value: number) => new Intl.NumberFormat("en-US").format(Math.round(value));

/** A target from the lane's best period: "Median reach 1,200+", "Engagement 7.8%+". */
export function targetText(metric: LaneMetric, best: number): string {
  if (metric === "engagement") return `Engagement ${(Math.floor(best * 1000) / 10).toFixed(1)}%+`;
  if (metric === "watch") return `Watch ${Math.floor(best)} s or more`;
  const value = floor2(best);
  const word = metric === "reach" ? "reach" : metric === "views" ? "views" : "saves";
  return `Median ${word} ${thousands(value)}+`;
}

export function laneScorecard(input: {
  posts: PostRecord[];
  columns: LaneColumn[];
}): LaneScorecard | null {
  const { columns } = input;
  const inColumn = columns.map((column) =>
    input.posts.filter(
      (post) =>
        isReel(post) &&
        post.publishedAt >= column.since &&
        (!column.until || post.publishedAt < column.until),
    ),
  );
  if (!inColumn.some((reels) => reels.length)) return null;

  // Lanes, by name as the taxonomy spells them.
  const names = new Map<string, string>();
  for (const reels of inColumn)
    for (const post of reels)
      if (post.contentLane) names.set(laneKey(post.contentLane), post.contentLane);
  const keys = [...names.keys()];

  const cells: Array<Array<LaneCell | null>> = keys.map((key) =>
    inColumn.map((reels) => {
      const lane = reels.filter((post) => post.contentLane && laneKey(post.contentLane) === key);
      if (!lane.length) return null;
      const values = cellValues(lane);
      return { reels: lane.length, values, scores: { ...values } };
    }),
  );

  // Scores: against the best lane on each metric in each period.
  const best = Object.fromEntries(
    LANE_METRICS.map((metric) => [metric, columns.map(() => null as BestLane | null)]),
  ) as Record<LaneMetric, Array<BestLane | null>>;
  columns.forEach((_, c) => {
    for (const metric of LANE_METRICS) {
      let top: BestLane | null = null;
      keys.forEach((key, l) => {
        const cell = cells[l]![c];
        const value = cell?.values[metric];
        if (cell && value !== null && value !== undefined && (!top || value > top.value))
          top = { lane: names.get(key)!, value, reels: cell.reels };
      });
      best[metric][c] = top;
      const max = (top as BestLane | null)?.value ?? 0;
      for (const row of cells) {
        const cell = row[c];
        if (!cell) continue;
        const value = cell.values[metric];
        cell.scores[metric] = value === null || max <= 0 ? null : (value / max) * 10;
      }
    }
  });

  const lanes: LaneRow[] = keys
    .map((key, l) => {
      const row = cells[l]!;
      const metricScores = Object.fromEntries(
        LANE_METRICS.map((metric) => [
          metric,
          mean(
            row
              .map((cell) => cell?.scores[metric] ?? null)
              .filter((value): value is number => value !== null),
          ),
        ]),
      ) as MetricValues;
      const scored = LANE_METRICS.map((metric) => metricScores[metric]).filter(
        (value): value is number => value !== null,
      );
      // Views and reach move together; reach stands for both.
      const strengths = (["reach", "watch", "saves", "engagement"] as LaneMetric[])
        // On the score as the page shows it: a 5.98 reads "6.0" and counts.
        .filter((metric) => Number((metricScores[metric] ?? 0).toFixed(1)) >= 6)
        .sort((a, b) => (metricScores[b] ?? 0) - (metricScores[a] ?? 0))
        .slice(0, 2);
      return {
        lane: names.get(key)!,
        cells: row,
        metricScores,
        overall: mean(scored),
        strengths,
        indicative: row.every((cell) => !cell || cell.reels <= 2),
      };
    })
    .sort((a, b) => {
      const total = (row: LaneRow) => row.cells.reduce((sum, cell) => sum + (cell?.reels ?? 0), 0);
      return Number(isOther(a.lane)) - Number(isOther(b.lane)) || total(b) - total(a);
    });

  const totals: ColumnTotals[] = inColumn.map((reels) => {
    const measured = reels.filter((post) => post.insight);
    const watch = reels
      .map((post) => post.insight?.avgWatchMs ?? 0)
      .filter((value) => value > 0)
      .map((value) => value / 1000);
    const views = reels.reduce((sum, post) => sum + viewsOf(post), 0);
    const viewed = reels.filter((post) => viewsOf(post) > 0);
    return {
      reels: reels.length,
      views,
      saves: measured.length ? measured.reduce((sum, post) => sum + post.insight!.saved, 0) : null,
      averageWatch: mean(watch),
      engagement:
        views > 0 ? viewed.reduce((sum, post) => sum + engagementsOf(post), 0) / views : null,
    };
  });

  const top = Object.fromEntries(
    LANE_METRICS.map((metric) => [
      metric,
      inColumn.map((reels) =>
        reels
          .filter((post) => post.contentLane)
          .map((post) => ({
            postId: post.postId,
            ...(post.url ? { url: post.url } : {}),
            title: titleOf(post.caption),
            lane: names.get(laneKey(post.contentLane!)) ?? post.contentLane!,
            publishedAt: post.publishedAt,
            values: reelValues(post),
          }))
          .filter((row) => row.values[metric] !== null)
          .sort((a, b) => b.values[metric]! - a.values[metric]!)
          .slice(0, 3),
      ),
    ]),
  ) as Record<LaneMetric, ReelRow[][]>;

  const reelsOf = (lane: string) =>
    inColumn.flatMap((reels, index) =>
      reels
        .filter((post) => post.contentLane && laneKey(post.contentLane) === laneKey(lane))
        .map((post) => ({ post, column: columns[index]! })),
    );
  const allotted = allot(
    lanes,
    Math.max(1, Math.round(mean(inColumn.map((reels) => reels.length)) ?? 0)),
  );
  const unit = columns[0]?.key.length === 7 ? "month" : "week";
  const plan: PlanDraft[] = lanes.map((row, index) => {
    const metrics = row.strengths.length
      ? row.strengths
      : // Leads on nothing yet: grow what it is least bad at.
        (["reach", "watch", "saves", "engagement"] as LaneMetric[])
          .filter((metric) => row.metricScores[metric] !== null)
          .sort((a, b) => (row.metricScores[b] ?? 0) - (row.metricScores[a] ?? 0))
          .slice(0, 1);
    return {
      lane: row.lane,
      overall: row.overall,
      metrics,
      targets: targetsFor(row, metrics),
      reels: allotted[index] ?? 1,
      actions: actionsFor(row, metrics, reelsOf(row.lane), lanes, unit),
    };
  });

  return {
    columns,
    lanes,
    totals,
    best,
    top,
    unlabelled: inColumn.reduce(
      (sum, reels) => sum + reels.filter((post) => !post.contentLane).length,
      0,
    ),
    plan,
  };
}

/** A target per metric: the lane's best period on it, rounded down. */
export function targetsFor(
  row: LaneRow,
  metrics: LaneMetric[],
): Partial<Record<LaneMetric, string>> {
  const out: Partial<Record<LaneMetric, string>> = {};
  for (const metric of metrics) {
    const values = row.cells
      .map((cell) => cell?.values[metric] ?? null)
      .filter((value): value is number => value !== null);
    if (values.length) out[metric] = targetText(metric, Math.max(...values));
  }
  return out;
}

/** The average score now on the chosen metrics. */
export function scoreNow(row: LaneRow, metrics: LaneMetric[]): number | null {
  return mean(
    metrics
      .map((metric) => row.metricScores[metric])
      .filter((value): value is number => value !== null),
  );
}

// ---------------------------------------------------------------------------
// The plan, worked out from the data (8 Dec 2026): how many Reels per lane and
// what to change, each action backed by the lane's own Reels. Rules only, no
// model call.
// ---------------------------------------------------------------------------

/**
 * The next period's Reels, shared between lanes: the account's usual number a
 * period, split by each lane's share of the Reels it posted, weighted by its
 * overall score, at least one each.
 */
export function allot(lanes: LaneRow[], total: number): number[] {
  if (!lanes.length) return [];
  const posted = lanes.map((lane) => lane.cells.reduce((sum, cell) => sum + (cell?.reels ?? 0), 0));
  const average = mean(lanes.map((lane) => lane.overall ?? 0)) || 1;
  const weights = lanes.map((lane, i) => posted[i]! * ((lane.overall ?? 0) / average));
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  const room = Math.max(0, total - lanes.length);
  const raw = weights.map((weight) => (weight / sum) * room);
  const out = raw.map((value) => 1 + Math.floor(value));
  // Largest remainders take what is left.
  let left = Math.max(lanes.length, total) - out.reduce((a, b) => a + b, 0);
  const order = raw
    .map((value, i) => ({ i, rest: value - Math.floor(value) }))
    .sort((a, b) => b.rest - a.rest);
  for (const { i } of order) {
    if (left <= 0) break;
    out[i]! += 1;
    left -= 1;
  }
  return out;
}

const pctText = (value: number) => `${(value * 100).toFixed(1)}%`;
const isQuestion = (post: PostRecord) => /\?/.test(post.caption.split("\n")[0] ?? "");
const asksComment = (post: PostRecord) => /\bcomment\b/i.test(post.caption);

function metricWords(metric: LaneMetric, value: number): string {
  if (metric === "engagement") return `${pctText(value)} engagement`;
  if (metric === "watch") return `${value.toFixed(1)} s watched`;
  if (metric === "saves")
    return `${thousands(value)} ${Math.round(value) === 1 ? "save" : "saves"}`;
  return `${thousands(value)} ${metric === "reach" ? "reached" : metric}`;
}

/** Compares two groups' typical figure; a sentence when one is clearly ahead. */
function compareGroups(
  a: PostRecord[],
  b: PostRecord[],
  metric: LaneMetric,
): { a: number; b: number } | null {
  const pick = (posts: PostRecord[]) =>
    medianOrNull(
      posts.map((post) => reelValues(post)[metric]).filter((v): v is number => v !== null),
    );
  if (a.length < 2 || b.length < 2) return null;
  const x = pick(a);
  const y = pick(b);
  if (x === null || y === null || y <= 0 || x <= 0) return null;
  // A save or two either way is noise.
  if (metric === "saves" && Math.abs(x - y) < 2) return null;
  return x >= y * 1.2 || y >= x * 1.2 ? { a: x, b: y } : null;
}

export function actionsFor(
  row: LaneRow,
  metrics: LaneMetric[],
  reels: Array<{ post: PostRecord; column: LaneColumn }>,
  lanes: LaneRow[],
  unit: "month" | "week",
): string[] {
  const actions: string[] = [];
  let build: string | null = null;
  let length: string | null = null;
  let opening: string | null = null;
  let cta: string | null = null;
  const weak: string[] = [];
  const lead = metrics[0] ?? "reach";
  const posts = reels.map((reel) => reel.post);

  // 1. The Reel to build on: the lane's best on its lead metric.
  const best = reels
    .map((reel) => ({ ...reel, value: reelValues(reel.post)[lead] }))
    .filter((reel): reel is typeof reel & { value: number } => reel.value !== null)
    .sort((a, b) => b.value - a.value)[0];
  if (best) {
    const views = viewsOf(best.post);
    const saves = best.post.insight?.saved;
    const extra = [
      lead !== "views" && views > 0 ? `${thousands(views)} views` : null,
      lead !== "saves" && saves ? metricWords("saves", saves) : null,
    ].filter(Boolean);
    build = `Build on "${titleOf(best.post.caption)}" (${best.column.short}): ${metricWords(lead, best.value)}${extra.length ? `, ${extra.join(", ")}` : ""}, the lane's best on ${METRIC_LABEL[lead].toLowerCase()}.`;
  }

  // 2. Length: the lane's best-watched Reels, and how much of them people kept.
  const timed = posts
    .map((post) => ({
      post,
      seconds: post.durationSeconds ?? 0,
      watch: (post.insight?.avgWatchMs ?? 0) / 1000,
    }))
    .filter((reel) => reel.seconds > 0 && reel.watch > 0)
    .sort((a, b) => b.watch - a.watch);
  if (timed.length >= 3) {
    const top = timed.slice(0, 3);
    const rest = timed.slice(3);
    const kept = (list: typeof timed) => median(list.map((reel) => reel.watch / reel.seconds));
    const lengths = top.map((reel) => Math.round(reel.seconds)).sort((a, b) => a - b);
    const target = Math.round(median(lengths) / 5) * 5;
    length = `Keep Reels near ${target} s: its 3 best-watched ran ${lengths[0]} to ${lengths.at(-1)} s and held about ${Math.round(kept(top) * 100)}% of their length${rest.length >= 2 ? ` (the rest: ${Math.round(kept(rest) * 100)}%)` : ""}.`;
  }

  // 3. The opening: question-led against the rest, on the lead metric.
  const questions = posts.filter(isQuestion);
  const statements = posts.filter((post) => !isQuestion(post));
  const hook = compareGroups(questions, statements, lead === "views" ? "reach" : lead);
  if (hook) {
    const metric = lead === "views" ? "reach" : lead;
    opening =
      hook.a > hook.b
        ? `Open with a question: question-led Reels had ${metricWords(metric, hook.a)} against ${metricWords(metric, hook.b)} for the rest.`
        : `Open with a statement, not a question: those had ${metricWords(metric, hook.b)} against ${metricWords(metric, hook.a)} for question-led Reels.`;
  }

  // 4. The comment CTA, on saves or engagement: two Reels a side at least.
  const asking = posts.filter(asksComment);
  const plain = posts.filter((post) => !asksComment(post));
  for (const metric of ["saves", "engagement"] as LaneMetric[]) {
    const result = compareGroups(asking, plain, metric);
    if (!result) continue;
    cta =
      result.a > result.b
        ? `Keep the comment CTA: Reels asking for a comment had ${metricWords(metric, result.a)} against ${metricWords(metric, result.b)} without.`
        : `Drop the comment CTA here: Reels without one had ${metricWords(metric, result.b)} against ${metricWords(metric, result.a)}.`;
    break;
  }

  // 5. What is weak in the latest period.
  const latest = row.cells.at(-1);
  if (latest) {
    const watch = latest.values.watch;
    const bestWatch = Math.max(...lanes.map((lane) => lane.cells.at(-1)?.values.watch ?? 0));
    if (watch !== null && watch < 6 && !metrics.includes("watch"))
      weak.push(
        `Lift watch time: the typical Reel was watched ${watch.toFixed(1)} s last ${unit} (best lane: ${bestWatch.toFixed(1)} s). Show the result in the first 3 seconds.`,
      );
    if (
      latest.values.saves === 0 &&
      (metrics.includes("saves") || (row.metricScores.saves ?? 10) < 3)
    )
      weak.push(
        `Give people something to save: the typical Reel got no saves last ${unit}. End with steps, prompts or a checklist.`,
      );
  }

  if (posts.length < 3)
    weak.unshift(
      `Treat it as a test: only ${posts.length} ${posts.length === 1 ? "Reel" : "Reels"} in these ${unit}s, so one post moves every figure.`,
    );

  // The Reel to build on first, then what is weak, then what the lane's Reels
  // say works; three at most.
  for (const line of [build, ...weak, length, opening, cta])
    if (line && actions.length < 3) actions.push(line);
  return actions;
}
