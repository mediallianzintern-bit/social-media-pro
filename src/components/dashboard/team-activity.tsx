// Settings › Time on the app (2 Dec 2026): how long each person on the team
// spends in the app, for admins only. Shown to nobody else, and the server
// refuses the figures to anyone who is not an admin (server/activity.ts).
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Loader2 } from "lucide-react";
import { Fragment, useMemo, useState } from "react";

import { MetricTrendChart } from "@/components/dashboard/metric-trend-chart";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { duration, istDayKey, shiftDay, type PersonActivity, type Share } from "@/lib/activity";
import { teamActivityQueryOptions } from "@/lib/activity.functions";
import { dateTime, shortDate } from "@/lib/format";
import { teamRolesQueryOptions } from "@/lib/team.functions";
import { cn } from "@/lib/utils";

type Preset = "today" | "yesterday" | "7d" | "30d" | "month" | "last-month" | "custom";

const PRESETS: Array<{ value: Preset; label: string }> = [
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
  { value: "month", label: "This month" },
  { value: "last-month", label: "Last month" },
  { value: "custom", label: "Custom dates" },
];

/** The first and last IST day of a preset, inclusive. */
function rangeOf(preset: Preset, today: string): { from: string; to: string } {
  const monthStart = `${today.slice(0, 7)}-01`;
  switch (preset) {
    case "today":
      return { from: today, to: today };
    case "yesterday":
      return { from: shiftDay(today, -1), to: shiftDay(today, -1) };
    case "7d":
      return { from: shiftDay(today, -6), to: today };
    case "30d":
      return { from: shiftDay(today, -29), to: today };
    case "month":
      return { from: monthStart, to: today };
    case "last-month": {
      const lastDay = shiftDay(monthStart, -1);
      return { from: `${lastDay.slice(0, 7)}-01`, to: lastDay };
    }
    case "custom":
      return { from: shiftDay(today, -6), to: today };
  }
}

const top = (shares: Share[], count = 3) =>
  shares
    .slice(0, count)
    .map((share) => `${share.label} ${duration(share.seconds)}`)
    .join(" · ");

/** "10:02–11:40 AM" in IST. */
function timeSpan(start: string, end: string): string {
  const time = (iso: string) =>
    new Date(iso).toLocaleTimeString("en-IN", {
      hour: "numeric",
      minute: "2-digit",
      timeZone: "Asia/Kolkata",
    });
  return `${time(start)}–${time(end)}`;
}

export function TeamActivity() {
  const { data: team } = useQuery(teamRolesQueryOptions);
  // Nothing at all for anyone who is not an admin: not even the heading.
  if (!team?.access.canManageTeam) return null;
  return <TeamActivityCard />;
}

