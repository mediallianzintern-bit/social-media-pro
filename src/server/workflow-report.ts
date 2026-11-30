// The team's working period, for the Technical performance report (27 Nov
// 2026). Per platform: topics ticked and crossed, saved, scripts written (and
// how many from a ticked or saved topic), approved and rejected, filmed,
// analysed and reviewed after 14 days, the lessons those reviews drew, the
// rules the script writer now follows because of them, and the AI spend.
//
// Read-only and free: stored rows only, nothing asked of a model. Runs as the
// request's client through the tenant proxy, like every other read.
import { supabaseAdmin } from "@/server/tenant/db";
import type { PlatformId } from "@/lib/analytics-types";
import { HOOK_TYPE_LABEL } from "@/lib/reel-parts";
import type { WorkflowCounts, WorkflowReview, WorkflowSummary } from "@/lib/workflow-types";

import { learnedRules } from "./reel-learning/lessons";
import { hasDurableStore } from "./store";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = () => supabaseAdmin as any;

type Row = Record<string, unknown>;

interface Span {
  since: string | null;
  until: string | null;
}

const within = (iso: unknown, span: Span) =>
  typeof iso === "string" &&
  Boolean(iso) &&
  (!span.since || iso >= span.since) &&
  (!span.until || iso < span.until);

/** Every row of a table for this platform, a page at a time. */
async function rows(table: string, columns: string, platform: PlatformId | null): Promise<Row[]> {
  const out: Row[] = [];
  for (let from = 0; ; from += 1000) {
    let query = db().from(table).select(columns);
    if (platform) query = query.eq("platform", platform);
    const { data, error } = await query.range(from, from + 999);
    if (error) {
      console.warn(`[workflow] ${table} not read: ${error.message}`);
      return out;
    }
    out.push(...((data ?? []) as Row[]));
    if (!data || data.length < 1000) return out;
  }
}

const num = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

const lessonsOf = (review: unknown): WorkflowReview["lessons"] => {
  const list = (review as { lessons?: unknown } | null)?.lessons;
  if (!Array.isArray(list)) return [];
  return list
    .map((entry) => entry as { kind?: unknown; lesson?: unknown; evidence?: unknown })
    .filter((entry) => typeof entry.lesson === "string" && entry.lesson.trim())
    .map((entry) => ({
      kind: String(entry.kind ?? ""),
      lesson: String(entry.lesson),
      ...(typeof entry.evidence === "string" ? { evidence: entry.evidence } : {}),
    }));
};

const ratioOf = (review: unknown): number | null => {
  const value = (review as { primaryRatio?: unknown } | null)?.primaryRatio;
  return typeof value === "number" && Number.isFinite(value) ? Math.round(value * 100) / 100 : null;
};

const firstLine = (text: string, max = 90) => {
  const line =
    text
      .split("\n")
      .map((part) => part.trim())
      .find(Boolean) ?? "";
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line || "(untitled)";
};

/** Everything a period's counts and reviews are built from, read once. */
async function readAll(platform: PlatformId) {
  const [votes, saved, ideas, approvals, reels, linkedin] = await Promise.all([
    rows("topic_feedback", "item_kind,item_id,verdict,created_at", platform),
    rows("saved_topics", "item_kind,item_id,created_at", platform),
    rows(
      "suggested_ideas",
      "id,created_at,source_item_id,payload->>format,payload->>title,payload->>costUsd",
      platform,
    ),
    rows("script_feedback", "verdict,created_at", platform),
    rows(
      "reel_learning",
      "idea_id,filmed_at,analysed_at,reviewed_at,worked,usage,cost_usd,review,reel_url,shortcode",
      platform,
    ),
    platform === "linkedin"
      ? rows(
          "linkedin_post_learning",
          "post_id,post_url,published_at,analysed_at,reviewed_at,worked,cost_usd,review",
          null,
        )
      : Promise.resolve([] as Row[]),
  ]);
  return { votes, saved, ideas, approvals, reels, linkedin };
}

type Data = Awaited<ReturnType<typeof readAll>>;

/** Topics are news stories and trends; votes on a finished idea are not topics. */
const isTopic = (row: Row) => row["item_kind"] === "source" || row["item_kind"] === "trend";

