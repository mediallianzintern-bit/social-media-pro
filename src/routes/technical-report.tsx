// The technical performance report (26 Nov 2026; until then this was the only
// report, at /report).
//
// For the team: the trend in the goal's own metric, the lanes against the
// account's median, whether our advice moved the goal, and how our
// suggestions have held up, with every caveat that keeps those honest. The
// client-facing Performance report (routes/report.tsx) reads the same data
// and leaves this working out.
//
// Deliberately outside the _app layout: no navigation, no sync button, no
// competitor table, and no competitor names.
import { createFileRoute, Navigate, useNavigate } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { TrendingUp } from "lucide-react";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Wordmark } from "@/components/brand";
import { GrowthChart } from "@/components/dashboard/growth-chart";
import { compactNumber, dateTime } from "@/lib/format";
import { reportQueryOptions } from "@/lib/analytics.functions";
import { GoToLogin } from "@/components/auth/go-to";
import { BackButton } from "@/components/nav/back-button";
import { currentStaffEmail } from "@/lib/session";
import { PLATFORM_META } from "@/lib/platform-meta";
import { trajectoryStatement } from "@/lib/growth";
import type { ClientReportPlatform } from "@/lib/report-types";
import { PlatformSwitch, ReportControls, ReportSwitch } from "@/components/report/report-chrome";
import { WorkflowSection } from "@/components/report/workflow-section";
import { ActivityHeartbeat } from "@/components/dashboard/activity-heartbeat";
import { NewVersionReload } from "@/components/dashboard/new-version-reload";
import { reportSearch, useLightPrint } from "@/lib/report-page";

export const Route = createFileRoute("/technical-report")({
  // Behind the same login as the dashboard. It was built as a shareable client
  // view, but it carries the client's data; a public share link can be added
  // back deliberately (a signed, expiring token) rather than left open.
  ssr: false,
  validateSearch: reportSearch,
  beforeLoad: async ({ location }) => ({
    staffEmail: await currentStaffEmail(),
    returnTo: location.href,
  }),
  loaderDeps: ({ search }) => ({
    period: search.period,
    from: search.from,
    to: search.to,
    month: search.month,
    week: search.week,
  }),
  component: ReportGate,
  loader: ({ context, deps }) =>
    context.staffEmail ? context.queryClient.ensureQueryData(reportQueryOptions(deps)) : null,
});

/**
 * Predicted vs actual.
 *
 * The section a client is most likely to read closely, so it is the one that
 * must not overstate. Until the niche graduates there is no numeric prediction
 * to score, and this says exactly that instead of dressing up the directional
 * hit rate as an accuracy percentage.
 */