function TeamActivityCard() {
  const today = istDayKey(Date.now());
  const [preset, setPreset] = useState<Preset>("7d");
  const [custom, setCustom] = useState(() => rangeOf("7d", today));
  const range = preset === "custom" ? custom : rangeOf(preset, today);
  const valid = range.from <= range.to && range.to <= today;
  const { data, isLoading, error } = useQuery({
    ...teamActivityQueryOptions(range),
    enabled: valid,
  });
  const [open, setOpen] = useState<string | null>(null);

  const total = useMemo(
    () => (data?.people ?? []).reduce((sum, person) => sum + person.activeSeconds, 0),
    [data],
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Time on the app</CardTitle>
        <CardDescription className="text-sm">
          How long each person used the app. A minute counts while the app is on screen and they
          clicked, typed or scrolled in the last 3 minutes. Days are in IST. Only admins see this.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-end gap-2">
          <Select value={preset} onValueChange={(value) => setPreset(value as Preset)}>
            <SelectTrigger className="h-10 w-[11rem]" aria-label="Period">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PRESETS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {preset === "custom" ? (
            <>
              <Input
                type="date"
                className="h-10 w-[10.5rem]"
                value={custom.from}
                max={today}
                onChange={(event) => setCustom((value) => ({ ...value, from: event.target.value }))}
                aria-label="From"
              />
              <Input
                type="date"
                className="h-10 w-[10.5rem]"
                value={custom.to}
                max={today}
                onChange={(event) => setCustom((value) => ({ ...value, to: event.target.value }))}
                aria-label="To"
              />
            </>
          ) : null}
          {data?.ready && data.people.length ? (
            <p className="ml-auto text-[13px] text-muted-foreground">
              Team total <span className="font-medium text-foreground">{duration(total)}</span>
            </p>
          ) : null}
        </div>

        {!valid ? (
          <p className="text-sm text-muted-foreground">Choose a start on or before the end.</p>
        ) : isLoading ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            Loading…
          </p>
        ) : error ? (
          <p className="text-sm text-destructive">
            {error instanceof Error ? error.message : "Could not load the figures."}
          </p>
        ) : !data?.ready ? (
          <p className="text-sm text-muted-foreground">
            Not recording yet: run migration 0044 (activity sessions) in Supabase. Time counts from
            then on.
          </p>
        ) : (
          <>
            {data.trackingSince ? (
              <p className="text-[13px] text-muted-foreground">
                Recorded since {dateTime(data.trackingSince)}. Nothing before that is known.
              </p>
            ) : (
              <p className="text-[13px] text-muted-foreground">
                Nothing recorded yet. The first minutes appear once someone uses the app.
              </p>
            )}
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full min-w-[40rem] text-sm">
                <thead className="bg-muted/50 text-left text-[12px] text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">Person</th>
                    <th className="px-3 py-2 text-right font-medium">Active time</th>
                    <th className="px-3 py-2 text-right font-medium">Days</th>
                    <th className="px-3 py-2 text-right font-medium">Sessions</th>
                    <th className="px-3 py-2 text-right font-medium">A day</th>
                    <th className="px-3 py-2 font-medium">Last seen</th>
                    <th className="px-3 py-2 font-medium">Most used</th>
                  </tr>
                </thead>
                <tbody>
                  {data.people.map((person) => {
                    const expanded = open === person.email;
                    return (
                      <Fragment key={person.email}>
                        <tr
                          className={cn(
                            "cursor-pointer border-t hover:bg-muted/40",
                            expanded && "bg-muted/40",
                          )}
                          onClick={() => setOpen(expanded ? null : person.email)}
                        >
                          <td className="px-3 py-2">
                            <button
                              type="button"
                              className="flex items-center gap-1 text-left font-medium"
                              aria-expanded={expanded}
                            >
                              {expanded ? (
                                <ChevronDown className="size-3.5 shrink-0" aria-hidden />
                              ) : (
                                <ChevronRight className="size-3.5 shrink-0" aria-hidden />
                              )}
                              <span>
                                {person.name}
                                <span className="block text-[12px] font-normal text-muted-foreground">
                                  {person.email}
                                </span>
                              </span>
                            </button>
                          </td>
                          <td className="px-3 py-2 text-right font-semibold tabular-nums">
                            {person.activeSeconds ? duration(person.activeSeconds) : "—"}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">{person.daysActive}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{person.sessions}</td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {person.daysActive ? duration(person.averagePerActiveDay) : "—"}
                          </td>
                          <td className="px-3 py-2 text-[13px] text-muted-foreground">
                            {person.lastSeenAt ? dateTime(person.lastSeenAt) : "Never"}
                          </td>
                          <td className="px-3 py-2 text-[13px] text-muted-foreground">
                            {person.pages.length ? top(person.pages, 2) : "—"}
                          </td>
                        </tr>
                        {expanded ? (
                          <tr className="border-t bg-muted/20">
                            <td colSpan={7} className="px-3 py-3">
                              <PersonDetail person={person} />
                            </td>
                          </tr>
                        ) : null}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function PersonDetail({ person }: { person: PersonActivity }) {
  if (!person.activeSeconds) {
    return <p className="text-sm text-muted-foreground">No time in this period.</p>;
  }
  const rows = person.days.map((entry) => ({
    date: entry.day,
    value: Math.round(entry.seconds / 60),
    label: shortDate(entry.day),
  }));
  return (
    <div className="space-y-4">
      {rows.length > 1 ? (
        <div>
          <p className="mb-1 text-[13px] font-medium">Active minutes a day</p>
          <MetricTrendChart
            rows={rows}
            color="var(--chart-1)"
            name="Active time"
            format={(minutes) => duration(minutes * 60)}
            reference={{
              value: Math.round(person.averagePerActiveDay / 60),
              label: `${duration(person.averagePerActiveDay)} on a day used`,
            }}
          />
        </div>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Breakdown title="By page" shares={person.pages} total={person.activeSeconds} />
        <Breakdown title="By account" shares={person.clients} total={person.activeSeconds} />
      </div>
      <div>
        <p className="mb-1 text-[13px] font-medium">Sessions, newest first</p>
        <ul className="divide-y rounded-md border bg-card text-[13px]">
          {person.recent.map((session) => (
            <li
              key={session.startedAt}
              className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 px-3 py-2"
            >
              <span>
                <span className="font-medium">{shortDate(session.startedAt)}</span>,{" "}
                {timeSpan(session.startedAt, session.lastSeenAt)} IST ·{" "}
                <span className="tabular-nums">{duration(session.activeSeconds)}</span> active
              </span>
              <span className="text-muted-foreground">{top(session.pages)}</span>
            </li>
          ))}
        </ul>
        {person.sessions > person.recent.length ? (
          <p className="mt-1 text-[12px] text-muted-foreground">
            The latest {person.recent.length} of {person.sessions} sessions.
          </p>
        ) : null}
      </div>
    </div>
  );
}

function Breakdown({ title, shares, total }: { title: string; shares: Share[]; total: number }) {
  return (
    <div>
      <p className="mb-1 text-[13px] font-medium">{title}</p>
      <ul className="space-y-1.5">
        {shares.map((share) => {
          const part = total ? share.seconds / total : 0;
          return (
            <li key={share.label} className="text-[13px]">
              <div className="flex justify-between gap-2">
                <span>{share.label}</span>
                <span className="tabular-nums text-muted-foreground">
                  {duration(share.seconds)} · {Math.round(part * 100)}%
                </span>
              </div>
              <div className="mt-0.5 h-1.5 rounded-full bg-muted">
                <div
                  className="h-1.5 rounded-full bg-[var(--chart-1)]"
                  style={{ width: `${Math.max(2, part * 100)}%` }}
                />
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
