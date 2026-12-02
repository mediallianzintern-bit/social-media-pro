// Time on the app, per person (2 Dec 2026): recording a minute, and the
// admin-only summary behind Settings › Time on the app. See lib/activity.ts.
//
// Who the time belongs to is the signed-in email the request's middleware
// verified (requireStaff), never anything the browser sends. Free: one small
// database write per person per active minute; no AI, no Apify.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  daysBetween,
  istDayStart,
  KEEP_MONTHS,
  pageOf,
  shiftDay,
  summariseActivity,
  type ActivitySession,
  type TeamActivity,
} from "@/lib/activity";

import { activeClient } from "./clients/context";
import { hasDurableStore, readUsers } from "./store";
import { accessFor } from "./workspace";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = () => supabaseAdmin as any;

/** The account a request runs as when no client is chosen in the sidebar. */
const DEFAULT_ACCOUNT = "Dr. Pritesh Patel";

let warned = false;

/** Adds up to a minute to the person's current session. Never throws. */
export async function recordMinute(input: {
  staffEmail: string;
  path: string;
  seconds: number;
}): Promise<{ ok: boolean }> {
  const email = input.staffEmail.trim().toLowerCase();
  if (!email || !hasDurableStore()) return { ok: false };
  const { error } = await db().rpc("record_activity", {
    p_email: email,
    p_page: pageOf(input.path),
    p_client: activeClient()?.displayName ?? DEFAULT_ACCOUNT,
    p_seconds: Math.max(0, Math.min(60, Math.round(input.seconds))),
  });
  if (error) {
    // Before migration 0044 the function does not exist: said once, not every minute.
    if (!warned) console.warn(`[activity] not recorded: ${error.message}`);
    warned = true;
    return { ok: false };
  }
  return { ok: true };
}

type Row = Record<string, unknown>;

const record = (value: unknown): Record<string, number> =>
  value && typeof value === "object" ? (value as Record<string, number>) : {};

const sessionOf = (row: Row): ActivitySession => ({
  email: String(row["email"] ?? ""),
  startedAt: String(row["started_at"] ?? ""),
  lastSeenAt: String(row["last_seen_at"] ?? ""),
  activeSeconds: Number(row["active_seconds"] ?? 0) || 0,
  pages: record(row["pages"]),
  clients: record(row["clients"]),
});

/** The sessions that started in the period, a page at a time. */
async function sessionsBetween(since: string, until: string): Promise<ActivitySession[] | null> {
  const out: ActivitySession[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db()
      .from("activity_sessions")
      .select("email,started_at,last_seen_at,active_seconds,pages,clients")
      .gte("started_at", since)
      .lt("started_at", until)
      .order("started_at", { ascending: true })
      .range(from, from + 999);
    if (error) {
      console.warn(`[activity] sessions not read: ${error.message}`);
      return null;
    }
    out.push(...((data ?? []) as Row[]).map(sessionOf));
    if (!data || data.length < 1000) return out;
  }
}

/** Each person's latest ping, whenever it was. */
async function lastSeenByEmail(): Promise<Map<string, string>> {
  const seen = new Map<string, string>();
  const { data } = await db()
    .from("activity_sessions")
    .select("email,last_seen_at")
    .order("last_seen_at", { ascending: false })
    .limit(2000);
  for (const row of (data ?? []) as Row[]) {
    const email = String(row["email"] ?? "").toLowerCase();
    if (email && !seen.has(email)) seen.set(email, String(row["last_seen_at"]));
  }
  return seen;
}

/** When the first minute was recorded. */
async function firstRecorded(): Promise<string | null> {
  const { data } = await db()
    .from("activity_sessions")
    .select("started_at")
    .order("started_at", { ascending: true })
    .limit(1);
  const row = ((data ?? []) as Row[])[0];
  return row ? String(row["started_at"]) : null;
}

/** Sessions past the keeping period are deleted, so nothing is held longer than 12 months. */
async function forgetOld(): Promise<void> {
  const cutoff = new Date();
  cutoff.setUTCMonth(cutoff.getUTCMonth() - KEEP_MONTHS);
  const { error } = await db()
    .from("activity_sessions")
    .delete()
    .lt("last_seen_at", cutoff.toISOString());
  if (error) console.warn(`[activity] old sessions not deleted: ${error.message}`);
}

/** The period's time per person. Admins only: anyone else is refused. */
export async function loadTeamActivity(input: {
  staffEmail: string;
  from: string;
  to: string;
}): Promise<TeamActivity> {
  const access = await accessFor(input.staffEmail);
  if (!access.canManageTeam) throw new Error("Only an admin can see time on the app.");

  const { from, to } = input;
  const empty: TeamActivity = { from, to, people: [], trackingSince: null, ready: false };
  if (!hasDurableStore() || daysBetween(from, to).length === 0) return empty;

  await forgetOld();
  const sessions = await sessionsBetween(istDayStart(from), istDayStart(shiftDay(to, 1)));
  if (sessions === null) return empty;

  const [users, lastSeen, trackingSince] = await Promise.all([
    readUsers().catch(() => []),
    lastSeenByEmail(),
    firstRecorded(),
  ]);
  const team = users
    .filter((user) => user.email)
    .map((user) => ({ email: user.email!.toLowerCase(), name: user.name }));

  return {
    from,
    to,
    people: summariseActivity({ sessions, team, lastSeen, from, to }),
    trackingSince,
    ready: true,
  };
}
