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
import { compactNumber, shortDate } from "@/lib/format";
import { engagementsOf, type PostRecord, viewsOf } from "@/lib/analytics-types";
import { eraMarkers } from "@/lib/eras";
import { EraCaption } from "@/components/dashboard/era-caption";

/**
 * Per-post performance, oldest to newest, one point per post. A line like the
 * followers chart since 30 Nov 2026, at the team's request (bars before).
 *
 * Posts above 3× the median get a larger solid dot so outliers are findable
 * without reading every point — the label in the tooltip carries the exact value.
 *
 * T68a — a point is clickable: it opens the post it stands for. Finding the
 * spike and then not being able to reach the reel behind it was the gap; the
 * whole point of spotting an outlier is going and looking at it. Points for
 * posts with no stored permalink do nothing. Clicking a chart is mouse-only, so it is an addition to the posts
 * table below, which lists every post with a link and is reachable by keyboard.
 */
export function PostPerformanceChart({
  posts,
  color,
  metric,
  eras = [],
}: {
  posts: PostRecord[];
  color: string;
  metric: "views" | "engagements";
  /** T58 — confirmed eras, drawn between the posts either side of each boundary. */
  eras?: Array<{ startsAt: string; label: string }>;
}) {
  const fillId = `posts-fill-${useId().replace(/:/g, "")}`;
  const rows = [...posts]
    .sort((a, b) => a.publishedAt.localeCompare(b.publishedAt))
    .map((post) => ({
      date: post.publishedAt,
      value: metric === "views" ? viewsOf(post) : engagementsOf(post),
      caption: post.caption.slice(0, 70),
      url: post.url ?? null,
    }));

  if (!rows.length) return null;

  const sorted = [...rows.map((row) => row.value)].sort((a, b) => a - b);
  const mid = sorted[Math.floor(sorted.length / 2)] ?? 0;
  const outlierFloor = mid * 3;

  const label = metric === "views" ? "Views" : "Interactions";
  const openable = rows.some((row) => row.url);

  /** Opens the post a point stands for. Noop for a post with no stored link. */
  const openPost = (state: unknown) => {
    const url = (state as { activePayload?: Array<{ payload?: { url?: string | null } }> } | null)
      ?.activePayload?.[0]?.payload?.url;
    if (url) window.open(url, "_blank", "noopener,noreferrer");
  };
  const isOutlier = (value: number) => outlierFloor > 0 && value >= outlierFloor;
  const config: ChartConfig = { value: { label, color } };
  const { markers, spansWhole } = eraMarkers(
    rows.map((row) => row.date),
    eras,
  );

  return (
    <>
      <ChartContainer
        config={config}
        className="aspect-auto h-[260px] w-full"
        aria-label={`${label} per post`}
      >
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
              width={52}
              tickFormatter={(value: number) => compactNumber(value)}
            />
            <ChartTooltip
              content={
                <ChartTooltipContent
                  labelFormatter={(value) => shortDate(String(value))}
                  formatter={(value, _name, item) => [
                    `${compactNumber(Number(value))}  `,
                    (item?.payload as { url?: string | null } | undefined)?.url
                      ? `${label} — click to open`
                      : label,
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
              dot={(props: {
                cx?: number;
                cy?: number;
                index?: number;
                payload?: { value: number };
              }) => {
                const big = isOutlier(props.payload?.value ?? 0);
                return (
                  <circle
                    key={props.index}
                    cx={props.cx}
                    cy={props.cy}
                    r={big ? 4.5 : 2.5}
                    fill={color}
                    fillOpacity={big ? 1 : 0.7}
                    stroke={big ? "var(--background, #fff)" : "none"}
                    strokeWidth={big ? 1.5 : 0}
                  />
                );
              }}
              activeDot={{ r: 5 }}
              isAnimationActive={false}
            />
            {markers.map((marker) => (
              <ReferenceLine
                key={marker.startsAt}
                x={marker.x}
                stroke="currentColor"
                strokeOpacity={0.45}
                strokeDasharray="4 4"
                label={{
                  value: marker.label,
                  position: "insideTopLeft",
                  fontSize: 11,
                  fill: "currentColor",
                  opacity: 0.7,
                }}
              />
            ))}
          </AreaChart>
        </ResponsiveContainer>
      </ChartContainer>
      <EraCaption markers={markers} spansWhole={spansWhole} />
    </>
  );
}
