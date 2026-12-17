// Do more of / Do less of and Key insights, on reach and engagement (17 Dec
// 2026): LinkedIn first, then Instagram the same way.
//
// The team's two asks: which topics engage well but reach few people (and
// which reach people without engaging them), and whether "more comments,
// fewer impressions" is happening across every post or only some topics or
// formats. On LinkedIn the reach is LinkedIn's own impressions per post
// (linkedin_post_analytics) and the engagement likes, comments and reposts;
// on Instagram the reach is Instagram's accounts reached per post and the
// engagement likes, comments, saves and shares.
//
// Pure: the page passes in the posts and each post's reach. No AI.
import { postTitle, type Finding } from "@/lib/account-summary";
import type { PostRecord } from "@/lib/analytics-types";
import { MIN_SAMPLE } from "@/lib/insights";

/** Impressions keep arriving for a day or two: younger posts are left out. */
export const SETTLE_MS = 2 * 86_400_000;
/** The shortest window the findings are drawn from. */
export const FINDINGS_MIN_DAYS = 7;

interface Row {
  post: PostRecord;
  impressions: number;
  interactions: number;
}

const median = (values: number[]) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

/** Interactions over impressions, pooled: one big post cannot swing it alone. */
const rateOf = (rows: Row[]) => {
  const seen = rows.reduce((sum, row) => sum + row.impressions, 0);
  return seen > 0 ? rows.reduce((sum, row) => sum + row.interactions, 0) / seen : 0;
};

const pct = (rate: number) => `${(rate * 100).toFixed(1)}%`;
const times = (ratio: number) => `${ratio.toFixed(ratio >= 3 ? 1 : 2)}×`;
const whole = (value: number) => Math.round(value).toLocaleString("en-US");

/** What reach is counted in: LinkedIn's impressions, or Instagram's accounts reached. */
export type ReachUnit = "impressions" | "reach";

const WORDS: Record<ReachUnit, { usual: string; perPost: string; seen: string }> = {
  impressions: { usual: "usual impressions", perPost: "impressions per post", seen: "impressions" },
  reach: { usual: "usual reach", perPost: "reach per post", seen: "people reached" },
};

/** Likes, comments and reposts; on Instagram saves too, and Instagram's own shares. */
export function interactionsOf(post: PostRecord): number {
  return (
    post.likes + post.comments + (post.insight?.saved ?? 0) + (post.insight?.shares ?? post.shares)
  );
}

/** Settled posts with a measured reach, pinned posts left out. */
function settled(posts: PostRecord[], reach: Map<string, number>, now: number): Row[] {
  return posts.flatMap((post) => {
    const seen = reach.get(post.postId);
    if (post.pinned || !seen || now - Date.parse(post.publishedAt) < SETTLE_MS) return [];
    return [{ post, impressions: seen, interactions: interactionsOf(post) }];
  });
}

const laneOf = (post: PostRecord) => {
  const lane = post.contentLane?.trim();
  return lane && lane.toLowerCase() !== "other" ? lane : null;
};

function groupBy(rows: Row[], key: (row: Row) => string | null): Map<string, Row[]> {
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const name = key(row);
    if (!name) continue;
    groups.set(name, [...(groups.get(name) ?? []), row]);
  }
  return groups;
}

/**
 * A topic or format against the account's typical post: more reach, strong
 * engagement on little reach, reach without engagement, or behind on both.
 */
function classify(
  label: string,
  rows: Row[],
  typical: { impressions: number; rate: number },
  kind: Finding["kind"],
  usual: string,
): { side: "more" | "less"; finding: Finding } | null {
  if (rows.length < MIN_SAMPLE || typical.impressions <= 0 || typical.rate <= 0) return null;
  const reach = median(rows.map((row) => row.impressions)) / typical.impressions;
  const rate = rateOf(rows);
  const engage = rate / typical.rate;
  const posts = rows.length;
  if (engage >= 1.2 && reach <= 0.85)
    return {
      side: "more",
      finding: {
        kind,
        label: `${label}: engages well, reaches few`,
        posts,
        value: `${pct(rate)} engagement`,
        // Ranked by how much engagement there is to put in front of more people.
        ratio: engage,
      },
    };
  if (reach >= 0.9 && engage <= 0.7)
    return {
      side: "less",
      finding: {
        kind,
        label: `${label}: seen, but few engage`,
        posts,
        value: `${pct(rate)} engagement`,
        ratio: engage,
      },
    };
  if (reach <= 0.85 && engage <= 0.85)
    return {
      side: "less",
      finding: { kind, label, posts, value: `${times(reach)} ${usual}`, ratio: reach },
    };
  // One figure clearly ahead or behind, the other about usual (17 Dec 2026):
  // a topic reaching 1.3× with engagement a little under usual is still a
  // topic to do more of.
  if (reach >= 1.15)
    return {
      side: "more",
      finding: { kind, label, posts, value: `${times(reach)} ${usual}`, ratio: reach },
    };
  if (engage >= 1.2)
    return {
      side: "more",
      finding: {
        kind,
        label: `${label}: strong engagement`,
        posts,
        value: `${pct(rate)} engagement`,
        ratio: engage,
      },
    };
  if (reach <= 0.75)
    return {
      side: "less",
      finding: { kind, label, posts, value: `${times(reach)} ${usual}`, ratio: reach },
    };
  return null;
}

