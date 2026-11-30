// The team's working month, for the Technical performance report (27 Nov 2026):
// topics ticked and crossed, scripts written and approved, topics saved, reels
// filmed, what the 14-day reviews taught and what the system changed because
// of them, and what it all cost. One per platform. Client-safe.

/** One period's counts. */
export interface WorkflowCounts {
  /** Topics given a tick in the period (news stories and trends). */
  ticked: number;
  /** Topics given a cross. */
  crossed: number;
  /** Topics saved to the shortlist. */
  saved: number;
  /** Scripts written (Instagram reels, LinkedIn posts and articles). */
  scripts: number;
  /** Of those, written on a topic the team ticked or saved. */
  scriptsFromTopics: number;
  /** Scripts the team approved or rejected with "Is this script right?". */
  approved: number;
  rejected: number;
  /** Scripts marked "I filmed this" (LinkedIn: posts marked as published). */
  filmed: number;
  /** Scripts whose reel or post went live in the period. */
  published: number;
  /** Filmed scripts analysed against the reel or post that went live. */
  analysed: number;
  /** Reviewed after 14 days, and of those, how many worked. */
  reviewed: number;
  worked: number;
  /** AI spend recorded in the period, in USD. */
  costUsd: number;
}

/** One 14-day review, as the report lists it. */
export interface WorkflowReview {
  title: string;
  url: string | null;
  reviewedAt: string;
  /** True when the post beat the account's typical post on the main figure. */
  worked: boolean | null;
  /** The main figure against the typical post: 0.71 means 0.71×. */
  ratio: number | null;
  /** How much of the script went out: "as_written", "partly", "topic_only". */
  usage: string | null;
  lessons: Array<{ kind: string; lesson: string; evidence?: string }>;
}

export interface WorkflowSummary {
  current: WorkflowCounts;
  /** The period before, of the same kind; null for "All time". */
  previous: WorkflowCounts | null;
  /** Scripts written this period by format: reel, post, article. */
  scriptFormats: Record<string, number>;
  /** How much of each filmed script was used. */
  usage: { asWritten: number; partly: number; topicOnly: number };
  /** The period's 14-day reviews, newest first. */
  reviews: WorkflowReview[];
  /** When each script that went live in the period was posted, for the goal's weeks. */
  publishedAt: string[];
  /**
   * What the script writer does differently now because of the reviews:
   * hook types it no longer writes, hashtags it leaves out, and whether
   * "Imagine…" openers have earned their place back.
   */
  rules: {
    blockedHookTypes: string[];
    blockedHashtags: string[];
    hypotheticalsAllowed: boolean;
  };
  /** The period's spend, split: writing scripts, and analysing and reviewing them. */
  cost: {
    scriptsUsd: number;
    /** Scripts carrying a recorded cost, of all written in the period. */
    scriptsCosted: number;
    learningUsd: number;
    totalUsd: number;
  };
}

/** When a script's own cost started being recorded with it. */
export const SCRIPT_COST_SINCE = "2026-11-27";
