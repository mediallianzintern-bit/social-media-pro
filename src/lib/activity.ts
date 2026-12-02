// Time on the app, per person (2 Dec 2026), for admins only (Settings › Time
// on the app). Client-safe: the types, the page names, IST days and the
// summary, so the server and the tests share one reading of the sessions.
//
// A minute counts while the app is on screen and the person has clicked,
// typed, scrolled or touched it within IDLE_MS; the browser sends one ping a
// minute (components/dashboard/activity-heartbeat.tsx). Sessions are kept by
// migration 0044: a gap of more than 5 minutes starts a new one.

/** Without input for this long, time stops counting until the next click or key. */
export const IDLE_MS = 3 * 60 * 1000;
/** How often the browser sends a minute. */
export const PING_MS = 60 * 1000;
/** Sessions older than this are deleted when an admin next opens the card. */
export const KEEP_MONTHS = 12;

/** One session as stored. */
export interface ActivitySession {
  email: string;
  startedAt: string;
  lastSeenAt: string;
  activeSeconds: number;
  /** Seconds on each page: "Instagram", "Ideas"… */
  pages: Record<string, number>;
  /** Seconds on each client account. */
  clients: Record<string, number>;
}

export interface Share {
  label: string;
  seconds: number;
}

export interface PersonActivity {
  email: string;
  name: string;
  activeSeconds: number;
  /** IST days with any time in the period. */
  daysActive: number;
  sessions: number;
  /** Active time divided by days active. */
  averagePerActiveDay: number;
  /** The latest ping ever recorded, in or out of the period. */
  lastSeenAt: string | null;
  pages: Share[];
  clients: Share[];
  /** Every IST day of the period, zeros included, oldest first. */
  days: Array<{ day: string; seconds: number }>;
  /** The period's sessions, newest first, at most RECENT_SESSIONS. */
  recent: Array<{ startedAt: string; lastSeenAt: string; activeSeconds: number; pages: Share[] }>;
}

export interface TeamActivity {
  /** First and last IST day of the period, inclusive, YYYY-MM-DD. */
  from: string;
  to: string;
  /** Everyone on the team, most time first; people with none are listed too. */
  people: PersonActivity[];
  /** When the first minute was recorded; null before any. */
  trackingSince: string | null;
  /** False until migration 0044 has been run. */
  ready: boolean;
}

export const RECENT_SESSIONS = 30;

const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 86_400_000;

/** The IST calendar day an instant falls on, as YYYY-MM-DD. */
export function istDayKey(at: string | number | Date): string {
  const ms = typeof at === "number" ? at : new Date(at).getTime();
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** The instant an IST day starts, as an ISO string. */
export function istDayStart(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) - IST_OFFSET_MS).toISOString();
}

/** Every IST day from `from` to `to`, inclusive. */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let ms = Date.parse(from); ms <= Date.parse(to); ms += DAY_MS) {
    out.push(new Date(ms).toISOString().slice(0, 10));
  }
  return out;
}

/** The IST day `days` after (or before, when negative) `day`. */
export function shiftDay(day: string, days: number): string {
  return new Date(Date.parse(day) + days * DAY_MS).toISOString().slice(0, 10);
}

/** The page a path belongs to, by the sidebar's own names. */
export function pageOf(path: string): string {
  const first = path.split(/[?#]/)[0]!.split("/").filter(Boolean)[0] ?? "";
  switch (first) {
    case "":
      return "Home";
    case "workspace":
      return "To do";
    case "trends":
    case "ideas":
    case "saved":
    case "reactions":
      return "Ideas";
    case "filmed":
      return "Published";
    case "report":
    case "technical-report":
    case "lane-report":
      return "Reports";
    case "instagram":
      return "Instagram";
    case "linkedin":
      return "LinkedIn";
    case "settings":
    case "sources":
    case "connect":
      return "Settings";
    default:
      return "Other";
  }
}

/** "1 h 21 min", "45 min", "under a minute". */
export function duration(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  if (minutes < 1) return seconds > 0 ? "under a minute" : "0 min";
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest} min`;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

const shares = (totals: Map<string, number>): Share[] =>
  [...totals]
    .filter(([, seconds]) => seconds > 0)
    .map(([label, seconds]) => ({ label, seconds }))
    .sort((a, b) => b.seconds - a.seconds);

const add = (totals: Map<string, number>, record: Record<string, number>) => {
  for (const [label, seconds] of Object.entries(record)) {
    const value = Number(seconds);
    if (Number.isFinite(value)) totals.set(label, (totals.get(label) ?? 0) + value);
  }
};

/**
 * The period's time per person. A session counts on the IST day it started,
 * whole: sessions are short, and one that runs past midnight is rare.
 */
export function summariseActivity(input: {
  sessions: ActivitySession[];
  team: Array<{ email: string; name: string }>;
  lastSeen: Map<string, string>;
  from: string;
  to: string;
}): PersonActivity[] {
  const { from, to } = input;
  const days = daysBetween(from, to);
  const inPeriod = input.sessions.filter((session) => {
    const day = istDayKey(session.startedAt);
    return day >= from && day <= to && session.activeSeconds > 0;
  });

  const names = new Map(input.team.map((member) => [member.email.toLowerCase(), member.name]));
  const emails = new Set([...names.keys(), ...inPeriod.map((s) => s.email.toLowerCase())]);

  const people = [...emails].map((email): PersonActivity => {
    const own = inPeriod
      .filter((session) => session.email.toLowerCase() === email)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    const byDay = new Map<string, number>();
    const pages = new Map<string, number>();
    const clients = new Map<string, number>();
    for (const session of own) {
      const day = istDayKey(session.startedAt);
      byDay.set(day, (byDay.get(day) ?? 0) + session.activeSeconds);
      add(pages, session.pages);
      add(clients, session.clients);
    }
    const activeSeconds = own.reduce((sum, session) => sum + session.activeSeconds, 0);
    const daysActive = [...byDay.values()].filter((seconds) => seconds > 0).length;
    return {
      email,
      name: names.get(email) || email.split("@")[0] || email,
      activeSeconds,
      daysActive,
      sessions: own.length,
      averagePerActiveDay: daysActive ? Math.round(activeSeconds / daysActive) : 0,
      lastSeenAt: input.lastSeen.get(email) ?? null,
      pages: shares(pages),
      clients: shares(clients),
      days: days.map((day) => ({ day, seconds: byDay.get(day) ?? 0 })),
      recent: own.slice(0, RECENT_SESSIONS).map((session) => {
        const sessionPages = new Map<string, number>();
        add(sessionPages, session.pages);
        return {
          startedAt: session.startedAt,
          lastSeenAt: session.lastSeenAt,
          activeSeconds: session.activeSeconds,
          pages: shares(sessionPages),
        };
      }),
    };
  });

  return people.sort((a, b) => b.activeSeconds - a.activeSeconds || a.name.localeCompare(b.name));
}
