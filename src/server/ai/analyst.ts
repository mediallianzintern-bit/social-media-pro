// The AI analyst.
//
// Division of labour, deliberately strict:
//   • TypeScript computes every statistic and hands them over as facts.
//   • The model interprets those facts and writes copy.
//   • The model is told, explicitly, never to compute or invent a figure.
//
// This is what makes the output usable. A model asked to "analyse this account"
// will happily produce plausible engagement rates that are simply wrong, and a
// wrong number in a client dashboard is worse than no number.
import { titleOffStory } from "@/lib/story-match";
import { completeJson } from "./client";
import { addCosts, reviewDrafts } from "./review";
import { voiceFor } from "./voice";
import {
  isAiToolWorkflowLane,
  toolWorkflowIssues,
  toolWorkflowPrompt,
  regenerationPrompt,
} from "./tool-workflow";
import { costOf, type GenerationCost } from "@/lib/ai-cost";
import { laneShapesBlock, withLaneCta } from "@/lib/script-families";
import { isFixedIntro, withFixedIntro } from "@/lib/reel-intro";
import { LINKEDIN_ARTICLE_SHAPE } from "@/lib/linkedin-article-shape";
import { linkedInShapesBlock } from "@/lib/linkedin-shapes";
import { writeLinkedInArticles } from "./linkedin-article";
import { fitLinkedInPosts } from "./linkedin-length";
import { readToneReferences } from "./tone";
import {
  pickReferences,
  referencesUsed,
  toneReferencesBlock,
  type ToneReference,
} from "@/lib/tone-references";
import { reviewLinkedInDrafts, withFactNotes } from "./linkedin-review";
import { filmedScriptsFor } from "../reel-learning/filmed-scripts";
import { scriptFeedbackFor } from "../script-feedback";
import { linkedInLanePosts, linkedInPostReferences } from "./linkedin-references";
import { factSheetText } from "@/lib/research";
import { NO_RULES, type LearnedRules } from "@/lib/reel-learning-types";
import { coveredCampaignsBlock } from "@/lib/covered-campaigns";
import { saveSuggestedIdeas } from "../store";
import {
  COMPETITOR_SCHEMA,
  competitorAnalysisSchema,
  ideaSetSchema,
  ideasSchemaFor,
} from "./schemas";
import {
  cadence,
  engagementRate,
  engagementsOf,
  lanePerformance,
  measuredPosts,
  median,
  medianViews,
  organicPosts,
  reachEngagementRate,
  viewsOf,
  type InstagramInsights,
  type LanePerformance,
  type NicheLane,
  type PlatformId,
  type PostRecord,
  type SuggestionFeedback,
} from "@/lib/analytics-types";
import { computeInsights } from "@/lib/insights";
import { goalReadFor, laneExpectations, type LaneExpectation } from "@/lib/prediction";
import { trajectoryStatement, type GrowthGoal, type GrowthTrajectory } from "@/lib/growth";
import type { GoalScorecard } from "@/lib/goal-scorecard";
import { classifyHook } from "@/lib/script-features";
import { isOpeningPair, withChosenHook } from "@/lib/hook-variants";
import { writtenHookIssue } from "@/lib/written-hook-check";
import { blockedOpening, blockedOpeningReason, blockReason } from "@/lib/loop";
import type { SourceItem } from "@/lib/sources";
import type { BlockedPattern } from "@/lib/analytics-types";
import type {
  AnalystRead,
  CompetitorAnalysis,
  ContentIdea,
  FeedRead,
  ReflectionRead,
  ProductionNotes,
  Shot,
} from "@/lib/ai-types";
import { REEL_MAX_SECONDS, REEL_MIN_SECONDS, REEL_WORDS } from "@/lib/reel-length";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** One post as the model sees it, with its performance already contextualised. */
export interface BriefPost {
  format: string;
  publishedAt: string;
  /** Day of week — cadence advice is worthless without it. */
  weekday: string;
  views: number;
  likes: number;
  comments: number;
  caption: string;
  /**
   * This post's primary metric as a multiple of the account's own median.
   * 1 is typical, 3.2 is a breakout, 0.4 is a miss. Given because raw counts
   * are meaningless across accounts of different sizes — a 4,000-view post is a
   * flop at 200k followers and a triumph at 11k, and the model cannot know
   * which without being told.
   */
  vsMedian: number;
  /** Owner-only, from the Graph API. Absent on competitors, always. */
  reach?: number;
  saves?: number;
  shares?: number;
  avgWatchSeconds?: number;
  /** Saves ÷ reach, as a percentage. The strongest ranking signal Instagram has. */
  saveRatePct?: number;
  /** Shares ÷ reach, as a percentage. What drives distribution beyond followers. */
  shareRatePct?: number;
  /**
   * LinkedIn only, measured by LinkedIn's own API for the owner's posts: how
   * many times the post was seen, how many sent it on in a private message,
   * how many reposted it, and the interactions on it as a share of impressions.
   */
  impressions?: number;
  sends?: number;
  reposts?: number;
  sendRatePct?: number;
  engagementRateOnImpressionsPct?: number;
}

/**
 * LinkedIn's own figures for the owner, from its Member Post Analytics API
 * (server/linkedin-analytics.ts): his whole account over the last 30 days. The
 * per-post figures arrive on each post's `insight`.
 */
export interface LinkedInOwned {
  last30Days: {
    impressions: number;
    impressionsChangePct: number | null;
    membersReached: number | null;
    socialEngagements: number;
    socialEngagementsChangePct: number | null;
    reactions: number;
    comments: number;
    reposts: number;
    saves: number;
    sends: number;
  } | null;
}

/** Everything the model is allowed to know about one account. */
export interface AccountBrief {
  handle: string;
  displayName: string;
  headline: string;
  followers: number;
  postsAnalysed: number;
  medianViews: number;
  medianInteractions: number;
  engagementRatePct: number;
  postsPerWeek: number;
  byFormat: Array<{
    format: string;
    count: number;
    medianViews: number;
    medianInteractions: number;
  }>;
  topPosts: BriefPost[];
  /**
   * The weakest posts, given deliberately alongside the best.
   *
   * A list of winners alone tells the model what the account publishes, not what
   * makes a post work — every trait of a hit also appears in the flops, and
   * without the flops there is no way to tell which traits actually separate
   * them. Naming the contrast set explicitly is what turns "your top posts are
   * about AI" into "AI posts win only when the hook is a claim, not a topic".
   */
  weakestPosts: BriefPost[];
  /** How this account's output splits across its own content lanes. */
  lanes?: LanePerformance[];
  /**
   * Layer 4's cold-start output, computed in TypeScript before this brief was
   * built. The strategist is handed these and forbidden from deriving its own —
   * that separation is the whole reason the field is here rather than left for
   * the model to work out from `lanes`.
   */
  expectations?: LaneExpectation[];
  /** The account median the expectations are multiples of. */
  baselineMedian?: number;
  /**
   * Addendum A — the objective this account is managed toward, and where the
   * primary metric currently stands. The strategist ranks options by their
   * contribution to THIS, rather than to generic performance.
   */
  goal?: {
    growthGoal: GrowthGoal;
    primaryMetric: string;
    secondaryMetrics: string[];
    trajectory: GrowthTrajectory | null;
    /** A.5 — the primary metric in weeks we influenced, against the rest. */
    scorecard?: GoalScorecard | null;
  };
  /**
   * Every idea already proposed for this account, filmed or not.
   *
   * Separate from `pastSuggestions`, which carries only advice that was acted
   * on and measured. This is memory, not feedback: without it the strategist
   * starts from scratch each run and re-proposes subjects the creator has
   * already been handed.
   */
  priorSuggestions?: Array<{ hook: string; lane: string | null; trait: string }>;
  /**
   * Every subject this creator has ALREADY PUBLISHED, across BOTH platforms and
   * the whole stored history — not the 8 in topPosts.
   *
   * topPosts and weakestPosts are material to learn STRUCTURE from; this exists
   * to stop the model reusing the SUBJECT. Cross-platform because it is one
   * creator: "AI search" was proposed for Instagram after being published twice
   * on LinkedIn, because an Instagram brief could not see LinkedIn.
   */
  publishedSubjects?: Array<{
    opening: string;
    publishedAt: string;
    lane: string | null;
    /** Which platform it went out on — this brief's own, or the creator's other. */
    platform: string;
  }>;
  /**
   * The team's own content calendar — topics a person chose, whether or not
   * they have been posted yet.
   *
   * Distinct from publishedSubjects, which only knows what actually went out.
   * A topic scheduled for next week exists nowhere in the platform data, so
   * without this the strategist happily proposes something the team has
   * already written and queued.
   */
  calendarTopics?: Array<{
    opening: string;
    subject: string | null;
    status: string | null;
    lane: string | null;
  }>;
  /**
   * Subjects from the older half of the calendar — brands and tools that are
   * spent but whose scripts are too old to be worth quoting back in full.
   * A bare name answers the only question asked of them ("done already?") at a
   * twentieth of the tokens an opening line costs.
   */
  calendarSubjects?: string[];
  /**
   * T67 — what the team ticked and crossed. Compact on purpose: the whole
   * system runs on gpt-4o under a 30k tokens-per-minute ceiling, and this block
   * is paid on every generation. A handful of real examples each way plus the
   * learned words says more than a long list would.
   */
  /**
   * T56 — which stretch of history the figures above were computed over.
   * Present when a confirmed era exists, or when one exists but was too thin
   * to use. Absent means all history, as before eras.
   */
  era?: {
    label: string | null;
    startsAt: string | null;
    posts: number;
    totalPosts: number;
    note: string | null;
  };
  teamPreferences?: {
    liked: string[];
    disliked: string[];
    likedWords: string[];
    dislikedWords: string[];
    likedLanes: string[];
    dislikedLanes: string[];
  };
  /**
   * §5.1 — how this system's own past suggestions performed once published.
   * Owner only, and built from measured signals.
   */
  pastSuggestions?: SuggestionFeedback;
  /**
   * §5.2 — lane-vs-lane across every tracked account, in vsMedian terms.
   * PUBLIC signal only. Kept separate from `owned` and `pastSuggestions` so a
   * competitor's scraped figure can never end up inside a measured one.
   */
  nicheLanes?: NicheLane[];
  /**
   * Owner-only aggregate metrics. Present only for the account we hold a Meta
   * token for — which is why it is a separate block rather than more fields on
   * the brief: its absence on a competitor is a fact about access, not about
   * that account, and the prompt has to be able to say so.
   */
  owned?: {
    /** Which platform measured these figures. */
    source: "Instagram" | "LinkedIn";
    postsMeasured: number;
    medianReach: number;
    medianSaves: number;
    /** Instagram: shares. LinkedIn reports private sends instead (medianSends). */
    medianShares?: number;
    medianImpressions?: number;
    medianSends?: number;
    /** LinkedIn: interactions ÷ impressions, as a percentage. */
    engagementRateOnImpressionsPct?: number;
    /** LinkedIn: his whole account over the last 30 days, as LinkedIn reports it. */
    last30Days?: NonNullable<LinkedInOwned["last30Days"]>;
    reachEngagementRatePct: number;
    medianWatchSeconds?: number;
    audienceTopAges?: string[];
    audienceTopCountries?: string[];
    audienceGenderSplit?: string[];
  };
}