/** A post's id, and its Instagram shortcode, to its publish time. */
export function postDates(posts: Array<{ postId: string; url?: string; publishedAt: string }>) {
  const dates = new Map<string, string>();
  for (const post of posts) {
    dates.set(post.postId, post.publishedAt);
    const code = post.url?.match(/\/(?:p|reel|reels|tv)\/([^/?#]+)/)?.[1];
    if (code) dates.set(code, post.publishedAt);
  }
  return dates;
}

/** When each filmed script's post went live, where it has been found. */
function liveDates(data: Data, dates: Map<string, string>): string[] {
  return data.reels
    .map((row) => (row["shortcode"] ? dates.get(String(row["shortcode"])) : undefined))
    .filter((iso): iso is string => Boolean(iso));
}

function countsFor(data: Data, span: Span, dates: Map<string, string>): WorkflowCounts {
  const votes = data.votes.filter((row) => isTopic(row) && within(row["created_at"], span));
  // A script "from a topic" is one written on a story the team ticked or
  // saved, whenever they did.
  const chosen = new Set(
    [
      ...data.votes.filter((row) => row["verdict"] === "like" && row["item_kind"] === "source"),
      ...data.saved.filter((row) => row["item_kind"] === "source"),
    ].map((row) => String(row["item_id"])),
  );
  const scripts = data.ideas.filter((row) => within(row["created_at"], span));
  const filmed = data.reels.filter((row) => within(row["filmed_at"], span));
  const reelsReviewed = data.reels.filter((row) => within(row["reviewed_at"], span));
  const postsReviewed = data.linkedin.filter((row) => within(row["reviewed_at"], span));
  const reviewed = [...reelsReviewed, ...postsReviewed];
  const learningRows = [...data.reels, ...data.linkedin].filter(
    (row) => within(row["reviewed_at"], span) || within(row["analysed_at"], span),
  );
  const scriptCost = scripts.reduce((sum, row) => sum + num(row["costUsd"]), 0);
  const learningCost = learningRows.reduce((sum, row) => sum + num(row["cost_usd"]), 0);
  return {
    ticked: votes.filter((row) => row["verdict"] === "like").length,
    crossed: votes.filter((row) => row["verdict"] === "dislike").length,
    saved: data.saved.filter((row) => isTopic(row) && within(row["created_at"], span)).length,
    scripts: scripts.length,
    scriptsFromTopics: scripts.filter(
      (row) => row["source_item_id"] && chosen.has(String(row["source_item_id"])),
    ).length,
    approved: data.approvals.filter(
      (row) => row["verdict"] === "approve" && within(row["created_at"], span),
    ).length,
    rejected: data.approvals.filter(
      (row) => row["verdict"] === "reject" && within(row["created_at"], span),
    ).length,
    filmed: filmed.length,
    published: liveDates(data, dates).filter((iso) => within(iso, span)).length,
    analysed: [...data.reels, ...data.linkedin].filter((row) => within(row["analysed_at"], span))
      .length,
    reviewed: reviewed.length,
    worked: reviewed.filter((row) => row["worked"] === true).length,
    costUsd: Math.round((scriptCost + learningCost) * 10_000) / 10_000,
  };
}

/** The period's work for one platform; null where there is nothing stored. */
export async function workflowSummary(
  platform: PlatformId,
  current: Span,
  previous: Span | null,
  posts: Array<{ postId: string; url?: string; publishedAt: string; caption: string }>,
): Promise<WorkflowSummary | null> {
  if (!hasDurableStore()) return null;
  const data = await readAll(platform);
  const dates = postDates(posts);
  const postTitles = new Map(posts.map((post) => [post.postId, post.caption]));
  const counts = countsFor(data, current, dates);
  const scripts = data.ideas.filter((row) => within(row["created_at"], current));
  const titles = new Map(data.ideas.map((row) => [String(row["id"]), String(row["title"] ?? "")]));

  const formats: Record<string, number> = {};
  for (const row of scripts) {
    const format = String(row["format"] ?? (platform === "instagram" ? "reel" : "post"));
    formats[format] = (formats[format] ?? 0) + 1;
  }

  const filmed = data.reels.filter((row) => within(row["filmed_at"], current));
  const usage = {
    asWritten: filmed.filter((row) => row["usage"] === "as_written").length,
    partly: filmed.filter((row) => row["usage"] === "partly").length,
    topicOnly: filmed.filter((row) => row["usage"] === "topic_only").length,
  };

  const reviews: WorkflowReview[] = [
    ...data.reels
      .filter((row) => within(row["reviewed_at"], current))
      .map((row) => ({
        title: titles.get(String(row["idea_id"])) || "(untitled script)",
        url: (row["reel_url"] as string | null) ?? null,
        reviewedAt: String(row["reviewed_at"]),
        worked: typeof row["worked"] === "boolean" ? (row["worked"] as boolean) : null,
        ratio: ratioOf(row["review"]),
        usage: (row["usage"] as string | null) ?? null,
        lessons: lessonsOf(row["review"]),
      })),
    ...data.linkedin
      .filter((row) => within(row["reviewed_at"], current))
      .map((row) => ({
        title: firstLine(postTitles.get(String(row["post_id"])) ?? ""),
        url: (row["post_url"] as string | null) ?? null,
        reviewedAt: String(row["reviewed_at"]),
        worked: typeof row["worked"] === "boolean" ? (row["worked"] as boolean) : null,
        ratio: ratioOf(row["review"]),
        usage: null,
        lessons: lessonsOf(row["review"]),
      })),
  ].sort((a, b) => b.reviewedAt.localeCompare(a.reviewedAt));

  const rules = await learnedRules(platform).catch(() => null);
  const scriptsUsd = scripts.reduce((sum, row) => sum + num(row["costUsd"]), 0);
  const learningUsd = [...data.reels, ...data.linkedin]
    .filter((row) => within(row["reviewed_at"], current) || within(row["analysed_at"], current))
    .reduce((sum, row) => sum + num(row["cost_usd"]), 0);
  const round = (value: number) => Math.round(value * 10_000) / 10_000;

  return {
    current: counts,
    previous: previous ? countsFor(data, previous, dates) : null,
    publishedAt: liveDates(data, dates).filter((iso) => within(iso, current)),
    scriptFormats: formats,
    usage,
    reviews,
    rules: {
      blockedHookTypes: (rules?.blockedHookTypes ?? []).map(
        (entry) => HOOK_TYPE_LABEL[entry.type] ?? String(entry.type),
      ),
      blockedHashtags: (rules?.blockedHashtags ?? []).map((entry) => entry.tag),
      hypotheticalsAllowed: Boolean(rules?.allowHypotheticalHooks),
    },
    cost: {
      scriptsUsd: round(scriptsUsd),
      scriptsCosted: scripts.filter((row) => num(row["costUsd"]) > 0).length,
      learningUsd: round(learningUsd),
      totalUsd: round(scriptsUsd + learningUsd),
    },
  };
}
