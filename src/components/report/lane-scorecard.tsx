// The content-lane tabs of Instagram's monthly and weekly reports (8 Dec
// 2026), laid out like the agency's "Reels Performance" deck: the lanes in
// each period, a chart per metric, the best lane on each metric, the lane
// scorecard, the scorecard out of 10 and its detail, the top reels on each
// metric, and the plan for the next month or week.
//
// Every figure comes from lib/lane-scorecard.ts. On paper every tab prints,
// and every metric switch shows all its metrics.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Loader2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, XAxis, YAxis } from "recharts";

import { Button } from "@/components/ui/button";
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { SectionCard, TableWrap, td, th } from "@/components/report/report-parts";
import {
  LANE_METRICS,
  METRIC_LABEL,
  scoreNow,
  targetsFor,
  type LaneMetric,
  type LaneRow,
  type LaneScorecard,
} from "@/lib/lane-scorecard";
import { num } from "@/lib/monthly-review";
import { dateTime, shortDate } from "@/lib/format";
import { reportPlanQueryOptions, saveReportPlan } from "@/lib/report-plan.functions";
import type { PlanRow } from "@/lib/report-plan";
import type { ClientReportPlatform } from "@/lib/report-types";
import { cn } from "@/lib/utils";

type Card = NonNullable<ClientReportPlatform["laneCard"]>;

/** "Marketing stunts" → "Marketing Stunts"; "other" → "Other". */
const laneName = (lane: string) =>
  lane
    .trim()
    .split(/\s+/)
    .map((word) => (word.length > 2 ? word[0]!.toUpperCase() + word.slice(1) : word))
    .join(" ")
    .replace(/^./, (c) => c.toUpperCase());

const UNIT: Record<LaneMetric, string> = {
  reach: "Reach",
  views: "Views",
  watch: "Watch (s)",
  saves: "Saves",
  engagement: "Eng. %",
};

function formatMetric(metric: LaneMetric, value: number | null): string {
  if (value === null) return "—";
  if (metric === "engagement") return `${(value * 100).toFixed(1)}%`;
  if (metric === "watch") return value.toFixed(1);
  return num(value);
}

const score = (value: number | null) => (value === null ? "—" : value.toFixed(1));
const plural = (count: number, one: string) => `${count} ${count === 1 ? one : `${one}s`}`;

/** A score out of 10, coloured: strong, middling, weak. */
function ScoreBadge({ value }: { value: number | null }) {
  if (value === null) return <span className="text-muted-foreground">—</span>;
  return (
    <span
      className={cn(
        "inline-flex whitespace-nowrap rounded-md px-1.5 py-0.5 text-[13px] font-semibold tabular-nums",
        value >= 7
          ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"
          : value >= 4
            ? "bg-secondary text-foreground"
            : "bg-amber-500/15 text-amber-700 dark:text-amber-400",
      )}
    >
      {value.toFixed(1)} / 10
    </span>
  );
}