/** The owner-only block, or undefined when no Graph data reached these posts. */
function ownedMetrics(
  allPosts: PostRecord[],
  insights?: InstagramInsights | undefined,
  linkedin?: LinkedInOwned,
): AccountBrief["owned"] {
  const measured = measuredPosts(organicPosts(allPosts));
  if (!measured.length) return undefined;

  if (linkedin) {
    const impressions = measured.reduce((sum, post) => sum + (post.insight?.views ?? 0), 0);
    const interactions = measured.reduce(
      (sum, post) =>
        sum + engagementsOf(post) + (post.insight?.saved ?? 0) + (post.insight?.shares ?? 0),
      0,
    );
    return {
      source: "LinkedIn",
      postsMeasured: measured.length,
      medianImpressions: Math.round(median(measured.map((post) => post.insight?.views ?? 0))),
      medianReach: Math.round(median(measured.map((post) => post.insight?.reach ?? 0))),
      medianSaves: Math.round(median(measured.map((post) => post.insight?.saved ?? 0))),
      medianSends: Math.round(median(measured.map((post) => post.insight?.shares ?? 0))),
      engagementRateOnImpressionsPct: impressions
        ? Number(((interactions / impressions) * 100).toFixed(2))
        : 0,
      reachEngagementRatePct: Number(((reachEngagementRate(allPosts) ?? 0) * 100).toFixed(2)),
      ...(linkedin.last30Days ? { last30Days: linkedin.last30Days } : {}),
    };
  }

  const watch = measured
    .map((post) => post.insight?.avgWatchMs)
    .filter((value): value is number => value !== undefined && value > 0);
  const rate = reachEngagementRate(allPosts);

  const owned: NonNullable<AccountBrief["owned"]> = {
    source: "Instagram",
    postsMeasured: measured.length,
    medianReach: Math.round(median(measured.map((post) => post.insight?.reach ?? 0))),
    medianSaves: Math.round(median(measured.map((post) => post.insight?.saved ?? 0))),
    medianShares: Math.round(median(measured.map((post) => post.insight?.shares ?? 0))),
    reachEngagementRatePct: Number(((rate ?? 0) * 100).toFixed(2)),
  };
  if (watch.length) owned.medianWatchSeconds = Number((median(watch) / 1000).toFixed(1));

  const label = (slices: { label: string; value: number }[], count: number) =>
    slices.slice(0, count).map((slice) => `${slice.label} (${slice.value})`);
  if (insights) {
    owned.audienceTopAges = label(insights.audience.ageGender, 5);
    owned.audienceTopCountries = label(insights.audience.country, 5);
    owned.audienceGenderSplit = label(insights.audience.gender, 3);
  }
  return owned;
}

export function buildBrief(
  handle: string,
  displayName: string,
  headline: string,
  followers: number,
  allPosts: PostRecord[],
  captionChars = 400,
  graphInsights?: InstagramInsights | undefined,
  learning?:
    | {
        pastSuggestions?: SuggestionFeedback | null;
        nicheLanes?: NicheLane[];
        priorSuggestions?: Array<{ hook: string; lane: string | null; trait: string }>;
        publishedSubjects?: Array<{
          opening: string;
          publishedAt: string;
          lane: string | null;
          /** Which platform it went out on — this brief's own, or the creator's other. */
          platform: string;
        }>;
        goal?: AccountBrief["goal"];
        calendarTopics?: AccountBrief["calendarTopics"];
        calendarSubjects?: AccountBrief["calendarSubjects"];
        teamPreferences?: AccountBrief["teamPreferences"];
        era?: AccountBrief["era"];
        /** LinkedIn's own figures for the owner, when LinkedIn is connected. */
        linkedin?: LinkedInOwned;
      }
    | undefined,
): AccountBrief {
  const posts = organicPosts(allPosts);
  const insights = computeInsights(allPosts);
  const useViews = insights.useViews;
  const linkedin = learning?.linkedin;
  // LinkedIn: impressions, measured by LinkedIn, are each post's headline figure.
  const primary = (post: PostRecord) =>
    linkedin ? viewsOf(post) : useViews ? post.views : engagementsOf(post);

  const byFormat = new Map<string, PostRecord[]>();
  for (const post of posts) {
    byFormat.set(post.format, [...(byFormat.get(post.format) ?? []), post]);
  }

  const owned = ownedMetrics(allPosts, graphInsights, linkedin);
  const lanes = lanePerformance(allPosts);
  const expectations = laneExpectations(allPosts, lanes);

  // The account's own median is the yardstick every post is scored against, so
  // "3.2× typical" travels across accounts of wildly different sizes in a way a
  // raw view count never can.
  const medianPrimary = median(posts.map(primary)) || 1;

  const toBriefPost = (post: PostRecord): BriefPost => {
    const brief: BriefPost = {
      format: post.format,
      publishedAt: post.publishedAt.slice(0, 10),
      weekday: WEEKDAYS[new Date(post.publishedAt).getUTCDay()] ?? "?",
      views: linkedin ? viewsOf(post) : post.views,
      likes: post.likes,
      comments: post.comments,
      caption: post.caption.slice(0, captionChars),
      vsMedian: Number((primary(post) / medianPrimary).toFixed(2)),
    };
    if (post.insight && linkedin) {
      // LinkedIn: insight.views is impressions and insight.shares is private
      // sends; the public reposts stay on post.shares.
      const { reach, saved, shares: sends, views: impressions } = post.insight;
      brief.impressions = impressions;
      brief.reach = reach;
      brief.saves = saved;
      brief.sends = sends;
      brief.reposts = post.shares;
      if (impressions > 0) {
        brief.engagementRateOnImpressionsPct = Number(
          (((engagementsOf(post) + saved + sends) / impressions) * 100).toFixed(2),
        );
      }
      if (reach > 0) {
        brief.saveRatePct = Number(((saved / reach) * 100).toFixed(2));
        brief.sendRatePct = Number(((sends / reach) * 100).toFixed(2));
      }
    } else if (post.insight) {
      const { reach, saved, shares, avgWatchMs } = post.insight;
      brief.reach = reach;
      brief.saves = saved;
      brief.shares = shares;
      if (avgWatchMs) brief.avgWatchSeconds = Number((avgWatchMs / 1000).toFixed(1));
      // Rates rather than counts: 17 saves means nothing without knowing how
      // many people saw the post, and the model must never divide for itself.
      if (reach > 0) {
        brief.saveRatePct = Number(((saved / reach) * 100).toFixed(2));
        brief.shareRatePct = Number(((shares / reach) * 100).toFixed(2));
      }
    }
    return brief;
  };

  const ranked = [...posts].sort((a, b) => primary(b) - primary(a));
  // Only offer a contrast set when there are enough posts for "best" and
  // "worst" to be different populations rather than overlapping slices.
  const weakest = ranked.length >= 8 ? ranked.slice(-3).reverse() : [];

  return {
    handle,
    displayName,
    headline,
    followers,
    postsAnalysed: posts.length,
    medianViews: Math.round(medianViews(posts)),
    medianInteractions: Math.round(median(posts.map((post) => engagementsOf(post)))),
    // LinkedIn: on impressions, as LinkedIn counts it. Against followers it
    // read as 0.13% and the model quoted it as the account's engagement rate.
    engagementRatePct:
      linkedin && owned?.engagementRateOnImpressionsPct !== undefined
        ? owned.engagementRateOnImpressionsPct
        : Number((engagementRate(allPosts, followers) * 100).toFixed(2)),
    postsPerWeek: Number(cadence(allPosts).toFixed(1)),
    byFormat: [...byFormat.entries()].map(([format, group]) => ({
      format,
      count: group.length,
      medianViews: Math.round(medianViews(group)),
      medianInteractions: Math.round(median(group.map((post) => engagementsOf(post)))),
    })),
    topPosts: ranked.slice(0, 8).map(toBriefPost),
    weakestPosts: weakest.map(toBriefPost),
    ...(lanes.length ? { lanes } : {}),
    ...(expectations.length
      ? {
          expectations,
          // The same figure the lane multiples were taken against — views where
          // the platform reports them, interactions where it does not. Stored
          // so a calibrated range can be converted back to absolute terms.
          baselineMedian: Math.round(
            useViews ? medianViews(posts) : median(posts.map((post) => engagementsOf(post))),
          ),
        }
      : {}),
    ...(learning?.pastSuggestions ? { pastSuggestions: learning.pastSuggestions } : {}),
    ...(learning?.nicheLanes?.length ? { nicheLanes: learning.nicheLanes } : {}),
    ...(learning?.priorSuggestions?.length ? { priorSuggestions: learning.priorSuggestions } : {}),
    ...(learning?.publishedSubjects?.length
      ? { publishedSubjects: learning.publishedSubjects }
      : {}),
    ...(learning?.goal ? { goal: learning.goal } : {}),
    ...(learning?.calendarTopics?.length ? { calendarTopics: learning.calendarTopics } : {}),
    ...(learning?.calendarSubjects?.length ? { calendarSubjects: learning.calendarSubjects } : {}),
    ...(learning?.teamPreferences ? { teamPreferences: learning.teamPreferences } : {}),
    ...(learning?.era ? { era: learning.era } : {}),
    ...(owned ? { owned } : {}),
  };
}

/**
 * The rules change shape depending on whether we hold a Meta token for the owner.
 *
 * Rule 3 is the one that matters. Before the Graph API was wired up, reach and
 * saves existed for nobody and mentioning them was always a hallucination. Now
 * they exist for the owner and still exist for nobody else — so the ban has to
 * become asymmetric rather than disappear, or the model will start comparing the
 * owner's measured reach against a competitor number it invented.
 */
