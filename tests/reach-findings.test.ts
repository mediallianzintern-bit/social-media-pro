// Do more of / Do less of on reach and engagement (17 Dec 2026), LinkedIn and Instagram.
import { describe, expect, it } from "vitest";

import type { PostRecord } from "@/lib/analytics-types";
import { reachFindings } from "@/lib/reach-findings";

const now = Date.parse("2026-12-17T08:00:00Z");
let id = 0;
const post = (
  daysAgo: number,
  lane: string,
  impressions: number,
  likes: number,
  comments = 2,
  format = "text",
) => {
  id += 1;
  return {
    post: {
      platform: "linkedin",
      postId: `p${id}`,
      caption: `Post ${id}. More`,
      format,
      publishedAt: new Date(now - daysAgo * 86_400_000).toISOString(),
      views: 0,
      likes,
      comments,
      shares: 0,
      pinned: false,
      contentLane: lane,
    } as unknown as PostRecord,
    impressions,
  };
};

function run(rows: ReturnType<typeof post>[], before: ReturnType<typeof post>[] = []) {
  const impressions = new Map(
    [...rows, ...before].map((row) => [row.post.postId, row.impressions]),
  );
  return reachFindings({
    posts: rows.map((row) => row.post),
    previous: before.map((row) => row.post),
    reach: impressions,
    now,
  })!;
}

describe("LinkedIn findings", () => {
  // Typical post: 200 impressions, 10 interactions (5%).
  const rows = [
    // Engages well on little reach.
    post(3, "Fundamentals", 100, 12),
    post(4, "Fundamentals", 110, 12),
    post(5, "Fundamentals", 120, 13),
    // Reach without engagement.
    post(6, "AI launches", 300, 3),
    post(7, "AI launches", 320, 3),
    post(8, "AI launches", 310, 4),
    // Typical.
    post(9, "Bridge", 200, 8),
    post(10, "Bridge", 210, 8),
    post(11, "Bridge", 190, 8),
  ];

  it("names topics that engage but reach few, and topics seen but not engaged with", () => {
    const result = run(rows);
    expect(result.more.map((finding) => finding.label)).toContain(
      "Fundamentals: engages well, reaches few",
    );
    expect(result.less.map((finding) => finding.label)).toContain(
      "AI launches: seen, but few engage",
    );
    expect(result.measured).toBe(9);
  });

  it("leaves out posts too young for their impressions to have settled", () => {
    expect(run([...rows, post(1, "Bridge", 5, 0)]).measured).toBe(9);
  });

  it("says when comments rise while reach falls, and whether every topic fell", () => {
    const before = [
      post(20, "Fundamentals", 200, 12, 1),
      post(21, "Fundamentals", 220, 12, 1),
      post(22, "AI launches", 400, 3, 1),
      post(23, "AI launches", 420, 3, 1),
      post(24, "Bridge", 260, 8, 1),
      post(25, "Bridge", 250, 8, 1),
    ];
    const lines = run(rows, before).insights;
    expect(lines[0]).toMatch(/^More comments, fewer people reached/);
    expect(lines[1]).toBe("Reach fell across the board: in all 3 topics.");
  });

  it("reads Instagram in accounts reached, and counts saves as engagement", () => {
    const reel = (daysAgo: number, lane: string, reach: number, saved: number) => {
      const row = post(daysAgo, lane, reach, 2, 1, "reel");
      (row.post as unknown as { insight: object }).insight = { reach, saved, shares: 0 };
      return row;
    };
    const reels = [
      reel(3, "Saves", 100, 20),
      reel(4, "Saves", 110, 20),
      reel(5, "Saves", 120, 20),
      reel(6, "Plain", 300, 0),
      reel(7, "Plain", 320, 0),
      reel(8, "Plain", 310, 0),
    ];
    const result = reachFindings({
      posts: reels.map((row) => row.post),
      previous: [],
      reach: new Map(reels.map((row) => [row.post.postId, row.impressions])),
      unit: "reach",
      now,
    })!;
    expect(result.more.map((finding) => finding.label)).toContain(
      "Saves: engages well, reaches few",
    );
    expect(result.less[0]!.label).toBe("Plain: seen, but few engage");
    expect(result.insights[0]).toMatch(/people reached\.$/);
  });

  it("is null with too few measured posts", () => {
    expect(reachFindings({ posts: [], previous: [], reach: new Map(), now })).toBeNull();
  });
});
