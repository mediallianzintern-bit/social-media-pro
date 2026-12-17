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

  it("counts a topic ahead on one figure while about usual on the other", () => {
    const mixed = [
      // 1.5× reach, engagement a little under usual: do more of.
      post(3, "Wide", 300, 16),
      post(4, "Wide", 310, 16),
      post(5, "Wide", 290, 16),
      // Usual reach, engagement well above: do more of.
      post(6, "Deep", 200, 20),
      post(7, "Deep", 190, 20),
      post(8, "Deep", 210, 20),
      post(9, "Base", 200, 10),
      post(10, "Base", 205, 10),
      post(11, "Base", 195, 10),
    ];
    const labels = run(mixed).more.map((finding) => finding.label);
    expect(labels).toContain("Wide");
    expect(labels).toContain("Deep: strong engagement");
  });

  it("holds a week's few posts against the account's usual post", () => {
    const week = [post(3, "A", 600, 30), post(4, "B", 200, 10), post(5, "C", 80, 1)];
    const month = [...week, ...rows];
    const result = reachFindings({
      posts: week.map((row) => row.post),
      previous: [],
      reach: new Map(month.map((row) => [row.post.postId, row.impressions])),
      baseline: month.map((row) => row.post),
      now,
    })!;
    expect(result.more[0]).toMatchObject({ kind: "post", value: "3.0× usual impressions" });
    expect(result.more[0]!.label).toMatch(/^"Post \d+\." \(A\)$/);
    expect(result.less[0]).toMatchObject({ kind: "post", value: "0.40× usual impressions" });
  });

  it("compares formats with each other, and never tells the main format to stop", () => {
    const mixed = [
      ...rows,
      post(12, "Bridge", 400, 8, 2, "article"),
      post(13, "Bridge", 420, 8, 2, "article"),
      post(14, "Bridge", 380, 8, 2, "article"),
    ];
    const result = run(mixed);
    const formats = [...result.more, ...result.less].filter((f) => f.kind === "format");
    expect(formats).toEqual([
      expect.objectContaining({
        label: "Posts sharing an article reach more people than regular posts",
        value: "400 vs 200 impressions",
      }),
      expect.objectContaining({
        label: "Regular posts get more engagement than posts sharing an article",
        value: "4.8% vs 2.5%",
      }),
    ]);
    expect(result.less.some((f) => f.kind === "format")).toBe(false);
  });

  it("is null with too few measured posts", () => {
    expect(reachFindings({ posts: [], previous: [], reach: new Map(), now })).toBeNull();
  });
});