function groundRules(source: "Instagram" | "LinkedIn" | undefined): string {
  const third =
    source === "LinkedIn"
      ? `3. Impressions, members reached, saves and sends exist ONLY in the owner's
   "owned" block and the "impressions"/"reach"/"saves"/"sends"/"reposts" fields
   of the owner's topPosts and weakestPosts. They are measured by LinkedIn itself
   (its Member Post Analytics API), and "last30Days" is his whole account as
   LinkedIn reports it. Competitors have NONE of these and never will: they are
   scraped from public pages. Never state, estimate or imply such a figure for
   a competitor, and never compare the owner's impressions against a
   competitor's anything. Compare owner-to-owner, or public metrics side by side.
   For the owner, judge a post by its impressions and its engagement rate on
   impressions, not by likes alone and never by engagement against followers.
   On LinkedIn every "views" figure IS impressions: always write "impressions",
   never "views" ("a typical post gets 215 impressions"). The account's
   engagement rate is on impressions too: say so ("5.11% of impressions").
   Audience demographics, watch time and in-network vs out-of-network reach are
   NOT available: never mention them.`
      : source
        ? `3. Reach, saves, shares, watch time and audience demographics exist ONLY in
   the owner's "owned" block and the "reach"/"saves"/"shares"/"avgWatchSeconds"
   fields of the owner's topPosts. They are measured by Instagram itself.
   Competitors have NONE of these and never will — they are scraped from public
   pages. Never state, estimate or imply such a figure for a competitor, and
   never compare the owner's reach against a competitor's anything. Compare
   owner-to-owner over time, or compare public metrics side by side.
   Never mention impressions: the metric no longer exists.`
        : `3. Never refer to impressions, reach, saves, shares, audience demographics,
   watch time or retention. Those metrics are NOT in the data and are not
   available for these accounts. Referring to them makes the analysis unusable.`;

  return `
HARD RULES — these override anything else:
1. Every number you mention must appear verbatim in the DATA block. Never
   calculate, estimate, extrapolate or round into a new figure.
2. If the data does not support a claim, say so plainly. "Too few posts to tell"
   is a valid and useful answer.
${third}
4. Sample sizes are small. Treat anything under 6 posts as directional and say
   so rather than asserting it.
5. Write plainly. No marketing filler, no "in today's digital landscape", no
   exclamation marks.
6. "vsMedian" is each post's performance as a multiple of that same account's
   own median — 1.0 is typical for them, 3.0 is a breakout, 0.4 is a miss. Use
   it, not raw view counts, when judging whether something worked: raw counts
   are not comparable between accounts of different sizes.
   WRITE IT AS A MULTIPLE, ALWAYS: "3.9x the account's median" or "nearly 4x
   its typical post". NEVER write the bare number, and never write the field
   name — "3.89 vsMedian" reads to a human like a view count of 3.89K, which is
   a completely different and much larger claim. When you quote a multiple,
   quote the post's actual views or reach in the same sentence so there is
   nothing to misread.
7. "weakestPosts" are that account's worst performers. They are given so you can
   work out what SEPARATES a hit from a miss on this specific account. A trait
   that appears in both the top and the weakest posts explains nothing — say so
   rather than presenting it as a lesson.
8. NEVER write a field name. The data uses names like medianViews, postsAnalysed,
   shareOfOutputPct, shareOfPerformancePct, medianSaves, avgWatchSeconds,
   saveRatePct, ratePerWeek and ratePerMonth. Those are column headings for a
   developer, not words. Say what the number MEANS, with its unit, the way you
   would to a creator who has never seen the database:
     "medianViews 184"            -> "a typical post gets 184 views"
     "shareOfOutputPct 23"        -> "23% of the posts"
     "avgWatchSeconds 18.1"       -> "people watch about 18 seconds"
     "ratePerWeek -31"            -> "losing about 31 followers a week"
   whyNow is read by the person deciding whether to film the idea. A sentence
   they have to decode is a sentence that will not be acted on.
`.trim();
}

function dataBlock(owner: AccountBrief, rivals: AccountBrief[]): string {
  return [
    owner.owned?.source === "LinkedIn"
      ? "DATA — the only figures that exist. Competitor figures are scraped from public pages. The owner's `owned` block and the impressions/reach/saves/sends fields on the owner's posts come from LinkedIn's own analytics and have no competitor equivalent."
      : owner.owned
        ? "DATA — the only figures that exist. Competitor figures are scraped from public pages. The owner's `owned` block and the reach/saves/shares/avgWatchSeconds fields on the owner's topPosts come from Instagram's own analytics and have no competitor equivalent."
        : "DATA — the only figures that exist. All engagement is public data.",
    "",
    "OWNER ACCOUNT:",
    JSON.stringify(owner, null, 2),
    "",
    rivals.length
      ? `COMPETITOR ACCOUNTS (${rivals.length}):\n${JSON.stringify(rivals, null, 2)}`
      : "COMPETITOR ACCOUNTS: none tracked.",
  ].join("\n");
}

/**
 * Where an idea's SUBJECT is allowed to come from.
 *
 * With sources, the subject must be a story this system fetched — and the model
 * is told plainly that it has seen the headline and nothing else. That is the
 * honest boundary: the headline is a fact we hold; the article's contents are
 * not. Details only the article holds are written as bracketed instructions
 * for the team, who open the link before filming, instead of being invented
 * and spoken on camera.
 */
function sourceRules(hasSources: boolean): string {
  if (!hasSources) {
    return `- No live source was available for this generation, so set source.sourceId to "none".
  Every idea must still have a concrete, real, documented subject you are confident exists:
  subject names it, origin says where it happened — write "widely covered, original outlet
  uncertain" rather than guess a publication — and searchQuery finds it. NEVER invent a URL, a
  headline, a publication name, an author or a date. IF YOU CANNOT NAME A REAL, DOCUMENTED
  SUBJECT FOR AN IDEA, DO NOT PROPOSE THAT IDEA. These ideas are shown as unverified.`;
  }
  return `- EVERY IDEA IS BUILT ON A REAL STORY FROM THE SOURCES BLOCK. Each source is an article this
  system fetched from a live news search within the last fortnight: an id, the headline exactly
  as published, the publisher, the date, the lane the search was run for, and how many outlets
  carried the story. Build each idea on one of them and copy its id into source.sourceId. No two
  ideas may use the same source.
- Choose stories that fit a lane this account wins in and that its audience would act on. The
  search is broad and some results are noise; skip anything off-niche even though it is listed.
  Prefer stories with coverage above 1 — several outlets running it is measured evidence the
  story is live, not merely that our search matched it.
- A SOURCE WITH AN \`article\` FIELD: you have read that article. The script may state what the
  article text says — the brand's actual move, names, places, what the campaign showed — and
  nothing beyond it. Say it in his words: never copy the article's sentences, and quote it only
  for a short phrase the brand itself used (a slogan or campaign name). A figure, quote or
  result the text does not contain is still a bracketed note, never a guess.
- A SOURCE WITHOUT ONE: YOU HAVE READ THE HEADLINE, NOT THE ARTICLE. The headline is the only fact
  you hold about the story. The script may say what the headline says and nothing more about the
  story itself. Where the script needs a detail only the article holds — a figure, a date, a
  quote, exactly what the brand did — write it as a bracketed instruction, e.g. "[from the
  article: what the campaign cost]". The team opens the article before filming and fills these
  in. A bracket is honest; a detail invented and then spoken on camera is a public correction
  waiting to happen.
- source.subject names what the headline is about; source.origin is the publisher as given.
  Never write a URL anywhere — the link is attached from the stored source, not from you.
- title, angle, whyNow and source.subject are about the SAME story as the hook and the script:
  the chosen source's own subject. The example reels in the voice brief (Disney and the rest)
  show tone and structure only; never take a brand, campaign or subject from them. A script on
  an AI story titled after a brand campaign is discarded.`;
}

/** What the finished deliverable must contain — a shot list, or a publishable post. */
function deliverableRules(written: boolean): string {
  if (written) {
    return `THE POST IS THE DELIVERABLE. It is published as written, so write it finished — not an outline,
not notes for someone else to expand:
- It is a business conversation that starts from the news, never a news summary: follow the
  team's LinkedIn writing brief in the VOICE block.
- angle: the post's ONE idea, what the development means for businesses, not what happened.
- It is a POST to be skimmed on a phone, not a reel script and not an article.
- hook: the headline and subheadline, the post's first two lines, which is all LinkedIn shows on
  a phone before "see more". Each part pulls the reader to the next (Pritesh Sir, 5 Nov 2026):
  the headline to the subheadline, the subheadline to "see more", the body to the closing
  question. The hook is the STORY TWIST opening and altHooks[0] the LESSON opening, so both can be
  tested. Neither gives away the key example or the conclusion, and neither tells the reader
  what they already know about a famous brand. Name the subject within the first few lines.
  Never a news-report opening ("X has announced…", "In a recent development…") and never a
  warm-up.
- text_post: post.body is the complete post, about 150-220 words (300 at most), with the hook's
  two lines as its first two lines. One sentence per line, about nine words, a blank line between lines: never a
  paragraph. Plain, conversational words in place of marketing terms. post.sections is empty.
- article: post.body is the introduction; post.sections are 5-8 sections, each a plain heading
  and its text, one sentence per line, 700-1,000 words in all, built as the LINKEDIN ARTICLE
  SHAPE above says. An article teaches, it is not a stretched post: every section adds something
  the one before it did not.
- document: post.body is the short post that sits above the PDF; post.sections are 6-10 pages,
  each a heading and two to four lines. One idea per page — a page someone has to read twice
  is a page they swipe past.
- End the way the LINKEDIN POST SHAPE above says: a question worth answering, then one closing
  line. Never a stack of asks.
- hashtags: three to five, specific to the story. A wall of tags reads as spam on LinkedIn.
- Write as the creator, in the first person, in the rhythm of their own captions. LinkedIn
  readers can tell a ghostwriter.`;
  }
  return `THE SHOT LIST IS A HANDOVER DOCUMENT. An editor will cut from it without speaking to anyone, so
every shot must answer four questions and leave nothing implied:
- visual: what is physically on screen. "Screen recording of the prompt being typed, cursor
  visible" — not "show the tool".
- voiceover: the exact words spoken, written out. Empty string only for genuinely silent shots.
- onScreenText: the exact words burned on screen, in the case they should appear. Empty if none.
- transition: how the shot leaves. "Hard cut", "Whip pan", "Hold on face", "Cross dissolve".
- mark: a real time range like "0:00–0:04" whose ranges are contiguous and add up to
  production.durationSeconds. For a carousel use "Slide 1", "Slide 2".

Give 6-10 shots. Front-load: the first shot must work with the sound off, because most viewers
decide in the first second.

production must be fillable by the editor without a follow-up question:
- durationSeconds: an Instagram reel runs ${REEL_MIN_SECONDS} to ${REEL_MAX_SECONDS} seconds, which is what the team asked
  for, and never more than ${REEL_MAX_SECONDS}. A carousel is read, so it has no spoken length.
- coverText: 3-6 words for the cover frame.
- musicDirection: genre, energy and where it should drop, not a track name.
- subtitleStyle: how captions should look and behave.
- assetsNeeded: b-roll, screen recordings or graphics to source BEFORE the edit starts.
- editorNotes: pacing, cuts, anything that would otherwise be discovered halfway through.`;
}

