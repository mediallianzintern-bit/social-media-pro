// The team's work in the period, on the Technical performance report (27 Nov
// 2026): topics ticked, crossed and saved, scripts written and approved,
// filmed, reviewed after 14 days, what those reviews taught, what the script
// writer now does differently, and the AI spend. One platform at a time.
import { CheckCircle2, ExternalLink, XCircle } from "lucide-react";
import type { ReactNode } from "react";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { InfoTip } from "@/components/dashboard/info-tip";
import { Delta, DOWN, UP } from "@/components/report/report-parts";
import { shortDate } from "@/lib/format";
import type { PlatformId } from "@/lib/analytics-types";
import { SCRIPT_COST_SINCE, type WorkflowCounts, type WorkflowSummary } from "@/lib/workflow-types";
import { cn } from "@/lib/utils";

const FORMAT_WORD: Record<string, [string, string]> = {
  reel: ["reel", "reels"],
  text_post: ["post", "posts"],
  post: ["post", "posts"],
  article: ["article", "articles"],
  carousel: ["carousel", "carousels"],
};

const USAGE_WORD: Record<string, string> = {
  as_written: "used as written",
  partly: "partly used",
  topic_only: "topic only — the team wrote their own",
};

const usd = (value: number) =>
  value === 0 ? "$0" : value < 0.01 ? `$${value.toFixed(4)}` : `$${value.toFixed(2)}`;

function Tile({
  label,
  value,
  before,
  previousName,
  note,
  info,
  display,
  kind = "diff",
  better = "up",
}: {
  kind?: "diff" | "pct";
  label: string;
  value: number;
  /** Shown instead of the number, e.g. "$0.24". */
  display?: string;
  before: number | null;
  previousName: string | null;
  note?: ReactNode;
  info?: string;
  better?: "up" | "down" | "none";
}) {
  return (
    <div className="rounded-lg border bg-card p-4">
      <p className="flex items-center gap-0.5 text-[13px] text-muted-foreground">
        {label}
        {info ? <InfoTip text={info} label={`About ${label}`} /> : null}
      </p>
      <p className="mt-1 text-2xl font-bold tabular-nums">
        {display ?? value.toLocaleString("en-US")}
      </p>
      {note ? <p className="text-[13px] text-muted-foreground">{note}</p> : null}
      {before !== null && previousName ? (
        <p className="mt-1 flex flex-wrap items-center gap-1 text-[13px] text-muted-foreground">
          {previousName.replace(/^./, (c) => c.toUpperCase())}:{" "}
          {display !== undefined ? usd(before) : before.toLocaleString("en-US")}
          <Delta before={before} after={value} kind={kind} better={better} />
        </p>
      ) : null}
    </div>
  );
}

