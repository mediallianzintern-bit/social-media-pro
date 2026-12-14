// The content-lane scorecard (8 Dec 2026), by the agency deck's definitions,
// and the week a weekly report covers.
import { describe, expect, it } from "vitest";

import type { PostRecord } from "@/lib/analytics-types";
import { laneScorecard, scoreNow, targetText } from "@/lib/lane-scorecard";
import {
  lastFullWeek,
  periodWindow,
  previousWindow,
  shiftMonth,
  shiftWeek,
  weekOf,
} from "@/lib/report-periods";

const reel = (
  id: string,
  day: string,
  lane: string | undefined,
  views: number,
  reach: number,
  watchMs: number,
  saved: number,
  likes = views / 20,
): PostRecord =>
  ({
    platform: "instagram",
    postId: id,
    caption: `Reel ${id}\nmore`,
    format: "reel",
    publishedAt: `${day}T06:30:00Z`,
    views,
    likes,
    comments: 0,
    shares: 0,
    pinned: false,
    ...(lane ? { contentLane: lane } : {}),
    insight: { views, reach, saved, shares: 0, avgWatchMs: watchMs },
  }) as unknown as PostRecord;

const columns = [
  {
    key: "2026-10",
    short: "Oct",
    name: "October",
    since: "2026-09-30T18:30:00.000Z",
    until: "2026-10-31T18:30:00.000Z",
  },
  {
    key: "2026-11",
    short: "Nov",
    name: "November",
    since: "2026-10-31T18:30:00.000Z",
    until: "2026-11-30T18:30:00.000Z",
  },
];

const posts = [
  // October: stunts lead reach and watch; AI leads saves.
  reel("s1", "2026-10-02", "Marketing stunts", 1000, 800, 12_000, 1),
  reel("s2", "2026-10-09", "Marketing stunts", 2000, 1600, 10_000, 3),
  reel("s3", "2026-10-16", "Marketing stunts", 1500, 1200, 11_000, 2),
  reel("a1", "2026-10-05", "AI tool workflows", 400, 300, 5_000, 10, 40),
  // November: AI leads everything but watch.
  reel("s4", "2026-11-03", "Marketing stunts", 300, 250, 8_000, 1),
  reel("a2", "2026-11-04", "AI tool workflows", 600, 500, 6_000, 6, 60),
  reel("x1", "2026-11-05", undefined, 900, 700, 9_000, 0),
  // Outside the columns, and a pinned Reel: both left out.
  reel("old", "2026-09-10", "Marketing stunts", 9000, 8000, 20_000, 50),
  {
    ...reel("pin", "2026-11-06", "AI tool workflows", 9000, 9000, 9_000, 99),
    pinned: true,
  } as PostRecord,
];