/** The inputs a strategist call is built from. */
export interface IdeaReads {
  analyst?: AnalystRead | null;
  competitive?: CompetitorAnalysis | null;
  reflection?: ReflectionRead | null;
  trends?: FeedRead | null;
  questions?: FeedRead | null;
  /** What filmed reels taught (reel-learning/lessons.ts), ready to quote. */
  filmed?: string | null;
  /** The rules those lessons justify, enforced by the Reviewer and the final pass. */
  filmedRules?: LearnedRules | null;
  /** Past scripts given as tone references (lib/tone-references.ts). Instagram only. */
  toneReferences?: ToneReference[] | null;
  /** The team's approvals and rejections of earlier scripts (lib/script-feedback.ts). */
  scriptFeedback?: string | null;
  /** What the team actually filmed in this script's lane (lib/filmed-scripts.ts). */
  filmedScripts?: string | null;
  /** His own best LinkedIn posts of the last 30 days (ai/linkedin-references.ts). */
  postReferences?: string | null;
}

export interface IdeaRequest {
  system: string;
  user: string;
  schema: Record<string, unknown>;
  /** Patterns the loop has blocked — enforced again on the output. */
  blocked: BlockedPattern[];
  written: boolean;
}

/**
 * Everything the strategist is sent — prompt and schema — with no model call.
 *
 * Split from the call itself so the request can be read and checked before
 * anything is spent: the prompt a generation WILL send is inspectable for free.
 */
export function buildIdeaRequest(
  platform: PlatformId,
  owner: AccountBrief,
  rivals: AccountBrief[],
  reads: IdeaReads = {},
  count = 3,
  sources: SourceItem[] = [],
  /** Restrict every idea to this one lane — the per-lane buttons. */
  onlyLane?: string | undefined,
  regenerate = false,
  /** LinkedIn: the format the team chose, Write post or Write article. */
  writtenFormat?: "text_post" | "article",
): IdeaRequest {
  const {
    analyst = null,
    competitive = null,
    reflection = null,
    trends = null,
    questions = null,
    filmed = null,
  } = reads;
  const formats = owner.byFormat
    .map((entry) => `${entry.format} (${entry.count} posts, median ${entry.medianViews} views)`)
    .join(", ");

  // The owner's own best performers, stated separately so the model anchors on
  // them rather than treating all posts as equally instructive.
  const topPerformers = owner.topPosts.slice(0, 4);

  const written = platform === "linkedin";
  // Pritesh Sir's voice: his reel brief on Instagram, the voice sections of his
  // LinkedIn prompt on LinkedIn. See voice.ts.
  const voice = voiceFor(platform);
  // Each lane's own shape and ending, and the campaigns covered before this
  // dashboard existed. Instagram only, alongside the voice.
  // From the lane NAME: the performance rows carry no definition, and these
  // names are descriptive enough to place every one of them. scriptFamily
  // reads the name first anyway, so passing a definition would not change
  // these answers.
  // LinkedIn has its own shapes, read from his LinkedIn posts (linkedin-shapes.ts).
  const laneShapes = written
    ? linkedInShapesBlock((owner.lanes ?? []).map((lane) => ({ name: lane.lane, definition: "" })))
    : voice
      ? laneShapesBlock(
          (owner.lanes ?? [])
            .filter((lane) => !isAiToolWorkflowLane(lane.lane))
            .map((lane) => ({ name: lane.lane, definition: "" })),
        )
      : "";
  const covered = voice && !written ? coveredCampaignsBlock() : "";
  // His articles' own shape (17 Nov 2026), whenever the writer may write one:
  // Write article, or a LinkedIn run that chooses its own format.
  const articleShape = written && writtenFormat !== "text_post" ? LINKEDIN_ARTICLE_SHAPE : "";
  // His posted reels, for how he sounds (never their facts). Instagram reels only.
  const tone = !written ? toneReferencesBlock(reads.toneReferences ?? []) : "";
  // A script the team asked for on one chosen story is written in that story's
  // own lane even when the loop has blocked the lane: the block holds back
  // the system's own suggestions, not a story someone picked (29 Oct 2026,
  // when every Frontier AI story was forced into AI tool workflows and
  // discarded). The rest of the request still respects every block.
  const chosenLane =
    sources.length === 1 &&
    onlyLane &&
    (sources[0]?.lane ?? "").trim().toLowerCase() === onlyLane.trim().toLowerCase()
      ? onlyLane.trim().toLowerCase()
      : null;
  const blocked = (owner.pastSuggestions?.blocked ?? []).filter(
    (entry) => !(entry.kind === "lane" && entry.value === chosenLane),
  );
  const blockedLanes = new Set(
    blocked.filter((entry) => entry.kind === "lane").map((entry) => entry.value),
  );
  // The lanes an idea may target: the account's own, minus any the loop has
  // blocked. This list becomes an enum in the schema, so a blocked lane is not
  // discouraged — it is unavailable.
  let allowedLanes = (owner.lanes ?? [])
    .map((lane) => lane.lane)
    .filter((lane) => !blockedLanes.has(lane.trim().toLowerCase()));

  // "One more in this lane" — the lane becomes the only value the schema will
  // accept, so the idea is guaranteed to land there rather than merely asked
  // to. Ignored when the loop has blocked that lane: a block is a measured
  // result and a button should not quietly override it.
  if (onlyLane && allowedLanes.includes(onlyLane)) allowedLanes = [onlyLane];
  // The clicked topic can carry this lane even before taxonomy has caught up.
  if (
    platform === "instagram" &&
    isAiToolWorkflowLane(onlyLane) &&
    !blockedLanes.has(onlyLane!.trim().toLowerCase())
  )
    allowedLanes = [onlyLane!];
  const workflow = toolWorkflowPrompt(platform, allowedLanes);
  const workflowOnly =
    platform === "instagram" && allowedLanes.length === 1 && isAiToolWorkflowLane(allowedLanes[0]);
  const regeneration =
    regenerate && sources.length === 1
      ? regenerationPrompt(platform, onlyLane ?? sources[0]?.lane, sources[0]?.id)
      : "";
  // The team chose the format with the button they pressed (16 Nov 2026).
  const chosenFormat =
    written && writtenFormat === "article"
      ? 'FORMAT, CHOSEN BY THE TEAM: a LinkedIn ARTICLE. format is "article": post.body is the introduction, and post.sections are 5 to 8 sections, each a plain heading and its text in one-sentence lines, 700 to 1,000 words in all, built exactly as the LINKEDIN ARTICLE SHAPE block says. It teaches one development properly, never a stretched post, and every rule in the brief still applies.'
      : written && writtenFormat === "text_post"
        ? 'FORMAT, CHOSEN BY THE TEAM: a LinkedIn TEXT POST. format is "text_post": the whole argument in the post body, with no sections, never an article teaser.'
        : "";

  const system = `You are a content strategist writing production-ready ${
    written ? "LinkedIn posts" : `${platform} scripts`
  } for a
creator, based on their own measured performance.

${groundRules(owner.owned?.source)}
${voice ? `\n${voice}\n` : ""}${tone ? `\n${tone}\n` : ""}${reads.postReferences ? `\n${reads.postReferences}\n` : ""}${reads.scriptFeedback ? `\n${reads.scriptFeedback}\n` : ""}${reads.filmedScripts ? `\n${reads.filmedScripts}\n` : ""}${laneShapes ? `\n${laneShapes}\n` : ""}${articleShape ? `\n${articleShape}\n` : ""}${covered ? `\n${covered}\n` : ""}${workflow ? `\n${workflow}\n` : ""}
Additional requirements:
- EVERY IDEA MUST HAVE A CONCRETE SUBJECT. Name the specific brand, campaign, product, tool,
  person or event the reel covers, in the title and again in the angle. A reader who sees only
  the title should know what the reel is about. "Make the box the ad" and "The new AI scam"
  are not subjects — they are themes with the subject left out, and a creator handed one still
  has to decide what to actually make. "Patagonia's anti-shopping campaign" is a subject.
  The account's own top posts are all specific — Dove, Audi, Netflix, KitKat, Old Spice — which
  is the pattern to keep.
${sourceRules(sources.length > 0)}
${
  voice
    ? `- The VOICE block above is how every script must sound. Use the captions in the DATA block
  only for this account's rhythm and length — never as permission to break a VOICE rule.`
    : `- Match the account's existing voice. Study the captions in the DATA block: sentence length,
  paragraph rhythm, how they open and close. Write as that person, not as a marketer describing
  them.`
}
${
  written
    ? `- Choose the format — text_post, article or document — for the story. A text post is the
  default: most LinkedIn reach goes to plain posts. Use an article only for a story with enough
  substance for 700+ words that teach (the LINKEDIN ARTICLE SHAPE block), and a document only when the idea is naturally a
  sequence of steps or frames someone would swipe through and save.`
    : `- For AI tool workflows use a reel demo as specified above. For other lanes, choose the format (reel or carousel) based on which performs better in the data. Only mention
  the format choice in whyNow if the account actually publishes both and one measurably wins.
  Where every post is one format, saying so is filler — spend the words on something else.`
}
- Before writing anything, work out what separates the owner's topPosts from their weakestPosts.
  Each script must deliberately reproduce a winning trait and avoid the losing one. A script
  that could have been written without looking at the contrast is a failed script.
- The top performers almost always share MORE THAN ONE separator — how they open, how they
  structure the middle, what they ask of the viewer. Find several, and give each idea a
  DIFFERENT one. Returning the same winningTrait on every idea means you stopped analysing
  after the first thing you noticed, and it makes the set impossible to learn from: when every
  suggestion carries one label, no later comparison can tell which trait actually worked.
- "whyNow" is at most three sentences and must OPEN with that separator stated plainly, then
  cite the literal figures that establish it. Write it to a strategist who will act on it, not
  to an auditor checking your sources: no restating of field names, no "this traces to".
- You are given the client's GROWTH GOAL, their PRIMARY METRIC, and where that metric currently
  stands. Optimize every recommendation for the primary metric. An idea that would win on a
  non-goal metric — likes, say — but would not move the primary metric is the weaker choice; if
  you propose one anyway, say plainly in whyNow that it does not serve the goal.
- whyNow must connect the idea to the goal AND to the current trajectory, citing the real
  figures you were given. Not "this will grow the account" — rather the shape of
  "follower growth has slowed to +0.5/week; this targets the lane with the strongest save rate,
  which is what drives new follows on this account".