export function WorkflowSection({
  workflow,
  platform,
  periodName,
  previousName,
}: {
  workflow: WorkflowSummary;
  platform: PlatformId;
  periodName: string;
  previousName: string | null;
}) {
  const now: WorkflowCounts = workflow.current;
  const then = workflow.previous;
  const linkedin = platform === "linkedin";
  const prev = (pick: (counts: WorkflowCounts) => number) => (then ? pick(then) : null);
  const formats = Object.entries(workflow.scriptFormats)
    .sort((a, b) => b[1] - a[1])
    .map(([format, count]) => {
      const [one, many] = FORMAT_WORD[format] ?? [format, `${format}s`];
      return `${count} ${count === 1 ? one : many}`;
    })
    .join(" · ");
  const { rules } = workflow;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-1 text-base">
            The team&rsquo;s work in {periodName}
            <InfoTip text="Counted from what the team did in the app: topics ticked or crossed in the topic lists, topics saved, scripts written, I filmed this, and the automatic analysis and review once a post is 14 days old." />
          </CardTitle>
          {previousName ? (
            <CardDescription className="text-[13px]">Compared with {previousName}.</CardDescription>
          ) : null}
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Tile
              label="Topics ticked ✓"
              value={now.ticked}
              before={prev((c) => c.ticked)}
              previousName={previousName}
              better="none"
            />
            <Tile
              label="Topics crossed ✗"
              value={now.crossed}
              before={prev((c) => c.crossed)}
              previousName={previousName}
              better="none"
            />
            <Tile
              label="Topics saved"
              value={now.saved}
              before={prev((c) => c.saved)}
              previousName={previousName}
              better="none"
            />
            <Tile
              label="Scripts written"
              value={now.scripts}
              before={prev((c) => c.scripts)}
              previousName={previousName}
              note={`${now.scriptsFromTopics} from a ticked or saved topic${formats ? ` · ${formats}` : ""}`}
              info="Every script the app wrote in the period. 'From a ticked or saved topic' counts those written on a news story the team ticked or saved, whenever they did."
              better="none"
            />
            <Tile
              label={linkedin ? "Marked as published" : "Marked “I filmed this”"}
              value={now.filmed}
              before={prev((c) => c.filmed)}
              previousName={previousName}
              note={
                now.filmed
                  ? [
                      workflow.usage.asWritten ? `${workflow.usage.asWritten} as written` : "",
                      workflow.usage.partly ? `${workflow.usage.partly} partly used` : "",
                      workflow.usage.topicOnly ? `${workflow.usage.topicOnly} topic only` : "",
                    ]
                      .filter(Boolean)
                      .join(" · ") || undefined
                  : undefined
              }
              info="How much of each script went out is read from the reel's transcript (or the post's text) against the script."
            />
            <Tile
              label="Reviewed after 14 days"
              value={now.reviewed}
              before={prev((c) => c.reviewed)}
              previousName={previousName}
              note={
                now.reviewed
                  ? `${now.worked} worked · ${now.reviewed - now.worked} did not`
                  : undefined
              }
              info={
                linkedin
                  ? "Every LinkedIn post he published is analysed and reviewed once it is 14 days old, written in the app or not. 'Worked' means it beat his typical post on impressions."
                  : "Each filmed reel is reviewed once it is 14 days old. 'Worked' means it beat the account's typical reel on views."
              }
              better="none"
            />
            <Tile
              label="AI spend"
              value={workflow.cost.totalUsd}
              display={usd(workflow.cost.totalUsd)}
              before={then ? then.costUsd : null}
              previousName={previousName}
              kind="pct"
              better="down"
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">What the 14-day reviews taught</CardTitle>
          <CardDescription className="text-[13px]">
            {workflow.reviews.length
              ? `${workflow.reviews.length} ${linkedin ? "post" : "reel"}${workflow.reviews.length === 1 ? "" : "s"} reviewed in ${periodName}, newest first.`
              : `Nothing reached its 14-day review in ${periodName}.`}
          </CardDescription>
        </CardHeader>
        {workflow.reviews.length ? (
          <CardContent>
            <ul className="divide-y">
              {workflow.reviews.map((review) => (
                <li
                  key={`${review.reviewedAt}-${review.title}`}
                  className="space-y-2 py-3 first:pt-0"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    {review.worked ? (
                      <CheckCircle2 className={cn("size-4 shrink-0", UP)} aria-label="Worked" />
                    ) : (
                      <XCircle className={cn("size-4 shrink-0", DOWN)} aria-label="Did not work" />
                    )}
                    <span className="text-sm font-medium">{review.title}</span>
                    {review.url ? (
                      <a
                        href={review.url}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="inline-flex items-center text-muted-foreground hover:text-foreground"
                        aria-label="Open the post"
                      >
                        <ExternalLink className="size-3.5" aria-hidden />
                      </a>
                    ) : null}
                  </div>
                  <p className="text-[13px] text-muted-foreground">
                    Reviewed {shortDate(review.reviewedAt)}
                    {review.ratio !== null ? ` · ${review.ratio.toFixed(2)}× the typical post` : ""}
                    {review.usage ? ` · script ${USAGE_WORD[review.usage] ?? review.usage}` : ""}
                  </p>
                  {review.lessons.length ? (
                    <ul className="space-y-1.5">
                      {review.lessons.map((lesson) => (
                        <li key={lesson.lesson} className="text-sm leading-relaxed">
                          <span
                            className={cn(
                              "mr-1.5 rounded px-1.5 py-0.5 text-[12px] font-semibold",
                              lesson.kind === "repeat"
                                ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                                : "bg-amber-500/10 text-amber-700 dark:text-amber-400",
                            )}
                          >
                            {lesson.kind === "repeat" ? "Repeat" : "Avoid"}
                          </span>
                          {lesson.lesson}
                          {lesson.evidence ? (
                            <span className="text-[13px] text-muted-foreground">
                              {" "}
                              ({lesson.evidence})
                            </span>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              ))}
            </ul>
          </CardContent>
        ) : null}
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-1 text-base">
            What the script writer does differently now
            <InfoTip text="Rules the app derived from every reviewed reel or post so far, and applies to each new script. They change as reviews come in." />
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm leading-relaxed">
          <p>
            <span className="font-medium">Hook types it no longer writes: </span>
            {rules.blockedHookTypes.length ? rules.blockedHookTypes.join(", ") : "none yet"}.
          </p>
          <p>
            <span className="font-medium">Hashtags it leaves out: </span>
            {rules.blockedHashtags.length ? rules.blockedHashtags.join(" ") : "none yet"}.
          </p>
          <p>
            <span className="font-medium">
              &ldquo;Imagine…&rdquo; / &ldquo;What if…&rdquo; openers:{" "}
            </span>
            {rules.hypotheticalsAllowed
              ? "allowed again, because they proved to work."
              : "kept out until they prove to work."}
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-1 text-base">
            AI spend in {periodName}
            <InfoTip text="What the AI calls behind this work cost, as recorded. Labelling post topics, research for the topic lists and competitor reads are not included." />
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-1.5 text-sm">
          <p className="flex justify-between gap-4">
            <span>Writing scripts</span>
            <span className="tabular-nums">{usd(workflow.cost.scriptsUsd)}</span>
          </p>
          <p className="text-[13px] text-muted-foreground">
            {now.scripts
              ? `${workflow.cost.scriptsCosted} of ${now.scripts} scripts carry their cost; a script's cost is recorded from ${shortDate(SCRIPT_COST_SINCE)}.`
              : "No scripts written."}
          </p>
          <p className="flex justify-between gap-4">
            <span>Analysing and reviewing {linkedin ? "posts" : "reels"}</span>
            <span className="tabular-nums">{usd(workflow.cost.learningUsd)}</span>
          </p>
          <p className="flex justify-between gap-4 border-t pt-1.5 font-semibold">
            <span>Total</span>
            <span className="tabular-nums">{usd(workflow.cost.totalUsd)}</span>
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
