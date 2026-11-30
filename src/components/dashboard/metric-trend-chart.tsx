// The chart under an account's Summary cards (18 Nov 2026): clicking a card
// (typical views, engagement rate, posts a week) shows that figure over the
// period, one point per post or per week, with the card's own number drawn as
// a dashed line so the points read against it. Followers keep GrowthChart.
// A line like the followers chart since 30 Nov 2026 (bars before); clicking a
// point still opens the post.
import { useId } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  XAxis,
  YAxis,
} from "recharts";

import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { shortDate } from "@/lib/format";

export interface TrendRow {
  date: string;
  value: number;
  /** Shown in the tooltip: a post's opening words, or "Week of 21 Oct". */
  label: string;
  url?: string | null;
}

export function MetricTrendChart({
  rows,
  color,
  name,
  format,
  reference,
}: {
  rows: TrendRow[];
  color: string;
  /** What a point is, for the tooltip and screen readers: "Views". */
  name: string;
  format: (value: number) => string;
  /** The card's own figure, drawn as a dashed line. */
  reference?: { value: number; label: string } | undefined;
}) {
  const fillId = `trend-fill-${useId().replace(/:/g, "")}`;
  if (!rows.length) {
    return (
      <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
        No posts in this period.
      </div>
    );
  }
  const config: ChartConfig = { value: { label: name, color } };
  const openable = rows.some((row) => row.url);
  // Clicking anywhere over a point opens the post it stands for.
  const openPost = (state: unknown) => {
    const row = (state as { activePayload?: Array<{ payload?: TrendRow }> } | null)
      ?.activePayload?.[0]?.payload;
    if (row?.url) window.open(row.url, "_blank", "noopener,noreferrer");
  };

  return (
    <ChartContainer config={config} className="aspect-auto h-[240px] w-full" aria-label={name}>
      <ResponsiveContainer>
        <AreaChart
          data={rows}
          margin={{ top: 8, right: 12, bottom: 0, left: 4 }}
          onClick={openPost}
          className={openable ? "cursor-pointer" : ""}
        >
          <defs>
            <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.3} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} strokeDasharray="3 3" />
          <XAxis
            dataKey="date"
            tickLine={false}
            axisLine={false}
            tickMargin={10}
            minTickGap={24}
            tickFormatter={shortDate}
          />
          <YAxis
            tickLine={false}
            axisLine={false}
            width={56}
            tickFormatter={(value: number) => format(value)}
          />
          <ChartTooltip
            content={
              <ChartTooltipContent
                labelFormatter={(_value, payload) =>
                  (payload?.[0]?.payload as TrendRow | undefined)?.label ?? ""
                }
                formatter={(value, _name, item) => [
                  `${format(Number(value))}  `,
                  (item?.payload as TrendRow | undefined)?.url ? `${name}, click to open` : name,
                ]}
              />
            }
          />
          <Area
            type="monotone"
            dataKey="value"
            stroke={color}
            strokeWidth={2}
            fill={`url(#${fillId})`}
            dot={rows.length <= 40 ? { r: 2.5, fill: color, strokeWidth: 0 } : false}
            activeDot={{ r: 4.5 }}
            isAnimationActive={false}
          />
          {reference ? (
            <ReferenceLine
              y={reference.value}
              stroke="currentColor"
              strokeOpacity={0.55}
              strokeDasharray="4 4"
              label={{
                value: reference.label,
                position: "insideTopRight",
                fontSize: 11,
                fill: "currentColor",
                opacity: 0.8,
              }}
            />
          ) : null}
        </AreaChart>
      </ResponsiveContainer>
    </ChartContainer>
  );
}