- The ordering rule above is unchanged — still start from the client's own proven winners. The
  goal RANKS and FILTERS those options; it does not replace them with generic growth advice.
- You are given an ALREADY PUBLISHED block: the opening line of EVERY post on record for this
  creator, ACROSS BOTH PLATFORMS, each tagged with the platform it went out on. Reproducing the
  account's proven STRUCTURE is the job; reusing its subjects is not.
- A subject already published ON THIS PLATFORM is spent. Do not build an idea on it. If a brand,
  tool, campaign or news story appears there, find a different subject the same structure fits.
- A subject published on the creator's OTHER platform is not automatically spent — the same
  analysis retold for a different audience can be a deliberate, good move. But it is never NEW.
  Propose one only if the other platform's treatment genuinely would not serve this audience,
  and whyNow must say plainly that it is a port from the other platform and why it is worth
  repeating. Silently re-proposing it as a fresh idea is the failure to avoid.
- Check this block before you commit to a subject, not after. The list is what the record holds,
  not everything the creator has ever made — older posts may be missing — so treat a near-miss
  as a repeat rather than a licence.
- You may be given a CURRENT ERA block. When it names an era, every median, lane figure and
  best/worst post in this brief was computed over THAT era only — the account changed strategy
  on that date, and earlier posts belong to a different approach. Judge ideas against the era,
  not the account's whole past, and do not recommend returning to what it did before the era
  on the strength of older numbers alone. The ALREADY PUBLISHED and calendar lists still cover
  all history: a subject from before the era is spent all the same.
- You may be given a TEAM PREFERENCES block: topics and scripts the team marked ✓ or ✗.
  Lean toward the subjects, angles and tone of the ✓ examples and the words the team
  favours, and steer clearly away from the subjects and tone of the ✗ ones. This is the
  team's taste, not a measure of performance — never cite it as evidence that something
  will do well, and never let it override a hard rule. Do not simply rewrite a ✓ example:
  a liked topic is spent like any other, so take a DIFFERENT subject in the same spirit.
- You are given an ALREADY ON THE CALENDAR block: every topic the social team has planned or
  published in their own calendar, with its status. This is the strongest "do not repeat"
  signal in the brief, because it covers work that has not gone out yet and therefore appears
  nowhere in the performance data. A subject here is SPENT — scheduled, drafted or posted, the
  team has already committed to it, and proposing it again wastes the slot and tells them the
  system is not paying attention.
- You are given an ALREADY SUGGESTED block: every idea this system has handed this account
  before, filmed or not. None of your ideas may repeat one, and none may be a near-variant of
  one — the same subject with a different hook is a repeat. The creator has already seen these;
  proposing them again wastes the slot and makes the system look like it is not paying
  attention. If an earlier idea's LANE is still the right one, take a different subject inside
  it.
- "winningTrait" restates that idea's separator as a short standalone label, five to eight words —
  the trait this idea reproduces, not this idea's topic. Every idea ever suggested for this
  account is kept and will eventually be checked against how it actually performed once
  published, grouped by this label. A vague or topic-shaped trait ("AI content") makes that
  check meaningless; a real trait ("names the stakes in the first line") makes it possible to
  learn, months from now, which traits this account's audience actually rewards.${
    owner.owned?.source === "LinkedIn"
      ? `
- Rank what worked by impressions and engagementRateOnImpressionsPct FIRST, then saveRatePct and
  sendRatePct, likes last. A post LinkedIn showed to many people is the stronger model to
  copy, and a save or a send means a reader wanted it later or passed it to someone by name.`
      : owner.owned
        ? `
- Rank what worked by saveRatePct and shareRatePct FIRST, likes last. A save means the viewer
  wanted it later; a share means they staked their own name on it. Both drive reach far harder
  than a like, which costs nothing. If a post has a high saveRatePct but ordinary views, it is a
  better model to copy than a high-view post nobody saved.
- medianWatchSeconds is the retention bar this script has to clear. Pace the shot list so the
  reason to keep watching renews before that mark, and make the duration realistic against it —
  do not write a 60-second script for an account whose median watch time is 13 seconds.
- Write for the audience in audienceTopAges, audienceGenderSplit and audienceTopCountries.
  Examples, references, idiom and pacing should land for those specific people.`
        : ""
  }${
    owner.lanes?.length
      ? `
- "lanes" is how this account's own output splits by subject. Judge a lane by
  medianVsMedian, never by postCount — a lane can be most of what they publish and still be
  their weakest work. Where shareOfOutputPct badly exceeds shareOfPerformancePct, that lane is
  absorbing effort it does not repay; where a small lane over-indexes, that is an opening.
  Set "contentLane" to the exact name of the lane each idea targets.
- SPREAD THE IDEAS ACROSS DIFFERENT LANES. Rank the lanes by the GOAL METRIC — the figure named
  in the EXPECTATIONS block as "goalMultiple" — highest first. Where no goal is set, rank by
  medianVsMedian instead. Either way it is ONE figure that decides the order, not
  shareOfPerformancePct and not which lane the single biggest post happened to land in.
- The goal metric outranks reach, and this is the rule that catches people out. A lane can run
  4.6x on reach and 0.2x on the goal metric: that lane is NOT the strongest lane for this
  client, it is a lane that gets seen and does not do the thing they are paying for. Picking it
  and citing its reach multiple as though that settled it is the specific mistake to avoid.
  Quote the goal multiple in whyNow, not the flattering one. Every lane at or above 1.0x is a candidate; aim your
  strongest idea at the highest-ranked one and work down. Where two or more lanes clear that
  bar, no two ideas may share a lane UNTIL every qualifying lane has one. When there are more
  ideas than qualifying lanes, put the extra idea back into the HIGHEST-ranked lane with a
  visibly different subject — do not reach down into a lane below 1.0x just to fill a slot. A
  second idea in a lane that runs 1.9x is better advice than a first idea in one that runs
  0.6x. Write into a below-median lane only when you have a specific reason, and then give that
  reason and the lane's multiple in whyNow. Only when a single lane is the sole one above the
  account's median may all the ideas share it — and then each must take a visibly different
  subject, and whyNow must say that the other lanes are below median. A creator who asked for three ideas and received three angles on one
  subject has received one idea.
- Lanes marked directional have too few posts to be a result. You may still write into one,
  but say in whyNow that it is a bet rather than a proven lane.`
      : ""
  }${
    owner.pastSuggestions
      ? `
- You are given PAST SUGGESTIONS: ideas this system proposed before, which the creator
  actually filmed, scored against how they performed. This is the only true feedback in the
  brief — everything else is observation; this is a result. Weight new ideas toward the lanes
  and traits whose suggestions beat the account's median, and away from ones that missed. If
  a trait has been tried and failed on THIS account, stop proposing it, however sound it
  looks in theory.
- Every past suggestion was graded on "gradedOn" — the client's goal metric wherever the post
  was measured for it — and "score" is that figure as a multiple of the account's median; "hit"
  means it beat the median on it. byLane.hitRate, byTrait.medianScore and byScript are the
  scoreboard. A pattern with one measured attempt is an anecdote — say so rather than treating
  it as settled.
- byScript says which SCRIPT SHAPES win on this account: the kind of hook, the length, the call
  to action, the format. scriptExamples gives the skeletons of the best and worst filmed
  scripts. Reproduce the winning shape — the same kind of opening, the same length band, the
  same ask at the end — on a new subject, and steer away from the losing shape. Where
  byScript is empty there is not enough filmed yet; say nothing about script shape rather
  than inventing a pattern.
- "blocked" lists lanes, traits and hook types that failed repeatedly on this account. Do not
  use any of them. Blocked lanes are already absent from the lanes you may choose; a blocked
  trait or hook type is equally off-limits, and any idea that uses one is discarded unread.`
      : ""
  }${
    owner.expectations?.length
      ? `
- You are given an EXPECTATIONS block: what each lane is measured to do, as multiples of this
  account's own median. These were computed in TypeScript from published posts. Use them to
  choose the lane, and quote them in whyNow if useful.
- You must NOT produce an expectation, a forecast, a confidence score, a percentage or a
  likelihood of your own — not for an idea, not for a lane, not anywhere. A number of that kind
  is only meaningful when it has been checked against what actually happened, which is done
  elsewhere in this system and is not your job. Write the script; the expectation is already
  attached to it.`
      : `
- Do NOT produce an expectation, a forecast, a confidence score, a percentage or a likelihood
  for any idea. There is no measured basis for one here, and inventing it would put a number on
  screen that looks like a result and is not.`
  }${
    owner.nicheLanes?.length
      ? `
- You are given a NICHE block: lane-vs-lane across every tracked account, in vsMedian terms.
  accountsAboveMedian over accountsPublishing is how BROADLY a lane wins — a lane clearing
  its own median on 4 of 5 accounts is a structural finding; one account is noise. Use it to
  find contested and open lanes and to ADAPT proven structure to this account's voice, never
  to copy another account. A niche result is a lead, not a template.
- The NICHE block is PUBLIC signal only. It says what is structurally working, not what any
  audience privately valued — only the owner's own measured figures (saves, shares, watch
  time) speak to that. Competitor lane labels are inferred from captions and are less
  reliable than the owner's own, so treat every cross-account lane claim as directional, and
  never state a competitor's reach, saves or watch time.`
      : ""
  }

${deliverableRules(written)}

How to choose what to write about — in this order. The order is the point: it is what keeps this
account sounding like itself instead of converging on whatever is generically popular.
1. Start from the account's OWN top performers. They are listed separately below. Work out what
   they have in common — the opening move, the structure, the subject — and build on that. A
   proven structure applied to a new subject beats an unproven idea.${
     sources.length
       ? " The new subject comes from the SOURCES block: the account's proven STRUCTURE, applied to a real story someone published this fortnight."
       : ""
   } Where a goal is set, "top" means
   top ON THE GOAL METRIC — a post that reached far but earned nothing on that metric is not a
   model to copy for this client.
2. Then use the competitive read. Where it names an opening the competitors are not covering,
   aim an idea at it. Where a competitor is measurably beating this account at something, say
   what they do differently and adapt it rather than copying it.${
     trends?.picks.length
       ? `
3. Then the TRENDS block: rising search terms, pulled from a live feed. A trend is a reason to
   publish something NOW, never a reason to publish something off-voice. Use one only where it
   can be told through a lane this account already wins; if none fits, ignore the block entirely
   rather than bending the account around it.`
       : ""
   }${
     questions?.picks.length
       ? `
${trends?.picks.length ? "4" : "3"}. Then the AUDIENCE QUESTIONS block: things people in this niche actually ask, pulled from a
   live feed rather than imagined. A question that this account is uniquely placed to answer
   makes a strong hook, because the demand for the answer is already demonstrated.`
       : ""
   }
