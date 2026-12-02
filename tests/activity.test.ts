// Time on the app, for admins (2 Dec 2026): page names, IST days, and the
// period's time per person.
import { describe, expect, it } from "vitest";

import {
  daysBetween,
  duration,
  istDayKey,
  istDayStart,
  pageOf,
  shiftDay,
  summariseActivity,
  type ActivitySession,
} from "@/lib/activity";

const session = (patch: Partial<ActivitySession>): ActivitySession => ({
  email: "rashmi@mediallianz.com",
  startedAt: "2026-12-02T04:30:00.000Z",
  lastSeenAt: "2026-12-02T05:30:00.000Z",
  activeSeconds: 3000,
  pages: { Ideas: 2000, Instagram: 1000 },
  clients: { "Dr. Pritesh Patel": 3000 },
  ...patch,
});

describe("the page a path belongs to", () => {
  it("uses the sidebar's own names", () => {
    expect(pageOf("/")).toBe("Home");
    expect(pageOf("/workspace")).toBe("To do");
    expect(pageOf("/saved")).toBe("Ideas");
    expect(pageOf("/reactions?x=1")).toBe("Ideas");
    expect(pageOf("/report")).toBe("Reports");
    expect(pageOf("/technical-report")).toBe("Reports");
    expect(pageOf("/linkedin")).toBe("LinkedIn");
    expect(pageOf("/settings")).toBe("Settings");
    expect(pageOf("/something-new")).toBe("Other");
  });
});

describe("IST days", () => {
  it("puts 1 AM IST on its own day, not the day before", () => {
    // 1 Dec, 19:30 UTC is 2 Dec, 01:00 IST.
    expect(istDayKey("2026-12-01T19:30:00.000Z")).toBe("2026-12-02");
    expect(istDayStart("2026-12-02")).toBe("2026-12-01T18:30:00.000Z");
  });

  it("lists and shifts days across a month end", () => {
    expect(daysBetween("2026-11-29", "2026-12-02")).toEqual([
      "2026-11-29",
      "2026-11-30",
      "2026-12-01",
      "2026-12-02",
    ]);
    expect(shiftDay("2026-12-01", -1)).toBe("2026-11-30");
  });
});

describe("a duration", () => {
  it("reads in hours and minutes", () => {
    expect(duration(0)).toBe("0 min");
    expect(duration(20)).toBe("under a minute");
    expect(duration(45 * 60)).toBe("45 min");
    expect(duration(81 * 60)).toBe("1 h 21 min");
    expect(duration(120 * 60)).toBe("2 h");
  });
});

describe("the period's time per person", () => {
  const team = [
    { email: "rashmi@mediallianz.com", name: "Rashmi" },
    { email: "parth@mediallianz.com", name: "Parth" },
  ];

  it("adds up sessions by IST day, page and account, and lists people with none", () => {
    const people = summariseActivity({
      sessions: [
        session({}),
        session({
          startedAt: "2026-12-01T19:30:00.000Z", // 2 Dec, 1 AM IST
          lastSeenAt: "2026-12-01T19:50:00.000Z",
          activeSeconds: 600,
          pages: { LinkedIn: 600 },
          clients: { "Acme Studio": 600 },
        }),
        session({
          startedAt: "2026-11-30T05:00:00.000Z",
          activeSeconds: 1200,
          pages: { Ideas: 1200 },
          clients: { "Dr. Pritesh Patel": 1200 },
        }),
        // Before the period: left out.
        session({ startedAt: "2026-11-20T05:00:00.000Z", activeSeconds: 9999 }),
      ],
      team,
      lastSeen: new Map([["rashmi@mediallianz.com", "2026-12-02T05:30:00.000Z"]]),
      from: "2026-11-30",
      to: "2026-12-02",
    });

    expect(people.map((person) => person.name)).toEqual(["Rashmi", "Parth"]);
    const [rashmi, parth] = people;
    expect(rashmi!.activeSeconds).toBe(3000 + 600 + 1200);
    expect(rashmi!.sessions).toBe(3);
    expect(rashmi!.daysActive).toBe(2);
    expect(rashmi!.averagePerActiveDay).toBe(2400);
    expect(rashmi!.days).toEqual([
      { day: "2026-11-30", seconds: 1200 },
      { day: "2026-12-01", seconds: 0 },
      { day: "2026-12-02", seconds: 3600 },
    ]);
    expect(rashmi!.pages[0]).toEqual({ label: "Ideas", seconds: 3200 });
    expect(rashmi!.clients).toEqual([
      { label: "Dr. Pritesh Patel", seconds: 4200 },
      { label: "Acme Studio", seconds: 600 },
    ]);
    // Newest session first.
    expect(rashmi!.recent[0]!.startedAt).toBe("2026-12-02T04:30:00.000Z");
    expect(rashmi!.lastSeenAt).toBe("2026-12-02T05:30:00.000Z");

    expect(parth!.activeSeconds).toBe(0);
    expect(parth!.daysActive).toBe(0);
    expect(parth!.lastSeenAt).toBeNull();
  });

  it("includes someone not on the team list, by their email", () => {
    const [person] = summariseActivity({
      sessions: [session({ email: "New.Person@mediallianz.com" })],
      team: [],
      lastSeen: new Map(),
      from: "2026-12-02",
      to: "2026-12-02",
    });
    expect(person!.email).toBe("new.person@mediallianz.com");
    expect(person!.name).toBe("new.person");
  });
});
