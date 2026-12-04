// The period before the one chosen, for the arrows on the cards (4 Dec 2026).
import { describe, expect, it } from "vitest";

import type { PlatformData, PostRecord } from "@/lib/analytics-types";
import { resolveRange } from "@/lib/date-range";
import { delta, previousFigures, previousRange, ratioText } from "@/lib/previous-period";

const local = (day: string) => new Date(`${day}T00:00:00`);
const now = new Date("2026-12-03T15:00:00");

describe("the period before", () => {
  it("is the same number of days just before an open-ended range", () => {
    const range = { key: "7d" as const, from: local("2026-11-27"), to: null, label: "" };
    const before = previousRange(range, now)!;
    expect(before.from).toEqual(local("2026-11-20"));
    expect(before.to).toEqual(local("2026-11-27"));
    expect(before.label).toBe("20 Nov – 26 Nov");
  });

  it("is the day before for a single day", () => {
    const range = {
      key: "yesterday" as const,
      from: local("2026-12-02"),
      to: local("2026-12-03"),
      label: "",
    };
    const before = previousRange(range, now)!;
    expect(before.from).toEqual(local("2026-12-01"));
    expect(before.label).toBe("1 Dec");
  });

  it("follows a custom range across a month end", () => {
    const range = resolveRange("custom", "2026-11-01", "2026-11-15");
    const before = previousRange(range, now)!;
    expect(before.from).toEqual(local("2026-10-17"));
    expect(before.to).toEqual(local("2026-11-01"));
  });

  it("has nothing before All time", () => {
    expect(previousRange(resolveRange("all"), now)).toBeNull();
  });
});

describe("a change", () => {
  it("says up, down or the same, and by how much", () => {
    expect(delta(110, 100)).toEqual({ direction: "up", ratio: 0.1, difference: 10 });
    expect(delta(90, 100)!.direction).toBe("down");
    expect(delta(5, 5)!.direction).toBe("same");
    expect(delta(3, 0)).toEqual({ direction: "up", ratio: null, difference: 3 });
    expect(delta(null, 5)).toBeNull();
    expect(ratioText(0.034)).toBe("3.4%");
    expect(ratioText(-0.25)).toBe("25%");
    expect(ratioText(0.1)).toBe("10%");
  });
});

const post = (id: string, day: string, views: number): PostRecord =>
  ({
    postId: id,
    url: "",
    caption: "",
    publishedAt: `${day}T06:00:00.000Z`,
    format: "reel",
    likes: views / 10,
    comments: 1,
    shares: 0,
    views,
    pinned: false,
  }) as unknown as PostRecord;

const platform = (posts: PostRecord[]): PlatformData =>
  ({
    platform: "instagram",
    status: "ok",
    latest: { followers: 1000, handle: "x", displayName: "X", capturedAt: "2026-12-03T00:00:00Z" },
    growth: [
      { capturedAt: "2026-11-01T06:00:00.000Z", followers: 900 },
      { capturedAt: "2026-11-26T06:00:00.000Z", followers: 950 },
      { capturedAt: "2026-12-03T06:00:00.000Z", followers: 1000 },
    ],
    posts,
    competitors: [],
  }) as unknown as PlatformData;

describe("the figures for the period before", () => {
  const range = { key: "7d" as const, from: local("2026-11-27"), to: null, label: "" };

  it("works them out from that period's posts and followers", () => {
    const data = platform([
      post("old", "2026-10-01", 50),
      post("a", "2026-11-21", 100),
      post("b", "2026-11-24", 300),
      post("c", "2026-11-29", 500),
    ]);
    const result = previousFigures(data, range, now)!;
    expect(result.range.label).toBe("20 Nov – 26 Nov");
    expect(result.figures.followers).toBe(950);
    expect(result.figures.typical).toBe(200);
    expect(result.figures.posts).toBe(2);
  });

  it("knows nothing about posts before the stored ones begin", () => {
    const data = platform([post("c", "2026-11-29", 500)]);
    const result = previousFigures(data, range, now)!;
    expect(result.figures.typical).toBeNull();
    expect(result.figures.postsPerWeek).toBeNull();
  });
});