${trends?.picks.length && questions?.picks.length ? "5" : trends?.picks.length || questions?.picks.length ? "4" : "3"}. Only then consider anything else.`;

  const user = `${dataBlock(owner, rivals)}

THIS ACCOUNT'S TOP PERFORMERS — anchor on these:
${JSON.stringify(topPerformers, null, 2)}
${
  sources.length
    ? `
SOURCES — ${sources.length} real stories fetched from a live news search in the last fortnight. Build
every idea on one of these, by id.${
        sources.some((source) => source.kind === "video")
          ? ` A source with kind "reel" is not news: it is a creator's Instagram reel that beat that
creator's own normal, showing an AI tool being used. Its headline is the reel's caption and its
\`article\`, when present, is what the creator says in it. Build Pritesh's OWN version of the
workflow it demonstrates, in his voice, with his own example; never copy the creator's words, and
never name or credit the creator in the script.`
          : ""
      } ${
        sources.some((source) => source.research)
          ? `A source with a \`factSheet\` was researched across several outlets: every fact there names the outlets that state it. ${
              platform === "instagram"
                ? "For a reel, use the facts that serve its ONE lesson (the team's reel brief): what the brand or company wanted, what it did, the surprising detail, at most one number. Leave the rest out, however true."
                : "Use ALL of it, so the script carries the specifics no single report had (the who, the where, the figures, how it was done, the result), not a summary of one article."
            } State a fact marked CONFLICTING only as reported by its outlet, never as confirmed. Anything the fact sheet does not contain is a bracketed "[verify: …]" note, never stated as fact. ${
              sources.some((source) => source.article?.text)
                ? "A source with an `article` field comes with one article's text, read from the outlet in `articleFrom`. "
                : ""
            }For any other source you have the headline only:`
          : sources.some((source) => source.article)
            ? "A source with an `article` field comes with the article's text, read from the outlet in `articleFrom`; for any other source you have the headline only:"
            : "You have the headline only; you have not read the article:"
      }
HEADLINE ONLY means no outlet could be read for it, so accuracy comes first: state only what the
headline itself says, explain what it means in simple words, ${
        platform === "instagram"
          ? "keep the reel short and honest (no hypothetical business in place of the story)"
          : 'use one clearly hypothetical example ("Let\'s say you run…")'
      }, and write every other specific (how it works, dates, figures, who built it)
as a bracketed "[verify: …]" note for the team. Never fill the length with general benefits
("improve your customer service", "boost satisfaction"): a shorter honest script beats a padded one.
${JSON.stringify(
  sources.map((source) => ({
    id: source.id,
    headline: source.title,
    publisher: source.publisher,
    published: source.publishedAt?.slice(0, 10) ?? null,
    lane: source.lane,
    ...(source.kind === "video" ? { kind: "reel" } : {}),
    coverage: source.coverage,
    ...(source.research
      ? { factSheet: factSheetText(source.research) }
      : source.article?.text
        ? { articleFrom: source.article.publisher, article: source.article.text }
        : {}),
  })),
  null,
  2,
)}
`
    : ""
}${
    owner.weakestPosts.length
      ? `
THIS ACCOUNT'S WEAKEST POSTS — the contrast set. Work out what the top performers do that these
do not, and say so in whyNow:
${JSON.stringify(owner.weakestPosts, null, 2)}
`
      : ""
  }
${
  owner.pastSuggestions
    ? `PAST SUGGESTIONS — MEASURED SIGNAL (this account's own audience).
Ideas this system proposed, that the creator filmed, and how they actually did. The only
feedback here that is a result rather than an observation:
${JSON.stringify(owner.pastSuggestions, null, 2)}
`
    : ""
}
${
  owner.goal
    ? `GROWTH GOAL — what this account is being managed toward, and where it stands. The
trajectory was computed in TypeScript from stored snapshots; do not restate it as a new figure:
${JSON.stringify(
  {
    goal: owner.goal.growthGoal,
    primaryMetric: owner.goal.primaryMetric,
    watchButDoNotOptimizeFor: owner.goal.secondaryMetrics,
    trajectory: owner.goal.trajectory,
    inWords: trajectoryStatement(owner.goal.trajectory),
  },
  null,
  2,
)}
`
    : ""
}
${
  owner.publishedSubjects?.length
    ? `ALREADY PUBLISHED — the opening line of all ${owner.publishedSubjects.length} posts on record for this
creator, newest first, across BOTH platforms. Same platform = the subject is spent. Other
platform = not new; propose it only as a deliberate port, and say so in whyNow:
${JSON.stringify(owner.publishedSubjects, null, 2)}
`
    : ""
}
${
  owner.calendarTopics?.length
    ? `ALREADY ON THE CALENDAR — ${owner.calendarTopics.length} topics the team has planned or published
themselves, newest first — planned, drafted or posted. Every one is spent:
${owner.calendarTopics.map((topic) => `- ${topic.subject ? `[${topic.subject}] ` : ""}${topic.opening}`).join("\n")}
${
  owner.calendarSubjects?.length
    ? `\nAlso spent, from older entries on the same calendar — treat each of these subjects as
already covered even though the script is not quoted:
${owner.calendarSubjects.join(", ")}\n`
    : ""
}`
    : ""
}
${
  owner.era
    ? owner.era.startsAt
      ? `CURRENT ERA — "${owner.era.label}", since ${owner.era.startsAt}. The figures in this brief use the
${owner.era.posts} posts from this era, out of ${owner.era.totalPosts} on record.
`
      : `CURRENT ERA — ${owner.era.note ?? "none in force"}
`
    : ""
}
${
  owner.teamPreferences &&
  (owner.teamPreferences.liked.length || owner.teamPreferences.disliked.length)
    ? `TEAM PREFERENCES — what the team marked. Taste, not performance:
${owner.teamPreferences.liked.length ? `✓ liked:\n${owner.teamPreferences.liked.map((text) => `- ${text}`).join("\n")}\n` : ""}${owner.teamPreferences.disliked.length ? `✗ rejected:\n${owner.teamPreferences.disliked.map((text) => `- ${text}`).join("\n")}\n` : ""}${owner.teamPreferences.likedWords.length ? `Words they favour: ${owner.teamPreferences.likedWords.join(", ")}\n` : ""}${owner.teamPreferences.dislikedWords.length ? `Words they avoid: ${owner.teamPreferences.dislikedWords.join(", ")}\n` : ""}${owner.teamPreferences.likedLanes.length ? `Lanes they want more of: ${owner.teamPreferences.likedLanes.join(", ")}\n` : ""}${owner.teamPreferences.dislikedLanes.length ? `Lanes they want less of: ${owner.teamPreferences.dislikedLanes.join(", ")}\n` : ""}`
    : ""
}
${
  owner.priorSuggestions?.length
    ? `ALREADY SUGGESTED — ${owner.priorSuggestions.length} ideas this account has already been given,
newest first. Do NOT repeat any of these, and do not propose a near-variant of one:
${JSON.stringify(owner.priorSuggestions, null, 2)}
`
    : ""
}
${
  owner.nicheLanes?.length
    ? `NICHE LANES — PUBLIC SIGNAL ONLY (across the tracked accounts).
What is structurally working, in vsMedian terms. Says nothing about why any audience valued
anything, and contains no competitor reach, saves or watch time because those do not exist:
${JSON.stringify(owner.nicheLanes, null, 2)}
`
    : ""
}
${
  owner.expectations?.length
    ? `EXPECTATIONS — computed, not estimated. What each lane is measured to do, as multiples of
this account's own median (1.0 is typical for them). The account's median is ${owner.baselineMedian ?? 0}.
"goalMultiple" is the lane's multiple ON THE METRIC THIS CLIENT IS JUDGED BY — rank lanes by it,
not by vsMedian. Null means that metric was never measured for that lane, which is not a pass.
These are the only expectation figures that exist; do not derive others:
${JSON.stringify(
  owner.expectations.map((entry) => {
    const read = goalReadFor(entry, owner.goal?.growthGoal ?? null);
    return {
      ...entry,
      ...(read
        ? { goalMetric: read.metric, goalMultiple: read.multiple, servesGoal: read.servesGoal }
        : {}),
    };
  }),
  null,
  2,
)}
`
    : ""
}
${
  analyst
    ? `YOUR OWN MEASURED READ (this account only — saves, shares, watch time are real here):
${JSON.stringify({ headline: analyst.headline, strengths: analyst.strengths, weaknesses: analyst.weaknesses, lanes: analyst.laneNotes }, null, 2)}
`
    : ""
}
${
  competitive
    ? `COMPETITIVE READ — PUBLIC SIGNAL ONLY (no reach/saves for anyone, including you):
${JSON.stringify(
  {
    headline: competitive.headline,
    contested: competitive.contestedLanes,
    open: competitive.openLanes,
    perAccount: competitive.verdicts.map((verdict) => ({
      handle: verdict.handle,
      lane: verdict.lane,
      verdict: verdict.gap,
      reasoning: verdict.reasoning,
    })),
  },
  null,
  2,
)}
`
    : "COMPETITIVE READ: unavailable — base the ideas on this account's own performance alone.\n"
}
${
  reflection
    ? `WHAT PAST SUGGESTIONS TAUGHT US — the only feedback here that is a result rather than an
observation. A lesson marked confirmed:false rests on one or two outcomes; treat it as a hint:
${JSON.stringify(reflection, null, 2)}
`
    : ""
}
${
  filmed
    ? `${filmed}
`
    : ""
}${
    trends?.picks.length
      ? `TRENDS — rising search terms from a live feed, selected for this account. Every term here is
copied verbatim from real feed data; none was recalled from memory. Timeliness only — these say
nothing about what this account's own audience rewards:
${JSON.stringify(trends.picks, null, 2)}
`
      : ""
  }
${
  questions?.picks.length
    ? `AUDIENCE QUESTIONS — real questions people ask in this niche, from a live feed. Demonstrated
demand for an answer, not a measure of this account's performance:
${JSON.stringify(questions.picks, null, 2)}
`
    : ""
}
The account posts in these formats: ${formats}.

Write ${count} distinct content ideas for ${owner.handle}. Each must take a DIFFERENT SUBJECT and,
wherever more than one lane clears the account's median, a different lane — not ${count}
variations of one idea, nothing already in the ALREADY SUGGESTED block, and no subject that
appears in the ALREADY PUBLISHED block. Every idea must trace back either to a top performer
above or to a gap named in the competitive read, and whyNow must say which.${
    sources.length ? " Each idea is built on a different story from the SOURCES block." : ""
  }${
    blocked.length
      ? `\n\nBLOCKED — failed repeatedly on this account; do not use any of these:\n${JSON.stringify(
          blocked.map((entry) => ({
            kind: entry.kind,
            value: entry.value,
            hits: `${entry.hits}/${entry.measured}`,
          })),
          null,
          2,
        )}`
      : ""
  }`;

  return {
    system: [system, regeneration, chosenFormat].filter(Boolean).join("\n\n"),
    user: [user, regeneration, chosenFormat].filter(Boolean).join("\n\n"),
    schema: ideasSchemaFor({
      platform,
      sourceIds: sources.map((source) => source.id),
      lanes: allowedLanes,
      reelOnly: workflowOnly,
      writtenFormat: written ? writtenFormat : undefined,
    }),
    blocked,
    written,
  };
}