/** A row of buttons on screen; on paper every option prints, so the switch hides. */
function MetricSwitch<T extends string>({
  options,
  value,
  onChange,
}: {
  options: Array<{ value: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div role="tablist" className="flex flex-wrap gap-1.5 print:hidden">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="tab"
          aria-selected={option.value === value}
          onClick={() => onChange(option.value)}
          className={cn(
            "h-10 rounded-md border px-3 text-sm font-medium transition-colors",
            option.value === value
              ? "border-foreground/20 bg-secondary text-foreground"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Lanes
// ---------------------------------------------------------------------------

function Totals({ card }: { card: Card }) {
  const rows: Array<{ label: string; value: (index: number) => string }> = [
    { label: "Reels", value: (i) => num(card.totals[i]!.reels) },
    { label: "Total views", value: (i) => num(card.totals[i]!.views) },
    {
      label: "Total saves",
      value: (i) => (card.totals[i]!.saves === null ? "—" : num(card.totals[i]!.saves!)),
    },
    {
      label: "Average watch time (s)",
      value: (i) => formatMetric("watch", card.totals[i]!.averageWatch),
    },
    {
      label: "Engagement %",
      value: (i) => formatMetric("engagement", card.totals[i]!.engagement),
    },
  ];
  return (
    <SectionCard
      title={`Reels, ${card.unit} by ${card.unit}`}
      info="Every Reel posted in the period, pinned ones left out. Engagement % is likes, comments and shares divided by views."
    >
      <TableWrap wide={false}>
        <thead>
          <tr>
            <th className={th}>Metric</th>
            {card.columns.map((column) => (
              <th key={column.key} className={th}>
                {column.short}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label}>
              <td className={cn(td, "font-medium")}>{row.label}</td>
              {card.columns.map((column, index) => (
                <td key={column.key} className={td}>
                  {row.value(index)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </TableWrap>
    </SectionCard>
  );
}

function PeriodLanes({ card, index }: { card: Card; index: number }) {
  const column = card.columns[index]!;
  const totals = card.totals[index]!;
  const rows = card.lanes.filter((lane) => lane.cells[index]);
  if (!rows.length) return null;
  return (
    <SectionCard
      title={`${column.name}: the lanes`}
      description={`${plural(totals.reels, "Reel")}, ${num(totals.views)} views${totals.saves !== null ? `, ${num(totals.saves)} saves` : ""}${totals.engagement !== null ? `, ${formatMetric("engagement", totals.engagement)} engagement` : ""}. Reach, views, watch time and saves are the lane's typical (middle) Reel.`}
    >
      <TableWrap>
        <thead>
          <tr>
            <th className={th}>Lane</th>
            <th className={th}>Reels</th>
            {LANE_METRICS.map((metric) => (
              <th key={metric} className={th}>
                {UNIT[metric]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((lane) => {
            const cell = lane.cells[index]!;
            return (
              <tr key={lane.lane}>
                <td className={cn(td, "font-medium")}>{laneName(lane.lane)}</td>
                <td className={td}>{cell.reels}</td>
                {LANE_METRICS.map((metric) => {
                  const best = card.best[metric][index];
                  const top = best?.lane === lane.lane;
                  return (
                    <td key={metric} className={cn(td, top && "font-semibold text-foreground")}>
                      {formatMetric(metric, cell.values[metric])}
                      {top ? <span className="sr-only"> (best lane)</span> : null}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </TableWrap>
      <p className="mt-3 text-[12px] text-muted-foreground">Bold: the best lane on that metric.</p>
    </SectionCard>
  );
}

// Three shades of one colour: the oldest period lightest, the latest darkest.
const SHADES = [0.25, 0.55, 1];

function MetricChart({ card, metric }: { card: Card; metric: LaneMetric }) {
  const data = card.lanes.map((lane) => ({
    lane: laneName(lane.lane),
    ...Object.fromEntries(
      card.columns.map((column, index) => {
        const value = lane.cells[index]?.values[metric] ?? null;
        return [column.key, value === null ? null : metric === "engagement" ? value * 100 : value];
      }),
    ),
  }));
  const config: ChartConfig = Object.fromEntries(
    card.columns.map((column, index) => [
      column.key,
      {
        label: column.short,
        color: `color-mix(in oklab, var(--chart-1) ${(SHADES[index] ?? 1) * 100}%, var(--background))`,
      },
    ]),
  );
  const format = (value: number) =>
    metric === "engagement"
      ? `${value.toFixed(1)}%`
      : metric === "watch"
        ? `${value.toFixed(1)} s`
        : num(value);
  return (
    <ChartContainer
      config={config}
      className="aspect-auto h-[260px] w-full"
      aria-label={`${METRIC_LABEL[metric]} by lane`}
    >
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} />
          <XAxis
            dataKey="lane"
            tickLine={false}
            axisLine={false}
            interval={0}
            tick={{ fontSize: 11 }}
            tickFormatter={(value: string) =>
              value.length > 14 ? `${value.slice(0, 13)}…` : value
            }
          />
          <YAxis
            tickLine={false}
            axisLine={false}
            width={44}
            tick={{ fontSize: 11 }}
            tickFormatter={(value: number) => format(value)}
          />
          <ChartTooltip
            content={
              <ChartTooltipContent
                formatter={(value, name) => (
                  <span className="flex w-full justify-between gap-3">
                    <span className="text-muted-foreground">
                      {config[String(name)]?.label ?? String(name)}
                    </span>
                    <span className="font-medium tabular-nums">{format(Number(value))}</span>
                  </span>
                )}
              />
            }
          />
          <ChartLegend content={<ChartLegendContent />} />
          {card.columns.map((column) => (
            <Bar
              key={column.key}
              dataKey={column.key}
              fill={`var(--color-${column.key})`}
              radius={[3, 3, 0, 0]}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </ChartContainer>
  );
}

const CHART_TITLE: Record<LaneMetric, string> = {
  reach: "Reach: the typical Reel's accounts reached, by lane",
  views: "Views: the typical Reel's views, by lane",
  watch: "Watch time: the typical Reel's average watch, in seconds",
  saves: "Saves: the typical Reel's saves, by lane",
  engagement: "Engagement %: likes, comments and shares per view, by lane",
};

function Charts({ card }: { card: Card }) {
  const [metric, setMetric] = useState<LaneMetric>("reach");
  return (
    <SectionCard
      title="Each metric, lane by lane"
      description={`Bars by lane; within each lane, ${card.columns.map((c) => c.short).join(", ")} from lightest to darkest.`}
    >
      <MetricSwitch
        options={LANE_METRICS.map((value) => ({ value, label: METRIC_LABEL[value] }))}
        value={metric}
        onChange={setMetric}
      />
      {LANE_METRICS.map((option) => (
        <div
          key={option}
          className={cn("mt-4", option === metric ? "block" : "hidden print:block")}
        >
          <p className="mb-2 text-[13px] font-medium">{CHART_TITLE[option]}</p>
          <MetricChart card={card} metric={option} />
        </div>
      ))}
    </SectionCard>
  );
}

function BestLanes({ card }: { card: Card }) {
  return (
    <SectionCard
      title={`Best lane on each metric, by ${card.unit}`}
      description="A lane with one or two Reels can win a metric on a single post; read those with the Reel count in mind."
    >
      <TableWrap>
        <thead>
          <tr>
            <th className={th}>Metric</th>
            {card.columns.map((column) => (
              <th key={column.key} className={th}>
                {column.short}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {LANE_METRICS.map((metric) => (
            <tr key={metric}>
              <td className={cn(td, "font-medium")}>{UNIT[metric]}</td>
              {card.best[metric].map((best, index) => (
                <td key={card.columns[index]!.key} className={td}>
                  {best ? (
                    <>
                      <span className="font-medium">{laneName(best.lane)}</span>
                      <span className="block text-[12px] text-muted-foreground">
                        {formatMetric(metric, best.value)} ({plural(best.reels, "Reel")})
                      </span>
                    </>
                  ) : (
                    "—"
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </TableWrap>
    </SectionCard>
  );
}

export function LanesPanel({ card }: { card: Card }) {
  return (
    <>
      <Totals card={card} />
      {card.columns.map((column, index) => (
        <PeriodLanes key={column.key} card={card} index={index} />
      ))}
      <Charts card={card} />
      <BestLanes card={card} />
      {card.unlabelled ? (
        <p className="text-[13px] text-muted-foreground">
          {plural(card.unlabelled, "Reel")} with no lane yet {card.unlabelled === 1 ? "is" : "are"}{" "}
          counted in the totals but not in any lane.
        </p>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------------------
// Scorecard
// ---------------------------------------------------------------------------

/** What a lane is good for, in words. */
function roleOf(lane: LaneRow): string {
  const words: Record<LaneMetric, string> = {
    reach: "reach",
    views: "views",
    watch: "watch time",
    saves: "saves",
    engagement: "engagement",
  };
  const role = lane.strengths.length
    ? `${lane.strengths.map((metric) => words[metric]).join(" and ")} lane`.replace(/^./, (c) =>
        c.toUpperCase(),
      )
    : "Not leading on any metric yet";
  return lane.indicative ? `${role}; 1 to 2 Reels a period, indicative only` : role;
}

function LaneRoles({ card }: { card: Card }) {
  const metrics: LaneMetric[] = ["reach", "watch", "saves", "engagement"];
  return (
    <SectionCard
      title="Lane scorecard: what each lane is good for"
      description={`Under each lane, what it is good for. Each cell reads ${card.columns.map((c) => c.short).join(" → ")}.`}
    >
      <TableWrap>
        <thead>
          <tr>
            <th className={th}>Lane</th>
            {metrics.map((metric) => (
              <th key={metric} className={th}>
                {METRIC_LABEL[metric]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {card.lanes.map((lane) => (
            <tr key={lane.lane}>
              <td className={cn(td, "min-w-[10rem] font-medium")}>
                {laneName(lane.lane)}
                <span className="mt-0.5 block text-[12px] font-normal text-muted-foreground">
                  {roleOf(lane)}
                </span>
              </td>
              {metrics.map((metric) => (
                <td key={metric} className={cn(td, "whitespace-nowrap text-[13px]")}>
                  {lane.cells
                    .map((cell) => (cell ? formatMetric(metric, cell.values[metric]) : "—"))
                    .join(" → ")}
                  {metric === "watch" ? " s" : ""}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </TableWrap>
    </SectionCard>
  );
}

function OutOfTen({ card }: { card: Card }) {
  return (
    <SectionCard
      title={`Scorecard out of 10: the ${card.columns.length} ${card.unit}s by lane and metric`}
      info="10 is the best lane on that metric in that period: a lane's figure divided by the best lane's, times 10. A lane's score is the average of the periods it posted in; Overall is the average of its five scores."
      description={`Under each score: the ${card.unit}ly scores, ${card.columns.map((c) => c.short).join(" · ")}.`}
    >
      <TableWrap>
        <thead>
          <tr>
            <th className={th}>Lane</th>
            {LANE_METRICS.map((metric) => (
              <th key={metric} className={th}>
                {METRIC_LABEL[metric]}
              </th>
            ))}
            <th className={th}>Overall</th>
          </tr>
        </thead>
        <tbody>
          {card.lanes.map((lane) => (
            <tr key={lane.lane}>
              <td className={cn(td, "font-medium")}>
                {laneName(lane.lane)}
                {lane.indicative ? (
                  <span className="block text-[12px] font-normal text-muted-foreground">
                    Indicative: few Reels
                  </span>
                ) : null}
              </td>
              {LANE_METRICS.map((metric) => (
                <td key={metric} className={td}>
                  <ScoreBadge value={lane.metricScores[metric]} />
                  <span className="mt-0.5 block whitespace-nowrap text-[11px] text-muted-foreground">
                    {lane.cells.map((cell) => score(cell?.scores[metric] ?? null)).join(" · ")}
                  </span>
                </td>
              ))}
              <td className={td}>
                <ScoreBadge value={lane.overall} />
              </td>
            </tr>
          ))}
        </tbody>
      </TableWrap>
    </SectionCard>
  );
}

function Detailed({ card }: { card: Card }) {
  return (
    <SectionCard
      title={`Detailed scorecard: each lane, ${card.unit} by ${card.unit}`}
      description="Each cell: the figure, and its score out of 10 for that period in brackets."
    >
      <TableWrap>
        <thead>
          <tr>
            <th className={th}>Lane</th>
            <th className={th}>{card.unit === "month" ? "Month" : "Week"}</th>
            <th className={th}>Reels</th>
            {LANE_METRICS.map((metric) => (
              <th key={metric} className={th}>
                {UNIT[metric]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {card.lanes.flatMap((lane) =>
            card.columns.map((column, index) => {
              const cell = lane.cells[index];
              return (
                <tr key={`${lane.lane}-${column.key}`}>
                  <td className={cn(td, "font-medium", index > 0 && "text-transparent")}>
                    {index === 0 ? laneName(lane.lane) : <span aria-hidden>·</span>}
                  </td>
                  <td className={td}>{column.short}</td>
                  <td className={td}>{cell ? cell.reels : 0}</td>
                  {LANE_METRICS.map((metric) => (
                    <td key={metric} className={cn(td, "whitespace-nowrap")}>
                      {cell ? (
                        <>
                          {formatMetric(metric, cell.values[metric])}{" "}
                          <span className="text-[12px] text-muted-foreground">
                            ({score(cell.scores[metric])})
                          </span>
                        </>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                  ))}
                </tr>
              );
            }),
          )}
        </tbody>
      </TableWrap>
    </SectionCard>
  );
}

export function ScorecardPanel({ card }: { card: Card }) {
  return (
    <>
      <LaneRoles card={card} />
      <OutOfTen card={card} />
      <Detailed card={card} />
    </>
  );
}

// ---------------------------------------------------------------------------
// Top reels
// ---------------------------------------------------------------------------

const TOP_TITLE: Record<LaneMetric, string> = {
  views: "Top Reels by views",
  reach: "Top Reels by reach",
  saves: "Top Reels by saves",
  engagement: "Top Reels by engagement %",
  watch: "Top Reels by watch time",
};
const TOP_NOTE: Partial<Record<LaneMetric, string>> = {
  engagement:
    "Engagement % = (likes + comments + shares) ÷ views. Small Reels can post high rates, so check the views too.",
  watch: "Instagram's average watch per Reel, in seconds. Longer Reels score higher in seconds.",
};
const TOP_ORDER: LaneMetric[] = ["views", "reach", "saves", "engagement", "watch"];

function TopTable({ card, metric }: { card: Card; metric: LaneMetric }) {
  const shown: LaneMetric[] = ["views", "reach", "watch", "saves", "engagement"];
  return (
    <SectionCard title={`${TOP_TITLE[metric]}, by ${card.unit}`} description={TOP_NOTE[metric]}>
      <TableWrap>
        <thead>
          <tr>
            <th className={th}>{card.unit === "month" ? "Month" : "Week"}</th>
            <th className={th}>Reel</th>
            <th className={th}>Lane</th>
            {shown.map((option) => (
              <th key={option} className={cn(th, option === metric && "text-foreground")}>
                {UNIT[option]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {card.columns.flatMap((column, index) => {
            const reels = card.top[metric][index] ?? [];
            if (!reels.length)
              return [
                <tr key={column.key}>
                  <td className={cn(td, "font-medium")}>{column.short}</td>
                  <td className={cn(td, "text-muted-foreground")} colSpan={7}>
                    No Reels with this figure.
                  </td>
                </tr>,
              ];
            return reels.map((reel, position) => (
              <tr key={`${column.key}-${reel.postId}`}>
                <td className={cn(td, "font-medium")}>{position === 0 ? column.short : ""}</td>
                <td className={cn(td, "min-w-[12rem]")}>
                  <span className="line-clamp-2">{reel.title}</span>
                  <span className="flex items-center gap-2 text-[12px] text-muted-foreground">
                    {shortDate(reel.publishedAt)}
                    {reel.url ? (
                      <a
                        href={reel.url}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="inline-flex items-center gap-0.5 underline-offset-2 hover:underline print:hidden"
                      >
                        Open
                        <ExternalLink className="size-3" aria-hidden />
                      </a>
                    ) : null}
                  </span>
                </td>
                <td className={cn(td, "text-[13px]")}>{laneName(reel.lane)}</td>
                {shown.map((option) => (
                  <td key={option} className={cn(td, option === metric && "font-semibold")}>
                    {formatMetric(option, reel.values[option])}
                  </td>
                ))}
              </tr>
            ));
          })}
        </tbody>
      </TableWrap>
    </SectionCard>
  );
}

export function TopReelsPanel({ card }: { card: Card }) {
  const [metric, setMetric] = useState<LaneMetric>("views");
  return (
    <>
      <MetricSwitch
        options={TOP_ORDER.map((value) => ({
          value,
          label: value === "engagement" ? "Engagement %" : METRIC_LABEL[value],
        }))}
        value={metric}
        onChange={setMetric}
      />
      {TOP_ORDER.map((option) => (
        <div key={option} className={option === metric ? "block" : "hidden print:block"}>
          <TopTable card={card} metric={option} />
        </div>
      ))}
    </>
  );
}

// ---------------------------------------------------------------------------
// Plan
// ---------------------------------------------------------------------------

const PLAN_METRICS: LaneMetric[] = ["reach", "views", "watch", "saves", "engagement"];

/** The system's plan for a lane, worked out from the data (lib/lane-scorecard.ts). */
function systemRow(draft: Card["plan"][number]): PlanRow {
  return {
    lane: draft.lane,
    reels: draft.reels,
    metrics: draft.metrics,
    target: draft.metrics
      .map((metric) => draft.targets[metric])
      .filter(Boolean)
      .join(". "),
    change: draft.actions.map((line) => `• ${line}`).join("\n"),
  };
}

/** The plan as it starts: what the team saved, else the system's plan. */
function draftRows(card: Card, saved: PlanRow[]): PlanRow[] {
  const byLane = new Map(saved.map((row) => [row.lane.toLowerCase(), row]));
  return card.plan.map((draft) => byLane.get(draft.lane.toLowerCase()) ?? systemRow(draft));
}

export function PlanPanel({ card }: { card: Card }) {
  const queryClient = useQueryClient();
  const options = reportPlanQueryOptions(card.planFor.key);
  const { data, isLoading, error } = useQuery(options);
  const [rows, setRows] = useState<PlanRow[]>([]);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (data && !dirty) setRows(draftRows(card, data.rows));
  }, [data, card, dirty]);
  const lanes = useMemo(() => new Map(card.lanes.map((lane) => [lane.lane, lane])), [card]);
  const save = useMutation({
    mutationFn: () =>
      saveReportPlan({
        data: {
          platform: "instagram",
          periodKey: card.planFor.key,
          rows: rows.map((row) => ({
            ...row,
            metrics: row.metrics.filter((metric): metric is LaneMetric =>
              (PLAN_METRICS as string[]).includes(metric),
            ),
          })),
        },
      }),
    onSuccess: async () => {
      setDirty(false);
      await queryClient.invalidateQueries({ queryKey: options.queryKey });
    },
  });

  const update = (index: number, patch: Partial<PlanRow>) => {
    setDirty(true);
    setRows((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  };
  const toggle = (index: number, metric: LaneMetric) => {
    const row = rows[index]!;
    const metrics = row.metrics.includes(metric)
      ? row.metrics.filter((value) => value !== metric)
      : PLAN_METRICS.filter((value) => value === metric || row.metrics.includes(value));
    update(index, { metrics });
  };
  const totalReels = rows.reduce((sum, row) => sum + (row.reels ?? 0), 0);
  const title =
    card.unit === "month"
      ? `${card.planFor.name} plan`
      : `Plan for next week (${card.planFor.name})`;

  if (isLoading)
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" aria-hidden />
        Loading the plan…
      </p>
    );
  if (error)
    return (
      <p className="text-sm text-destructive">
        {error instanceof Error ? error.message : "Could not load the plan."}
      </p>
    );

  return (
    <SectionCard
      title={
        totalReels ? `${title}: ${plural(totalReels, "Reel")}, each tied to a metric target` : title
      }
      description={`Worked out from the data: Reels from the account's usual ${card.unit} shared by each lane's output and score, the metrics it leads on, targets from its best ${card.unit}, and what to change from its own Reels. The team can edit any of it.`}
    >
      {!data?.ready ? (
        <p className="mb-3 rounded-md border border-dashed p-3 text-[13px] text-muted-foreground print:hidden">
          To save changes to this plan, run migration 0045_report_plans.sql in Supabase.
        </p>
      ) : null}
      <ul className="space-y-3">
        {rows.map((row, index) => {
          const lane = lanes.get(row.lane);
          const metrics = row.metrics as LaneMetric[];
          const now = lane ? scoreNow(lane, metrics) : null;
          const suggested = Object.values(lane ? targetsFor(lane, metrics) : {}).join(". ");
          const label = laneName(row.lane);
          return (
            <li key={row.lane} className="rounded-lg border p-3 print:break-inside-avoid">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <p className="font-semibold">
                  {label}{" "}
                  <span className="text-[13px] font-normal text-muted-foreground">
                    overall {score(lane?.overall ?? null)}/10
                  </span>
                </p>
                <p className="text-[13px] text-muted-foreground">
                  Score now on these metrics:{" "}
                  <span className="font-semibold text-foreground tabular-nums">
                    {now === null ? "—" : `${now.toFixed(1)} avg`}
                  </span>
                </p>
              </div>

              <div className="mt-3 grid gap-3 sm:grid-cols-[6rem_1fr]">
                <label className="block space-y-1">
                  <span className="text-[12px] font-medium text-muted-foreground">Reels</span>
                  <Input
                    type="number"
                    min={0}
                    max={100}
                    inputMode="numeric"
                    aria-label={`Reels planned for ${label}`}
                    className="h-10 w-20 print:hidden"
                    value={row.reels ?? ""}
                    onChange={(event) =>
                      update(index, {
                        reels: event.target.value === "" ? null : Number(event.target.value),
                      })
                    }
                  />
                  <span className="hidden text-sm print:block">{row.reels ?? "—"}</span>
                </label>
                <div className="space-y-1">
                  <span className="block text-[12px] font-medium text-muted-foreground">
                    Metric to grow
                  </span>
                  <div className="flex flex-wrap gap-1.5 print:hidden">
                    {PLAN_METRICS.map((metric) => {
                      const on = metrics.includes(metric);
                      return (
                        <button
                          key={metric}
                          type="button"
                          aria-pressed={on}
                          onClick={() => toggle(index, metric)}
                          className={cn(
                            "h-9 rounded-full border px-3 text-[13px] font-medium",
                            on
                              ? "border-foreground/25 bg-secondary text-foreground"
                              : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {METRIC_LABEL[metric]}
                        </button>
                      );
                    })}
                  </div>
                  <span className="hidden text-sm print:block">
                    {metrics.map((metric) => METRIC_LABEL[metric]).join(" and ") || "—"}
                  </span>
                </div>
              </div>

              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="text-[12px] font-medium text-muted-foreground">
                    Target for {card.planFor.name}
                  </span>
                  <Textarea
                    rows={2}
                    aria-label={`Target for ${label}`}
                    className="min-h-[4.5rem] text-[13px] print:hidden"
                    placeholder={suggested}
                    value={row.target}
                    onChange={(event) => update(index, { target: event.target.value })}
                  />
                  {suggested ? (
                    <span className="block text-[12px] text-muted-foreground print:hidden">
                      Suggested from the lane&rsquo;s best {card.unit}: {suggested}
                    </span>
                  ) : null}
                  <span className="hidden whitespace-pre-line text-sm print:block">
                    {row.target || "—"}
                  </span>
                </label>
                <label className="block space-y-1">
                  <span className="text-[12px] font-medium text-muted-foreground">
                    What to change
                  </span>
                  <Textarea
                    rows={5}
                    aria-label={`What to change for ${label}`}
                    className="min-h-[7.5rem] text-[13px] print:hidden"
                    placeholder="What the team will do differently"
                    value={row.change}
                    onChange={(event) => update(index, { change: event.target.value })}
                  />
                  <span className="hidden whitespace-pre-line text-sm print:block">
                    {row.change || "—"}
                  </span>
                </label>
              </div>
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-[13px] text-muted-foreground">
        Review on {card.planFor.reviewOn} against the same five metrics.
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-3 print:hidden">
        <Button
          className="h-11"
          disabled={!data?.ready || save.isPending || !dirty}
          onClick={() => save.mutate()}
        >
          {save.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
          Save plan
        </Button>
        <Button
          variant="outline"
          className="h-11"
          disabled={rows.every((row, index) => {
            const system = systemRow(card.plan[index]!);
            return JSON.stringify(row) === JSON.stringify(system);
          })}
          onClick={() => {
            setDirty(true);
            setRows(card.plan.map(systemRow));
          }}
        >
          Use the system&rsquo;s plan
        </Button>
        {save.error ? (
          <span className="text-[13px] text-destructive">
            {save.error instanceof Error ? save.error.message : "Could not save the plan."}
          </span>
        ) : data?.updatedAt && !dirty ? (
          <span className="text-[13px] text-muted-foreground">
            Saved{data.updatedBy ? ` by ${data.updatedBy}` : ""} on {dateTime(data.updatedAt)}.
          </span>
        ) : dirty ? (
          <span className="text-[13px] text-muted-foreground">Unsaved changes.</span>
        ) : null}
      </div>
    </SectionCard>
  );
}