function Accuracy({ report, periodName }: { report: ClientReportPlatform; periodName: string }) {
  const { calibration, calibrationAll, workflow } = report;
  const hasScored = calibration.scored > 0;
  // A period shows that period only (27 Nov 2026): scripts written in it,
  // the ones that went live in it, and those measured so far. "All time" in
  // the period choice gives the whole record.
  const inPeriod = calibrationAll !== null;
  const written = inPeriod && workflow ? workflow.current.scripts : calibration.made;
  const live = inPeriod && workflow ? workflow.current.published : null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">How our suggestions have performed</CardTitle>
        <CardDescription>
          Every idea we suggest is recorded before it is filmed, then checked against what the post
          actually did. Nothing here is an estimate.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <span className="block">
            <span className="block text-2xl font-bold tabular-nums">{written}</span>
            <span className="text-xs text-muted-foreground">
              {inPeriod ? `scripts written in ${periodName}` : "ideas suggested"}
            </span>
          </span>
          {live !== null ? (
            <span className="block">
              <span className="block text-2xl font-bold tabular-nums">{live}</span>
              <span className="text-xs text-muted-foreground">went live in {periodName}</span>
            </span>
          ) : null}
          <span className="block">
            <span className="block text-2xl font-bold tabular-nums">{calibration.scored}</span>
            <span className="text-xs text-muted-foreground">
              {inPeriod ? "of those measured so far" : "filmed and measured"}
            </span>
          </span>
          {calibration.calibrated ? (
            <span className="block">
              <span className="block text-2xl font-bold tabular-nums">
                {hasScored ? Math.round((calibration.insideRange / calibration.scored) * 100) : 0}%
              </span>
              <span className="text-xs text-muted-foreground">landed in predicted range</span>
            </span>
          ) : (
            <span className="block">
              <span className="block text-2xl font-bold tabular-nums">
                {hasScored ? `${calibration.directionalHits}/${calibration.scored}` : "—"}
              </span>
              <span className="text-xs text-muted-foreground">beat the account median</span>
            </span>
          )}
        </div>

        {inPeriod && live !== null && live > calibration.scored ? (
          <p className="text-sm leading-relaxed text-muted-foreground">
            A post is measured once it has had time to settle, so{" "}
            {live - calibration.scored === 1 ? "one post" : `${live - calibration.scored} posts`}{" "}
            from {periodName} {live - calibration.scored === 1 ? "is" : "are"} still waiting.
          </p>
        ) : null}

        {calibration.calibrated ? (
          inPeriod ? null : (
            <p className="text-sm leading-relaxed text-muted-foreground">{calibration.note}</p>
          )
        ) : (
          <div className="rounded-lg border border-dashed bg-muted/30 p-3">
            <p className="text-sm leading-relaxed">
              We do not yet publish numeric predictions for this account.
            </p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              A predicted figure is only worth showing once it has been checked against enough real
              results to know it holds. Until then we report what each content lane is measured to
              do, and nothing more.{inPeriod ? "" : ` ${calibration.note}`} Accuracy improves as we
              track more posts.
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * "Did our advice move the goal?" for a chosen period (27 Nov 2026): its own
 * weeks, counting the scripts that went live in each. A range under six
 * weeks cannot hold three weeks of each kind, so it says what happened and
 * what range would answer the question, instead of a comparison it cannot make.
 */
function goalInPeriod(report: ClientReportPlatform, periodName: string): string {
  const score = report.goalScore!;
  // Its own weeks already name what they cover ("In the 7 weeks containing…").
  if (score.comparable) return score.statement;
  const live = report.workflow?.current.published ?? 0;
  const moved = report.followersGained;
  const weeks = score.influencedWeeks + score.otherWeeks;
  return (
    `In ${periodName}, ${live === 1 ? "1 script" : `${live} scripts`} went live and followers ` +
    `moved ${moved >= 0 ? "+" : ""}${moved.toLocaleString("en-US")}` +
    (weeks
      ? ` (${score.influencedWeeks} week${score.influencedWeeks === 1 ? "" : "s"} with a script live, ${score.otherWeeks} without)`
      : "") +
    ". Whether the advice moved the goal needs at least 3 weeks of each, so a longer period, such as the last 90 days or All time, answers it."
  );
}

function PlatformSection({
  report,
  suggestions,
  periodName,
  previousName,
}: {
  report: ClientReportPlatform;
  /** False for a client from Studio: no suggestions of ours to score yet. */
  suggestions: boolean;
  /** "October", "the last 30 days" (27 Nov 2026). */
  periodName: string;
  /** "September", "the 30 days before"; null with nothing to compare. */
  previousName: string | null;
}) {
  const meta = PLATFORM_META[report.platform];
  const before = (lane: string) =>
    report.previousLanes?.find((entry) => entry.lane.toLowerCase() === lane.toLowerCase()) ?? null;
  const strongLanes = report.lanes
    .filter((lane) => !lane.directional && lane.medianVsMedian > 1)
    .sort((a, b) => b.medianVsMedian - a.medianVsMedian)
    .slice(0, 3);

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-baseline gap-3">
        <h2 className="text-lg font-bold tracking-tight">{meta.label}</h2>
        <span className="text-sm text-muted-foreground">@{report.handle}</span>
        <span className="text-xs text-muted-foreground">· {report.periodLabel}</span>
      </div>

      {report.workflow ? (
        <WorkflowSection
          workflow={report.workflow}
          platform={report.platform}
          periodName={periodName}
          previousName={previousName}
        />
      ) : null}

      {report.trajectory ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              {report.trajectory.trend === "declining"
                ? "Declining"
                : report.trajectory.trend === "slowing"
                  ? "Slowing"
                  : report.trajectory.trend === "accelerating"
                    ? "Accelerating"
                    : "Steady"}
            </CardTitle>
            <CardDescription>
              {/* Dips and plateaus are shown, not hidden — A.6. A report that
                  only ever reads "up" is not one a client can trust. */}
              {trajectoryStatement(report.trajectory)}
            </CardDescription>
          </CardHeader>
        </Card>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardContent className="pt-6">
            {/* A period's reading shows the count at the period's end (27 Nov
                2026): October's report says 10,871, not today's figure. */}
            <span className="block text-3xl font-bold tabular-nums">
              {compactNumber(
                report.trajectory?.period ? report.trajectory.currentValue : report.followers,
              )}
            </span>
            <span className="text-xs text-muted-foreground">
              {report.trajectory?.period ? `followers at the end of ${periodName}` : "followers"}
            </span>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <span className="flex items-baseline gap-1.5">
              <span className="text-3xl font-bold tabular-nums">
                {report.followersGained >= 0 ? "+" : ""}
                {compactNumber(report.followersGained)}
              </span>
              {report.followersGained > 0 ? (
                <TrendingUp className="size-4 text-emerald-600" aria-hidden />
              ) : null}
            </span>
            <span className="text-xs text-muted-foreground">
              {report.periodDays
                ? previousName
                  ? `followers in ${periodName}`
                  : `over ${report.periodDays} days tracked`
                : "no history yet"}
            </span>
            {previousName && report.previousFollowersGained !== null ? (
              <span className="block text-xs text-muted-foreground">
                {previousName}: {report.previousFollowersGained >= 0 ? "+" : ""}
                {compactNumber(report.previousFollowersGained)}
              </span>
            ) : null}
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <span className="block text-3xl font-bold tabular-nums">{report.postsTracked}</span>
            <span className="text-xs text-muted-foreground">
              posts analysed{previousName ? ` in ${periodName}` : ""}
            </span>
            {previousName && report.previousPostsTracked !== null ? (
              <span className="block text-xs text-muted-foreground">
                {previousName}: {report.previousPostsTracked}
              </span>
            ) : null}
          </CardContent>
        </Card>
      </div>

      {report.growth.length > 1 ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Follower growth</CardTitle>
            <CardDescription>One point per sync, oldest first, within the period.</CardDescription>
          </CardHeader>
          <CardContent>
            <GrowthChart points={report.growth} color={meta.color} eras={report.eras} />
          </CardContent>
        </Card>
      ) : null}

      {strongLanes.length ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">What is working</CardTitle>
            <CardDescription>
              Content lanes clearing this account&rsquo;s own median. Lanes with too few posts to be
              conclusive are left out.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2.5">
              {strongLanes.map((lane) => (
                <li key={lane.lane} className="flex flex-wrap items-baseline gap-2">
                  <span className="text-sm font-medium capitalize">{lane.lane}</span>
                  <Badge
                    variant="secondary"
                    className="bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                  >
                    {lane.medianVsMedian.toFixed(1)}× median
                  </Badge>
                  <span className="text-xs text-muted-foreground">
                    {lane.postCount} post{lane.postCount === 1 ? "" : "s"}
                    {previousName && before(lane.lane)
                      ? ` · ${previousName}: ${before(lane.lane)!.medianVsMedian.toFixed(1)}× on ${before(lane.lane)!.postCount}`
                      : ""}
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}

      {report.topPosts.length ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Best performing posts</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="divide-y">
              {report.topPosts.map((post) => (
                <li key={post.postId} className="flex items-baseline gap-3 py-2.5 first:pt-0">
                  <span className="min-w-0 flex-1 truncate text-sm">
                    {post.caption.slice(0, 90) || "(no caption)"}
                  </span>
                  {/* Which figure it is, said beside it (27 Nov 2026): reach where
                      Instagram measured it, then views, then likes. */}
                  <span className="shrink-0 text-sm tabular-nums">
                    <span className="font-semibold">
                      {compactNumber(
                        post.insight?.reach || post.insight?.views || post.views || post.likes,
                      )}
                    </span>{" "}
                    <span className="text-xs text-muted-foreground">
                      {post.insight?.reach
                        ? "reached"
                        : post.insight?.views || post.views
                          ? "views"
                          : "likes"}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}

      {report.goalScore ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Did our advice move the goal?</CardTitle>
            <CardDescription>
              The question the engagement is judged on — not whether a single post did well, but
              whether the metric that matters moved in the weeks we influenced.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {report.goalScore.comparable ? (
              <div className="grid grid-cols-2 gap-4">
                <span className="block">
                  <span className="block text-2xl font-bold tabular-nums">
                    {(report.goalScore.ratePerWeekInfluenced ?? 0) >= 0 ? "+" : ""}
                    {report.goalScore.ratePerWeekInfluenced}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    a week, in the {report.goalScore.influencedWeeks} weeks we influenced
                  </span>
                </span>
                <span className="block">
                  <span className="block text-2xl font-bold tabular-nums">
                    {(report.goalScore.ratePerWeekOther ?? 0) >= 0 ? "+" : ""}
                    {report.goalScore.ratePerWeekOther}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    a week, across the other {report.goalScore.otherWeeks}
                  </span>
                </span>
              </div>
            ) : null}
            {/* The caveat travels with the number, never as a footnote
                elsewhere — this is a correlation and must always read as one. */}
            <p className="text-sm leading-relaxed text-muted-foreground">
              {report.goalScoreAll ? goalInPeriod(report, periodName) : report.goalScore.statement}
            </p>
          </CardContent>
        </Card>
      ) : null}

      {suggestions ? <Accuracy report={report} periodName={periodName} /> : null}
    </section>
  );
}

function ReportGate() {
  const { staffEmail, returnTo } = Route.useRouteContext();
  if (!staffEmail) return <GoToLogin returnTo={returnTo} />;
  return (
    <>
      <ActivityHeartbeat />
      <NewVersionReload />
      <ReportPage />
    </>
  );
}

function ReportPage() {
  // Suspense, not useQuery: a plain useQuery returns undefined on the server's
  // first pass, so SSR would render the empty state while the client rendered
  // the report — the two disagree and hydration fails.
  const search = Route.useSearch();
  const { period, from, to, month, week } = search;
  const navigate = useNavigate({ from: "/technical-report" });
  const { data } = useSuspenseQuery(reportQueryOptions({ period, from, to, month, week }));
  useLightPrint();

  // Admins only (27 Nov 2026). Anyone else lands on the Performance report;
  // the server does not send them this report's figures in any case.
  if (!data.admin) {
    return (
      <Navigate
        to="/report"
        search={{
          period,
          ...(from ? { from } : {}),
          ...(to ? { to } : {}),
          ...(month ? { month } : {}),
          ...(week ? { week } : {}),
        }}
        replace
      />
    );
  }

  if (!data.platforms.length) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-16">
        <p className="text-sm text-muted-foreground">
          No synced data yet — this report fills in once the first sync has run.
        </p>
      </main>
    );
  }

  const chosen =
    data.platforms.find((entry) => entry.platform === search.platform) ?? data.platforms[0] ?? null;

  return (
    <main data-report className="mx-auto max-w-3xl space-y-10 px-4 py-10 sm:py-16 print:py-0">
      <header className="space-y-2">
        {/* This is the shareable artifact — the one screen that leaves the
            agency — so it is the one that has to be unmistakably ours. */}
        <BackButton fallback="/" label="Back to dashboard" />
        <Wordmark className="mb-5 h-7" />
        <ReportSwitch current="technical" search={{ period, from, to, month, week }} />
        <ReportControls
          search={{ period, from, to, month, week }}
          periodLabel={data.periodLabel}
          onChoose={(next) =>
            void navigate({
              search: { ...next, ...(search.platform ? { platform: search.platform } : {}) },
            })
          }
        />
        {data.platforms.length > 1 && chosen ? (
          <PlatformSwitch
            platforms={data.platforms}
            current={chosen.platform}
            onChoose={(platform) =>
              void navigate({ search: { ...search, platform }, replace: true })
            }
          />
        ) : null}
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
          Technical performance report
        </h1>
        <p className="text-sm text-muted-foreground print:hidden">
          For the team: how the numbers are worked out and how our advice has held up. Send the
          client the Performance report.
        </p>
        <p className="text-sm font-medium">
          {data.periodLabel}
          {data.previousLabel ? ` · Compared with ${data.previousLabel}` : ""}
        </p>
        {data.goal ? (
          <p className="text-sm font-medium">
            Goal: {data.goal.label}
            <span className="font-normal text-muted-foreground">
              {" "}
              — judged on {data.goal.primaryMetric.replace(/_/g, " ")}
            </span>
          </p>
        ) : null}
        <p className="text-sm text-muted-foreground">
          {chosen ? `${chosen.displayName} (@${chosen.handle})` : ""} — generated{" "}
          {dateTime(data.generatedAt)}
          {data.benchmarkedAgainst
            ? `, benchmarked against ${data.benchmarkedAgainst} accounts in the same field`
            : ""}
          .
        </p>
      </header>

      {/* One account at a time (27 Nov 2026): Instagram and LinkedIn are
          separate reports here too, chosen with the switch above. */}
      {chosen ? (
        <PlatformSection
          key={chosen.platform}
          report={chosen}
          suggestions={data.suggestions}
          periodName={data.periodName}
          previousName={data.previousName}
        />
      ) : null}

      <footer className="border-t pt-6">
        <p className="text-xs leading-relaxed text-muted-foreground">
          Every figure here is measured, not estimated. Follower counts and post performance come
          from the platforms themselves; lane comparisons are each account&rsquo;s own median, so
          they are unaffected by audience size.
        </p>
      </footer>
    </main>
  );
}