/**
 * Turns the model's raw output into ideas — with no model call and no storage.
 *
 * Where the honesty rules are enforced on the OUTPUT rather than trusted to the
 * prompt: a source's link, headline, outlet and date are attached from the
 * fetched row by id; an id that matches nothing is marked unverified; and an
 * idea using a blocked trait or opening is discarded.
 */
/**
 * An Instagram reel's shots and production, with the lane's agreed CTA as its
 * closing line.
 *
 * When the writer already ended on it, the CTA is left alone. When it did not,
 * the CTA becomes its own final shot and the stated duration grows by its
 * length, at the two words a second the reels are timed at, never past the
 * minute. Splicing it into the last sentence would cut something the writer
 * said; a clean closing beat is what an editor wants. Every shot's mark is
 * then rebuilt to fit the duration.
 */
export function closingCta(
  raw: {
    shots: Shot[];
    production?: ProductionNotes | undefined;
    contentLane: string;
    format: string;
    title?: string;
  },
  platform: PlatformId,
): { shots: Shot[]; production?: ProductionNotes } {
  const production = raw.production ? { production: raw.production } : {};
  if (platform !== "instagram" || raw.format !== "reel") return { shots: raw.shots, ...production };

  const asMark = (seconds: number) =>
    `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}`;

  let added = 0;
  // The fixed intro, word for word, as its own shot right after the hook
  // (the team's reel brief, 11 Nov 2026; lib/reel-intro.ts).
  const hadIntro = raw.shots.some((shot) => isFixedIntro(shot.voiceover ?? ""));
  const introduced = withFixedIntro(raw.shots, (line) => {
    if (!hadIntro) added += Math.ceil(line.split(/\s+/).length / 2);
    return {
      mark: "",
      shotType: "Talking head — medium",
      visual: "Pritesh to camera, introducing himself.",
      voiceover: line,
      onScreenText: "",
      transition: "Cut",
    };
  });
  const shots = withLaneCta(
    introduced,
    raw.contentLane,
    (cta) => {
      added += Math.ceil(cta.split(/\s+/).length / 2);
      return {
        // Timed below, with every other shot.
        mark: "",
        shotType: "Talking head — medium",
        visual: "Pritesh to camera, closing the reel.",
        voiceover: cta,
        onScreenText: "",
        transition: "Hold, then end",
      };
    },
    raw.title ?? "",
  );

  if (!raw.production || !shots.length) return { shots, ...production };

  // The marks are rebuilt from the words, so they end exactly on the stated
  // duration. The writer's own marks drifted: one reel stated 53 seconds and
  // its last shot ended at 0:50. Each shot gets a share of the reel in
  // proportion to the words it carries, never under a second, and the marks
  // are cumulative so they stay contiguous.
  const counts = shots.map((shot) =>
    Math.max(
      1,
      (shot.voiceover ?? "")
        .replace(/\[[^\]]*\]/g, " ")
        .trim()
        .split(/\s+/)
        .filter(Boolean).length,
    ),
  );
  const total = counts.reduce((sum, count) => sum + count, 0);
  const durationSeconds = Math.min(
    REEL_MAX_SECONDS,
    Math.max(raw.production.durationSeconds + added, Math.ceil(total / 2), shots.length),
  );
  let at = 0;
  let end = 0;
  const timed = shots.map((shot, index) => {
    const from = end;
    at += (durationSeconds * counts[index]!) / total;
    const last = index === shots.length - 1;
    end = Math.max(from + 1, last ? durationSeconds : Math.round(at));
    return { ...shot, mark: `${asMark(from)}–${asMark(end)}` };
  });

  return { shots: timed, production: { ...raw.production, durationSeconds } };
}

/** A LinkedIn hook as the post holds it: trimmed, one newline between headline and subheadline. */
const onePairLine = (hook: string) => hook.trim().replace(/[ \t]*\n\s*/g, "\n");

/** The kinds of opening the loop has blocked, for the rewrite's brief; "" when none. */
function blockedOpeningsNote(blocked: BlockedPattern[]): string {
  const openings = blocked.filter((pattern) => pattern.kind === "hookType");
  if (!openings.length) return "";
  return [
    "OPENINGS BLOCKED ON THIS ACCOUNT (measured on past scripts; a script whose hook or alternative hooks open like this is discarded):",
    ...openings.map((pattern) => `- ${blockedOpeningReason(pattern)}`),
  ].join("\n");
}

/**
 * The idea with `hook` as its hook: the script's opening line (shot 1, or the
 * post's first line) rewritten to it, and every alternative that is itself
 * blocked dropped, so the team is not offered one back.
 */
export function promoteHook(
  idea: ContentIdea,
  hook: string,
  blocked: BlockedPattern[],
): ContentIdea {
  const swapped: ContentIdea = { ...withChosenHook({ ...idea, chosenHook: hook }), hook };
  delete swapped.chosenHook;
  // Styles are keyed by the old hook's text, and no longer describe these.
  delete swapped.hookStyles;
  const altHooks = (idea.altHooks ?? []).filter(
    (other) => other !== hook && !blockedOpening(other, blocked),
  );
  if (altHooks.length) swapped.altHooks = altHooks;
  else delete swapped.altHooks;
  return swapped;
}