describe("The lane scorecard", () => {
  const card = laneScorecard({ posts, columns })!;
  const stunts = card.lanes.find((lane) => lane.lane === "Marketing stunts")!;
  const ai = card.lanes.find((lane) => lane.lane === "AI tool workflows")!;

  it("takes each lane's median Reel, and pools engagement over views", () => {
    expect(stunts.cells[0]).toMatchObject({
      reels: 3,
      values: { reach: 1200, views: 1500, watch: 11, saves: 2, engagement: 0.05 },
    });
    expect(ai.cells[0]!.values.engagement).toBeCloseTo(0.1);
  });

  it("scores each lane against the best lane that period, out of 10", () => {
    expect(stunts.cells[0]!.scores.reach).toBe(10);
    expect(ai.cells[0]!.scores.reach).toBe(2.5);
    expect(ai.cells[0]!.scores.saves).toBe(10);
    expect(stunts.cells[0]!.scores.saves).toBe(2);
    // November: reach 250 against AI's 500.
    expect(stunts.cells[1]!.scores.reach).toBe(5);
    // A lane's score is the average of its periods; overall, of its five scores.
    expect(stunts.metricScores.reach).toBe(7.5);
    expect(ai.metricScores.saves).toBe(10);
    const five = Object.values(ai.metricScores) as number[];
    expect(ai.overall).toBeCloseTo(five.reduce((a, b) => a + b, 0) / 5);
  });

  it("names the best lane on each metric, the top Reels, and what each lane is good for", () => {
    expect(card.best.reach[0]).toEqual({ lane: "Marketing stunts", value: 1200, reels: 3 });
    expect(card.best.saves[1]!.lane).toBe("AI tool workflows");
    expect(card.top.views[0]!.map((row) => row.postId)).toEqual(["s2", "s3", "s1"]);
    expect(card.top.saves[1]![0]!.postId).toBe("a2");
    expect(card.unlabelled).toBe(1);
    expect(card.totals[1]).toMatchObject({ reels: 3, views: 1800, saves: 7 });
    expect(ai.strengths).toEqual(["saves", "engagement"]);
    expect(stunts.strengths[0]).toBe("watch");
  });

  it("drafts a plan from each lane's strengths and its best period", () => {
    const draft = card.plan.find((row) => row.lane === "AI tool workflows")!;
    expect(draft.metrics).toEqual(["saves", "engagement"]);
    expect(draft.targets).toEqual({ saves: "Median saves 10+", engagement: "Engagement 10.0%+" });
    expect(scoreNow(ai, ["saves"])).toBe(10);
    expect(targetText("reach", 1238)).toBe("Median reach 1,200+");
    expect(targetText("watch", 11.04)).toBe("Watch 11 s or more");
  });

  it("shares the usual number of Reels by each lane's output and score", () => {
    const reels = card.plan.map((row) => row.reels);
    // Four Reels in October, three in November: four for the next month.
    expect(reels.reduce((a, b) => a + b, 0)).toBe(4);
    expect(Math.min(...reels)).toBeGreaterThanOrEqual(1);
    const stuntsPlan = card.plan.find((row) => row.lane === "Marketing stunts")!;
    expect(stuntsPlan.reels).toBeGreaterThanOrEqual(
      card.plan.find((row) => row.lane === "AI tool workflows")!.reels,
    );
  });

  it("says what to change from the lane's own Reels", () => {
    for (const row of card.plan) {
      expect(row.actions.length).toBeGreaterThan(0);
      expect(row.actions.length).toBeLessThanOrEqual(3);
    }
    const aiPlan = card.plan.find((row) => row.lane === "AI tool workflows")!;
    // Builds on its best Reel by name, and is a test with only two Reels.
    expect(aiPlan.actions[0]).toContain("Reel a1");
    expect(aiPlan.actions.join(" ")).toMatch(/test/i);
  });

  it("is null with no Reels in the periods", () => {
    expect(laneScorecard({ posts: posts.slice(7, 8), columns })).toBeNull();
  });
});

// Tuesday 8 Dec 2026, 4 PM IST.
const now = Date.parse("2026-12-08T10:30:00Z");

describe("A week", () => {
  it("runs Monday to Sunday in IST", () => {
    expect(weekOf(Date.parse("2026-11-29T17:30:00Z"))).toBe("2026-11-23");
    expect(weekOf(Date.parse("2026-11-29T19:30:00Z"))).toBe("2026-11-30");
    expect(lastFullWeek(now)).toBe("2026-11-30");
    expect(shiftWeek("2026-11-30", 2)).toBe("2026-11-16");
    expect(shiftMonth("2026-01", 2)).toBe("2025-11");
    expect(shiftMonth("2026-11", -1)).toBe("2026-12");
  });

  it("is compared with the week before", () => {
    const range = { period: "week" as const, week: "2026-11-23" };
    expect(periodWindow(range, now)).toMatchObject({
      since: "2026-11-22T18:30:00.000Z",
      until: "2026-11-29T18:30:00.000Z",
      short: "23–29 Nov",
      monthly: true,
    });
    expect(previousWindow(range, now)).toMatchObject({
      since: "2026-11-15T18:30:00.000Z",
      until: "2026-11-22T18:30:00.000Z",
      short: "16–22 Nov",
    });
  });
});