/** One post against the usual post: well ahead or well behind on reach or engagement. */
function postFinding(
  row: Row,
  typical: { impressions: number; rate: number },
  usual: string,
): { side: "more" | "less"; finding: Finding } | null {
  if (typical.impressions <= 0 || typical.rate <= 0) return null;
  const reach = row.impressions / typical.impressions;
  const rate = row.impressions > 0 ? row.interactions / row.impressions : 0;
  const engage = rate / typical.rate;
  const lane = laneOf(row.post);
  const title = `"${postTitle(row.post.caption, 48)}"${lane ? ` (${lane})` : ""}`;
  const base = { kind: "post" as const, label: title, posts: 1 };
  if (reach >= 1.3)
    return {
      side: "more",
      finding: { ...base, value: `${times(reach)} ${usual}`, ratio: reach },
    };
  if (engage >= 1.3)
    return {
      side: "more",
      finding: {
        ...base,
        label: reach <= 0.7 ? `${title}: engages well, reaches few` : title,
        value: `${pct(rate)} engagement`,
        ratio: engage,
      },
    };
  if (reach <= 0.7)
    return {
      side: "less",
      finding: { ...base, value: `${times(reach)} ${usual}`, ratio: reach },
    };
  if (engage <= 0.7)
    return {
      side: "less",
      finding: { ...base, value: `${pct(rate)} engagement`, ratio: engage },
    };
  return null;
}

/**
 * Formats against each other (17 Dec 2026), never against the usual post: when
 * one format is most of the posts, "text posts: 0.65× usual" read as "post
 * less", when it meant "posts sharing an article reach more". Said plainly,
 * as what to do more of: the format that reaches more, and the one that
 * engages more.
 */
function formatFindings(rows: Row[], seen: string): Finding[] {
  const groups = [...groupBy(rows, (row) => row.post.format)]
    .filter(([, group]) => group.length >= MIN_SAMPLE)
    .map(([format, group]) => ({
      name: FORMAT_LABEL[format] ?? format,
      posts: group.length,
      reach: median(group.map((row) => row.impressions)),
      rate: rateOf(group),
    }));
  if (groups.length < 2) return [];
  const out: Finding[] = [];
  const byReach = [...groups].sort((a, b) => b.reach - a.reach);
  const [wide, next] = [byReach[0]!, byReach[1]!];
  if (next.reach > 0 && wide.reach / next.reach >= 1.15)
    out.push({
      kind: "format",
      label: `${wide.name} reach more people than ${next.name.toLowerCase()}`,
      posts: wide.posts,
      value: `${whole(wide.reach)} vs ${whole(next.reach)} ${seen}`,
      ratio: wide.reach / next.reach,
    });
  const byRate = [...groups].sort((a, b) => b.rate - a.rate);
  const [deep, after] = [byRate[0]!, byRate[1]!];
  if (after.rate > 0 && deep.rate / after.rate >= 1.2)
    out.push({
      kind: "format",
      label: `${deep.name} get more engagement than ${after.name.toLowerCase()}`,
      posts: deep.posts,
      value: `${pct(deep.rate)} vs ${pct(after.rate)}`,
      ratio: deep.rate / after.rate,
    });
  return out;
}

/**
 * LinkedIn's scraper tells only two kinds apart: a post sharing one of his
 * articles, and every other post (text, often with an image).
 */
const FORMAT_LABEL: Record<string, string> = {
  text: "Regular posts",
  reel: "Reels",
  article: "Posts sharing an article",
  image: "Image posts",
  video: "Videos",
  carousel: "Carousels",
  document: "Documents",
};

export interface ReachFindings {
  more: Finding[];
  less: Finding[];
  /** Plain sentences: comments against impressions, and where reach moved. */
  insights: string[];
  /** Settled posts with impressions the findings are drawn from. */
  measured: number;
}

/**
 * Do more of / Do less of, by reach and engagement, and the key insights
 * against the period before. Null with too few measured posts.
 */