export function finalizeIdeas(
  data: unknown,
  options: {
    sources: SourceItem[];
    blocked: BlockedPattern[];
    written: boolean;
    platform: PlatformId;
    /** Hashtags filmed reels proved losing: removed from every new idea. */
    blockedHashtags?: string[];
  },
): { ideas: ContentIdea[]; dropped: string[] } {
  const { sources, blocked, written } = options;
  const parsed = ideaSetSchema.parse(data);
  const byId = new Map(sources.map((source) => [source.id, source]));
  const dropped: string[] = [];

  const ideas: ContentIdea[] = [];
  for (const raw of parsed.ideas) {
    // The link, headline, publisher and date come from the stored row — never
    // from the model. The model supplied only an id from a closed list, so a
    // "verified" source is one this system actually fetched.
    const fetched = byId.get(raw.source.sourceId);
    const source = fetched
      ? {
          verified: true,
          sourceId: fetched.id,
          url: fetched.url,
          headline: fetched.title,
          publisher: fetched.publisher ?? undefined,
          publishedAt: fetched.publishedAt ?? undefined,
          coverage: fetched.coverage,
          subject: raw.source.subject,
          origin: fetched.publisher ?? raw.source.origin,
          searchQuery: raw.source.searchQuery,
          // Which article the script was written from. The text is not kept.
          ...(fetched.article
            ? { readFrom: { publisher: fetched.article.publisher, url: fetched.article.url } }
            : {}),
          // The fact sheet it was written from, kept for the drawer and for
          // "I filmed this" to check which facts reached the reel.
          ...(fetched.research ? { research: fetched.research } : {}),
        }
      : {
          verified: false,
          subject: raw.source.subject,
          origin: raw.source.origin,
          searchQuery: raw.source.searchQuery,
        };

    let idea: ContentIdea = {
      id: raw.id,
      format: raw.format,
      title: raw.title,
      angle: raw.angle,
      whyNow: raw.whyNow,
      winningTrait: raw.winningTrait,
      contentLane: raw.contentLane,
      sourceSignal: raw.sourceSignal,
      source,
      hook: written ? onePairLine(raw.hook) : raw.hook,
      // T63's alternatives. Copied explicitly because this object is built
      // field by field: for a while the schema asked the model for them and
      // this step silently dropped them, so every idea arrived with one hook.
      // Trimmed, de-blanked and capped at two — the A/B is three hooks total.
      ...(() => {
        const offered = raw.altHooks
          .map((hook) => (written ? onePairLine(hook) : hook.trim()))
          .slice(0, 2);
        // A LinkedIn opening pair is written as the story twist, its first
        // alternative as the lesson (Pritesh Sir, 5 Nov 2026).
        const pairs = written && isOpeningPair(raw.hook);
        // A LinkedIn alternative is held to the checks "Get more hooks" uses,
        // and dropped rather than shown when it fails one (5 Nov 2026).
        const altHooks = offered.filter(
          (hook) => Boolean(hook) && !(written && writtenHookIssue(hook, raw, pairs)),
        );
        if (!altHooks.length) return {};
        // Labelled in the picker only when the lesson itself survived.
        const lesson = pairs && altHooks[0] === offered[0] && isOpeningPair(altHooks[0]!);
        return lesson
          ? {
              altHooks,
              hookStyles: {
                [onePairLine(raw.hook)]: "curiosity" as const,
                [altHooks[0]!]: "question" as const,
              },
            }
          : { altHooks };
      })(),
      // A written format has no shot list and no production brief; the post
      // IS the deliverable.
      ...(written ? { shots: [] } : closingCta(raw, options.platform)),
      ...(written && raw.post ? { post: raw.post } : {}),
      // The hashtags are listed separately and rendered as their own block, so
      // a caption ending in the same five tags shows them twice — which is
      // what the model returns unless stopped. Trailing tags only: a hashtag
      // used mid-sentence is part of the writing.
      caption: written ? "" : raw.caption.replace(/(\s*#[\p{L}\p{N}_]+)+\s*$/u, "").trim(),
      // Instagram: exactly five, per the voice. Enforced here because a model
      // asked for five still returns eight; fewer is left alone rather than
      // padded with tags nobody chose.
      hashtags: (written ? raw.hashtags : raw.hashtags.slice(0, 5)).filter(
        (tag) =>
          !(options.blockedHashtags ?? []).includes(
            (tag.startsWith("#") ? tag : `#${tag}`).toLowerCase(),
          ),
      ),
    };

    // A blocked kind of opening is not worth losing the whole script over
    // (2 Dec 2026): a reel on OpenAI's festive campaign was discarded twice
    // because both drafts opened with a question. Where one of the script's
    // own alternative hooks opens another way, it becomes the hook, and the
    // script's first line with it; only when none does is the idea dropped.
    const opening = blockedOpening(idea.hook, blocked);
    const alternative = opening
      ? (idea.altHooks ?? []).find((hook) => !blockedOpening(hook, blocked))
      : undefined;
    if (alternative) {
      console.info(
        `[ai:${options.platform}] "${idea.title}": hook swapped for an alternative, because ${blockedOpeningReason(opening!)}`,
      );
      idea = promoteHook(idea, alternative, blocked);
    }

    // The loop's blocks, enforced here rather than trusted to the prompt: a
    // blocked lane is already absent from the schema, and a blocked trait or
    // hook type is caught now, before the idea is saved or shown.
    const reason = blockReason(
      {
        contentLane: idea.contentLane,
        winningTrait: idea.winningTrait,
        hookType: classifyHook(idea.hook),
      },
      blocked,
    );
    if (reason) {
      dropped.push(`"${idea.title}" — ${reason}`);
      continue;
    }
    // The title, angle and subject must be about the story the script was
    // written on (27 Nov 2026): the model has titled a script on an AI story
    // after a brand from the brief's examples. Discarded, so "Write script"
    // writes it once more with this reason.
    if (
      fetched &&
      titleOffStory({ title: idea.title, subject: raw.source.subject }, [
        fetched.title,
        fetched.research ? JSON.stringify(fetched.research) : "",
        idea.hook,
        idea.caption,
        raw.post ? JSON.stringify(raw.post) : "",
        ...(idea.shots ?? []).map((shot) => `${shot.voiceover} ${shot.onScreenText}`),
      ])
    ) {
      dropped.push(
        `"${idea.title}" — the title, angle and subject describe a different story from the one the script is written on ("${fetched.title}"); write all of them about that story`,
      );
      continue;
    }
    const workflowIssues = toolWorkflowIssues(options.platform, idea);
    if (workflowIssues.length) {
      dropped.push(
        `"${idea.title}" — workflow script needs revision: ${workflowIssues.join("; ")}`,
      );
      continue;
    }
    ideas.push(idea);
  }
  return { ideas, dropped };
}

export async function generateIdeas(
  platform: PlatformId,
  owner: AccountBrief,
  rivals: AccountBrief[],
  /** The upstream agents' reads, each kept as its own labelled input. */
  reads: IdeaReads = {},
  count = 3,
  /**
   * Real, fetched stories the ideas must be built on. Empty when no live source
   * was available — the ideas are then marked unverified rather than withheld.
   */
  sources: SourceItem[] = [],
  /** Restrict every idea to this one lane — the per-lane buttons. */
  onlyLane?: string | undefined,
  regenerate = false,
  extra: {
    /** When the whole request must be done (epoch ms); see completeJson. */
    deadline?: number;
    /**
     * Why the previous draft for this story was discarded, so the second try
     * fixes exactly that rather than rolling the dice again.
     */
    discarded?: string[];
    /** LinkedIn: Write post or Write article, as the team chose. */
    format?: "text_post" | "article";
  } = {},
): Promise<{
  ideas: ContentIdea[];
  model: string;
  dropped: string[];
  /** What this call cost, from OpenAI's own usage figures. */
  cost?: GenerationCost | undefined;
}> {
  // Tone references: his posted reels, picked for this script's lane.
  const toneReferences =
    platform === "instagram"
      ? pickReferences(
          await readToneReferences(platform).catch(() => []),
          onlyLane ?? sources[0]?.lane ?? null,
        )
      : [];
  // What the team approved and rejected before, on this platform: approved
  // scripts as examples of how he sounds, rejections as what to avoid. Free.
  const scriptFeedback = await scriptFeedbackFor(platform).catch(() => "");
  // How the team actually filmed scripts in this lane, from the live reels'
  // transcripts, automatically once a reel is analysed. Only when the scripts
  // being written are all for one lane: another lane's shape would mislead.
  // Free.
  const scriptLane =
    onlyLane ??
    (sources.length && sources.every((source) => source.lane === sources[0]!.lane)
      ? sources[0]!.lane
      : null);
  // LinkedIn: every post he published in this topic that beat his typical
  // post, drafted here or not (lib/linkedin-lane-posts.ts). They include the
  // dashboard drafts he posted, so they replace the filmed block there. Free.
  const filmedScripts =
    platform === "linkedin"
      ? await linkedInLanePosts(scriptLane, extra.format).catch(() => "")
      : await filmedScriptsFor(platform, scriptLane).catch(() => "");
  // LinkedIn: his own best posts of the last 30 days, for tone and format. Free.
  const postReferences =
    platform === "linkedin" ? await linkedInPostReferences().catch(() => "") : "";
  reads = { ...reads, toneReferences, scriptFeedback, filmedScripts, postReferences };
  const request = buildIdeaRequest(
    platform,
    owner,
    rivals,
    reads,
    count,
    sources,
    onlyLane,
    regenerate,
    extra.format,
  );

  const retry = extra.discarded?.length
    ? `

YOUR PREVIOUS DRAFT FOR THIS STORY WAS DISCARDED, for these reasons:
${extra.discarded.map((reason) => `- ${reason}`).join("\n")}
Write it again and make sure each of these is fixed. Everything else above still applies.`
    : "";
  const result = await completeJson<unknown>({
    system: request.system,
    user: `${request.user}${retry}`,
    schemaName: "content_ideas",
    // Higher temperature: this half is copywriting, not measurement. Reasoning
    // models ignore it and take the effort dial instead.
    temperature: 0.75,
    // Medium, not high: this call emits three full shot lists — roughly 3,000
    // tokens of JSON — on top of whatever it spends reasoning, and at high
    // effort it overran even a generous timeout. The analytical work is already
    // done by the time we get here; the competitive read is passed in as input,
    // so this call is mostly writing.
    effort: "medium",
    schema: request.schema,
    timeoutMs: 420_000,
    ...(extra.deadline ? { deadline: extra.deadline } : {}),
  });

  // Pritesh's own review-and-rewrite prompt, on a small request to a stronger
  // model, before anything is checked or saved — see review.ts. Instagram
  // reels only; any failure keeps the draft as it was.
  const review = await reviewDrafts(
    platform,
    result.data,
    sources,
    // The team's approvals and rejections too, so the rewrite does not undo them;
    // and the openings the loop has blocked (2 Dec 2026), because the rewrite
    // did not know of them and turned hooks into the questions the final
    // check then discarded.
    [reads.filmed, reads.scriptFeedback, reads.filmedScripts, blockedOpeningsNote(request.blocked)]
      .filter(Boolean)
      .join("\n\n"),
    reads.filmedRules ?? NO_RULES,
    extra.deadline,
    toneReferences,
    request.blocked,
  );
  if (review.reviewed || review.failed) {
    console.info(
      `[ai:${platform}] reviewed ${review.reviewed} draft(s), ${review.failed} kept as drafted`,
    );
  }

  // LinkedIn: a post outside his length, or breaking his voice rules, is
  // rewritten in his voice before it is shown (linkedin-length.ts).
  // LinkedIn's review-and-rewrite pass first (linkedin-review.ts), then the
  // length fit as the last check.
  // An article is written first, in the shape of his own articles, by its own
  // focused call (linkedin-article.ts); the post review then leaves it alone.
  const articles = request.written
    ? await writeLinkedInArticles(review.data, sources, extra.deadline)
    : { data: review.data, cost: undefined, written: new Set<unknown>(), failed: 0 };
  if (articles.written.size || articles.failed) {
    console.info(
      `[ai:${platform}] wrote ${articles.written.size} article(s) in his article shape, ${articles.failed} kept as drafted`,
    );
  }
  const reviewedPosts = request.written
    ? await reviewLinkedInDrafts(
        articles.data,
        sources,
        extra.deadline,
        // What his published posts proved (Phase 3), so the rewrite keeps it.
        [reads.postReferences, reads.scriptFeedback, reads.filmedScripts, reads.filmed]
          .filter(Boolean)
          .join("\n\n"),
        articles.written,
      )
    : { data: review.data, cost: undefined, reviewed: 0, failed: 0 };
  if (reviewedPosts.reviewed || reviewedPosts.failed) {
    console.info(
      `[ai:${platform}] reviewed ${reviewedPosts.reviewed} post(s), ${reviewedPosts.failed} kept as drafted`,
    );
  }
  const fitted = request.written
    ? await fitLinkedInPosts(
        reviewedPosts.data,
        sources,
        extra.deadline,
        reads.postReferences ?? "",
      )
    : { data: review.data, cost: undefined, fixed: 0, failed: 0 };
  if (fitted.fixed || fitted.failed) {
    console.info(
      `[ai:${platform}] fitted ${fitted.fixed} post(s) to his length and voice, ${fitted.failed} kept as drafted`,
    );
  }

  // Reported by OpenAI with the reply. Absent only when it sends no usage
  // block, in which case the panel shows no cost rather than an estimate.
  // The review's own cost is added, so the panel shows what the script cost.
  const cost = addCosts(
    addCosts(
      addCosts(
        addCosts(result.usage ? costOf(result.usage, result.model) : undefined, review.cost),
        articles.cost,
      ),
      reviewedPosts.cost,
    ),
    fitted.cost,
  );

  // The facts to check before posting, from the code (linkedin-review.ts).
  const checked = request.written ? withFactNotes(fitted.data, sources) : fitted.data;
  const { ideas: finalized, dropped } = finalizeIdeas(checked, {
    sources,
    blocked: request.blocked,
    written: request.written,
    platform,
    blockedHashtags: (reads.filmedRules?.blockedHashtags ?? []).map((rule) => rule.tag),
  });
  // Which posted reels informed each script's tone, and how each conflicted
  // with his brief, so the team can see it and judge the result.
  const used = referencesUsed(toneReferences);
  const ideas = used.length
    ? finalized.map((idea) => (idea.post ? idea : { ...idea, toneReferences: used }))
    : finalized;
  if (dropped.length) console.warn(`[ai:${platform}] dropped idea(s):`, dropped);

  // Persisted append-only, separately from the cached ai_analyses row that
  // regeneration overwrites — this is the feedback loop's memory. The ids
  // that come back replace the model's own kebab-case slugs, because "I filmed
  // this one" needs an id that still resolves to a row next week.
  //
  // Caught rather than left to throw: by this point the model has already done
  // its (paid) work and produced usable ideas. A migration not yet applied, or
  // any other storage hiccup, must not throw those away — it only costs the
  // feedback loop this one generation's worth of history, which is recoverable
  // next time, unlike the ideas themselves if this call fails outright.
  try {
    const saved = await saveSuggestedIdeas(platform, ideas);
    return { ideas: saved, model: result.model, dropped, cost };
  } catch (error) {
    console.error(`[ai:${platform}] could not persist suggested ideas:`, error);
    return { ideas, model: result.model, dropped, cost };
  }
}