export function reachFindings(input: {
  posts: PostRecord[];
  previous: PostRecord[];
  /** Each post's reach, by post ID: impressions on LinkedIn, reach on Instagram. */
  reach: Map<string, number>;
  unit?: ReachUnit;
  /**
   * The account's usual post, for a short period (17 Dec 2026): the last 30
   * days' posts. A week has too few posts per topic, so each of its posts is
   * held against this instead.
   */
  baseline?: PostRecord[];
  now?: number;
}): ReachFindings | null {
  const now = input.now ?? Date.now();
  const words = WORDS[input.unit ?? "impressions"];
  const rows = settled(input.posts, input.reach, now);
  // A week can hold only one or two posts old enough to judge: they are still
  // held against the usual post below.
  if (!rows.length) return null;
  const typical = { impressions: median(rows.map((row) => row.impressions)), rate: rateOf(rows) };

  const more: Finding[] = [];
  const less: Finding[] = [];
  const add = (outcome: ReturnType<typeof classify>) => {
    if (outcome) (outcome.side === "more" ? more : less).push(outcome.finding);
  };
  for (const [lane, group] of groupBy(rows, (row) => laneOf(row.post)))
    add(classify(lane, group, typical, "topic", words.usual));
  for (const finding of formatFindings(rows, words.seen)) more.push(finding);

  // Too few posts for any topic or format to stand out (a week): the period's
  // own posts against the account's usual post instead.
  if (!more.length && !less.length) {
    const base = settled(input.baseline ?? [], input.reach, now);
    const usual = base.length >= 2 * MIN_SAMPLE ? base : rows;
    const typicalPost = {
      impressions: median(usual.map((row) => row.impressions)),
      rate: rateOf(usual),
    };
    for (const row of rows) add(postFinding(row, typicalPost, words.usual));
  }

  return {
    more: more.sort((a, b) => b.ratio - a.ratio).slice(0, 3),
    less: less.sort((a, b) => a.ratio - b.ratio).slice(0, 3),
    insights: insightsFor(rows, settled(input.previous, input.reach, now), words),
    measured: rows.length,
  };
}

/** Comments against impressions, and whether reach moved everywhere or in a few topics. */
function insightsFor(now: Row[], before: Row[], words: (typeof WORDS)[ReachUnit]): string[] {
  const lines: string[] = [];
  const top = [...now].sort((a, b) => b.post.comments - a.post.comments)[0];
  if (before.length < MIN_SAMPLE || now.length < 2) {
    if (top && top.post.comments > 0)
      lines.push(
        `Most comments: "${postTitle(top.post.caption, 60)}", ${whole(top.post.comments)} comments on ${whole(top.impressions)} ${words.seen}.`,
      );
    return lines;
  }

  const comments = [now, before].map((rows) => median(rows.map((row) => row.post.comments)));
  const seen = [now, before].map((rows) => median(rows.map((row) => row.impressions)));
  const commentChange = comments[1]! > 0 ? comments[0]! / comments[1]! - 1 : null;
  const reachChange = seen[1]! > 0 ? seen[0]! / seen[1]! - 1 : 0;
  const reachWords = `${words.perPost} ${reachChange >= 0 ? "rose" : "fell"} ${Math.abs(Math.round(reachChange * 100))}% (${whole(seen[1]!)} → ${whole(seen[0]!)})`;
  const commentWords = `typical comments per post went from ${whole(comments[1]!)} to ${whole(comments[0]!)} (${now.length} posts against ${before.length})`;
  if (commentChange !== null && commentChange >= 0.2 && reachChange <= -0.1)
    lines.push(`More comments, fewer people reached: ${commentWords}, while ${reachWords}.`);
  else if (commentChange !== null && commentChange >= 0.2 && Math.abs(reachChange) < 0.1)
    lines.push(
      `More comments, steady reach: ${commentWords}, and ${reachWords}. Reach is not falling.`,
    );
  else lines.push(`Against the period before, ${commentWords}, and ${reachWords}.`);

  // Where reach moved: across every topic, or only in a few.
  if (Math.abs(reachChange) >= 0.1) {
    const was = groupBy(before, (row) => laneOf(row.post));
    const moved: string[] = [];
    let compared = 0;
    for (const [lane, group] of groupBy(now, (row) => laneOf(row.post))) {
      const prior = was.get(lane);
      if (!prior || group.length < 2 || prior.length < 2) continue;
      compared += 1;
      const change =
        median(group.map((row) => row.impressions)) / median(prior.map((row) => row.impressions)) -
        1;
      if (reachChange < 0 ? change <= -0.1 : change >= 0.1) moved.push(lane);
    }
    if (compared >= 2) {
      const verb = reachChange < 0 ? "fell" : "rose";
      lines.push(
        moved.length === compared
          ? `Reach ${verb} across the board: in all ${compared} topics.`
          : moved.length * 2 > compared
            ? `Reach ${verb} in most topics (${moved.length} of ${compared}): ${moved.join(", ")}.`
            : moved.length
              ? `Reach ${verb} only in ${moved.join(" and ")} (${moved.length} of ${compared} topics), not across every post.`
              : `Reach ${verb} overall, but no single topic moved much: it is spread across posts.`,
      );
    }
  }
  if (top && top.post.comments >= 2 * Math.max(1, comments[0]!))
    lines.push(
      `Most comments: "${postTitle(top.post.caption, 60)}", ${whole(top.post.comments)} comments on ${whole(top.impressions)} ${words.seen} (typical post ${whole(seen[0]!)}).`,
    );
  return lines;
}
