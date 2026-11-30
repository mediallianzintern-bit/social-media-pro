import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  ExternalLink,
  FileText,
  Flame,
  Loader2,
  Clapperboard,
  Newspaper,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { useMemo, useState } from "react";

import { CollapseToggle } from "@/components/dashboard/collapse-toggle";
import { AiIdeaCards } from "@/components/dashboard/ai-idea-cards";
import { IdeaScriptDialog } from "@/components/dashboard/idea-script-dialog";
import { LinkedInPieceActions } from "@/components/dashboard/saved-topics";
import { SaveTopicButton } from "@/components/dashboard/save-topic-button";
import { SectionHeading } from "@/components/dashboard/section-heading";
import { Badge } from "@/components/ui/badge";
import { TopicVoteActivity } from "@/components/dashboard/topic-vote-activity";
import { TasteSummary } from "@/components/dashboard/taste-summary";
import { VoteButtons } from "@/components/dashboard/vote-buttons";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  analysisQueryOptions,
  generateOneIdea,
  getScriptForSource,
  refreshTopics,
  topicInboxQueryOptions,
} from "@/lib/analytics.functions";
import { dateTime } from "@/lib/format";
import { writeLinkedIn } from "@/lib/linkedin-write.functions";
import { PLATFORM_META } from "@/lib/platform-meta";
import { matchesSearch } from "@/lib/search";
import { ageDays, TRENDING_COVERAGE } from "@/lib/sources";
import { cn } from "@/lib/utils";
import type { PlatformId } from "@/lib/analytics-types";
import type { ContentIdea } from "@/lib/ai-types";

/** Rows shown before "show more" — enough to choose from without a wall of headlines. */
const PAGE = 8;

/**
 * Topics in the news — real stories for this account's lanes, fetched from a
 * live news search.
 *
 * Nothing in this list is generated. Every row is an article that existed when
 * it was fetched, with its outlet and date, and the headline links to it. The
 * writing and regenerating are explicit buttons per story, so
 * a model call only ever happens because someone chose that story.
 *
 * Client-side query, like the rest of the AI layer: the inbox is not part of
 * the server render, so SSR and hydration always agree on an empty first frame.
 */
export function TopicInbox({ platform }: { platform: PlatformId }) {
  const meta = PLATFORM_META[platform];
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery(topicInboxQueryOptions(platform));
  const [lane, setLane] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [writtenFor, setWrittenFor] = useState<string | null>(null);
  // The whole section can be folded away, because this list runs to hundreds
  // of rows and sits above everything else on the page. Open by default — the
  // point is to let someone shorten it, not to hide it from them.
  const [collapsed, setCollapsed] = useState(false);
  const [viewing, setViewing] = useState<ContentIdea | null>(null);

  const refresh = useMutation({
    mutationFn: () => refreshTopics({ data: { platform, force: true } }),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: topicInboxQueryOptions(platform).queryKey }),
  });

  const write = useMutation({
    mutationFn: (selection: {
      sourceId: string;
      regenerate?: boolean;
      /** LinkedIn: Write post or Write article. */
      format?: "text_post" | "article";
    }) =>
      selection.format
        ? writeLinkedIn({ data: { ...selection, format: selection.format } })
        : generateOneIdea({ data: { platform, ...selection } }),
    onMutate: () => setScriptMessage(null),
    onSuccess: (result, selection) => {
      if (result.analysis) {
        queryClient.setQueryData(analysisQueryOptions(platform).queryKey, result.analysis);
      }
      if (result.idea) {
        setWrittenFor(selection.sourceId);
        if (selection.regenerate) setViewing(result.idea);
      }
      void queryClient.invalidateQueries({ queryKey: topicInboxQueryOptions(platform).queryKey });
    },
  });

  const [scriptMessage, setScriptMessage] = useState<string | null>(null);
  const openSavedScript = useMutation({
    mutationFn: (sourceId: string) => getScriptForSource({ data: { platform, sourceId } }),
    onMutate: () => setScriptMessage(null),
    onSuccess: (idea, sourceId) => {
      const saved = idea ?? ideaForSource.get(sourceId);
      if (saved) setViewing(saved);
      else
        setScriptMessage("This topic was marked as an idea, but its saved script is unavailable.");
    },
    onError: () => setScriptMessage("Could not load the saved script. Please try again."),
  });

  const { data: analysis } = useQuery(analysisQueryOptions(platform));
  const ideaForSource = useMemo(() => {
    const map = new Map<string, ContentIdea>();
    for (const idea of analysis?.ideas ?? []) {
      const sourceId = idea.source?.sourceId;
      if (sourceId && !map.has(sourceId)) map.set(sourceId, idea);
    }
    return map;
  }, [analysis]);

  const items = useMemo(() => data?.items ?? [], [data]);
  const lanes = useMemo(
    () => [
      ...new Set(items.map((item) => item.lane).filter((value): value is string => Boolean(value))),
    ],
    [items],
  );
  const filtered = items.filter(
    (item) =>
      (!lane || item.lane === lane) && matchesSearch(search, item.title, item.publisher, item.lane),
  );
  const visible = collapsed ? filtered.slice(0, 3) : expanded ? filtered : filtered.slice(0, PAGE);
  const trending = items.filter((item) => item.coverage >= TRENDING_COVERAGE).length;

  const noun = platform === "instagram" ? "reel" : "post";

  return (
    <>
      <SectionHeading
        title="Topics in the news"
        note="Live news for your topics, and standout creator reels for AI tool workflows — nothing here is generated"
        action={
          <CollapseToggle
            collapsed={collapsed}
            onToggle={() => setCollapsed((value) => !value)}
            showLabel={`Show${items.length ? ` ${items.length} stories` : ""}`}
          />
        }
      />
      {/* What the team's votes have taught — directly under the heading of the
          first list those votes reorder, so the cause sits beside the effect. */}
      {
        <>
          {!collapsed && <TasteSummary platform={platform} />}
          {!collapsed && <TopicVoteActivity platform={platform} />}
          <Card>
            <CardContent className="space-y-4 p-5">
              <div className="flex flex-wrap items-center gap-3">
                <p className="text-sm text-muted-foreground">
                  {isLoading
                    ? "Loading stories…"
                    : items.length
                      ? `${items.length} stories from the last two weeks${trending ? `, ${trending} carried by more than one outlet` : ""}.${data?.repeatsMerged ? ` ${data.repeatsMerged} repeated reports of the same stories merged.` : ""}`
                      : "No stories stored yet."}
                  {data?.lastFetchedAt ? ` Last fetched ${dateTime(data.lastFetchedAt)}.` : ""}
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  className="ml-auto gap-1.5"
                  disabled={refresh.isPending}
                  onClick={() => refresh.mutate()}
                >
                  <RefreshCw
                    className={cn("size-3.5", refresh.isPending && "animate-spin")}
                    aria-hidden
                  />
                  {refresh.isPending ? "Fetching…" : "Refresh topics"}
                </Button>
              </div>

              {refresh.data && !refresh.data.ran && refresh.data.reason ? (
                <p className="text-xs text-muted-foreground">{refresh.data.reason}</p>
              ) : null}
              {refresh.data?.reason && refresh.data.ran ? (
                <p className="text-xs text-destructive">{refresh.data.reason}</p>
              ) : null}
              {refresh.data?.failures.length ? (
                <p className="text-xs text-destructive">
                  Some searches failed: {refresh.data.failures.join("; ")}
                </p>
              ) : null}

              {items.length ? (
                <Input
                  type="search"
                  value={search}
                  onChange={(event) => {
                    setSearch(event.target.value);
                    setExpanded(false);
                  }}
                  placeholder="Search headlines, e.g. Andromeda"
                  aria-label="Search topics in the news"
                  className="h-9 sm:max-w-xs"
                />
              ) : null}

              {lanes.length > 1 ? (
                <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filter by topic">
                  {[null, ...lanes].map((value) => (
                    <button
                      key={value ?? "all"}
                      type="button"
                      role="tab"
                      aria-selected={lane === value}
                      onClick={() => {
                        setLane(value);
                        setExpanded(false);
                      }}
                      className={cn(
                        "rounded-full border px-2.5 py-0.5 text-xs transition-colors",
                        lane === value
                          ? "border-foreground/30 bg-foreground text-background"
                          : "text-muted-foreground hover:bg-muted",
                      )}
                    >
                      {value ?? "All topics"}
                    </button>
                  ))}
                </div>
              ) : null}

              {visible.length ? (
                <ul className="divide-y">
                  {visible.map((item) => {
                    const age = ageDays(item.publishedAt);
                    const pending =
                      write.isPending &&
                      (write.variables?.sourceId === item.id ||
                        write.variables?.sourceId === item.scriptSourceId);
                    const justWritten = writtenFor === item.id;
                    return (
                      <li
                        key={item.id}
                        className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:gap-4"
                      >
                        <div className="min-w-0 flex-1">
                          <a
                            href={item.url}
                            target="_blank"
                            rel="noreferrer noopener"
                            className="group inline-flex items-start gap-1.5 text-sm font-medium leading-snug hover:underline"
                          >
                            {item.kind === "video" ? (
                              <Clapperboard
                                className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                                aria-hidden
                              />
                            ) : (
                              <Newspaper
                                className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                                aria-hidden
                              />
                            )}
                            <span>{item.title}</span>
                            <ExternalLink
                              className="mt-0.5 size-3 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100"
                              aria-hidden
                            />
                          </a>
                          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 pl-5 text-xs text-muted-foreground">
                            {/* New topics sit right under the ticked ones;
                                the label shows where that group ends. */}
                            {item.isNew && item.preference?.voted !== "like" ? (
                              <Badge className="bg-sky-600/10 font-semibold text-sky-700 hover:bg-sky-600/10 dark:text-sky-300">
                                New
                              </Badge>
                            ) : null}
                            {item.publisher ? (
                              <span className="font-medium">{item.publisher}</span>
                            ) : null}
                            {age != null ? (
                              <span>{age === 0 ? "today" : `${age}d ago`}</span>
                            ) : null}
                            {item.lane ? <span>· {item.lane}</span> : null}
                            {item.preference?.reason ? (
                              <span className="italic">· {item.preference.reason}</span>
                            ) : null}
                            {item.kind === "video" ? (
                              // A creator's reel: how far it beat that creator's own normal.
                              <Badge variant="secondary" className="gap-1 font-normal">
                                <Clapperboard className="size-3" aria-hidden />
                                Reel ·{" "}
                                {item.query.split(" · ").slice(1).join(" · ") || "creator reel"}
                              </Badge>
                            ) : null}
                            {item.coverage >= TRENDING_COVERAGE ? (
                              <Badge variant="secondary" className="gap-1 font-normal">
                                <Flame
                                  className="size-3"
                                  style={{ color: meta.color }}
                                  aria-hidden
                                />
                                {item.coverage} outlets
                              </Badge>
                            ) : null}
                          </p>
                        </div>
                        <div className="flex shrink-0 flex-wrap items-center gap-2 pl-5 sm:max-w-[28rem] sm:justify-end sm:pl-0">
                          <VoteButtons
                            platform={platform}
                            kind="source"
                            itemId={item.id}
                            text={item.title}
                            lane={item.lane}
                          />
                          <SaveTopicButton
                            platform={platform}
                            kind="source"
                            itemId={item.id}
                            title={item.title}
                            url={item.url}
                            sourceLabel={item.publisher}
                            lane={item.lane}
                          />
                          {item.used || justWritten ? (
                            // The confirmation is kept exactly as it was, and the
                            // script it refers to is now one click away — both
                            // after writing just now and for a story written
                            // earlier, which is the same thing to the reader.
                            <span className="inline-flex flex-wrap items-center gap-2">
                              <span className="inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400">
                                <Check className="size-3.5" aria-hidden />
                                {justWritten
                                  ? `Written — first under "Next ${noun}"`
                                  : "Already an idea"}
                              </span>
                              {platform === "linkedin" ? (
                                // LinkedIn: the post and the article each,
                                // as on the Saved screen (30 Nov 2026) —
                                // View post / View article with a regenerate
                                // beside it, or Write post / Write article.
                                <LinkedInPieceActions
                                  item={{ itemId: item.scriptSourceId ?? item.id }}
                                />
                              ) : (
                                <>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="gap-1.5"
                                    disabled={openSavedScript.isPending || write.isPending}
                                    onClick={() => {
                                      setScriptMessage(null);
                                      openSavedScript.mutate(item.scriptSourceId ?? item.id);
                                    }}
                                  >
                                    <FileText className="size-3.5" aria-hidden />
                                    {openSavedScript.isPending &&
                                    openSavedScript.variables === (item.scriptSourceId ?? item.id)
                                      ? "Loading…"
                                      : "View script"}
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="gap-1.5"
                                    disabled={write.isPending || openSavedScript.isPending}
                                    onClick={() =>
                                      write.mutate({
                                        sourceId: item.scriptSourceId ?? item.id,
                                        regenerate: true,
                                      })
                                    }
                                    title="Uses AI calls to write a new version with the current rules. The earlier version stays in history."
                                  >
                                    <RefreshCw
                                      className={cn("size-3.5", pending && "animate-spin")}
                                      aria-hidden
                                    />
                                    {pending ? "Regenerating…" : "Regenerate script"}
                                  </Button>
                                </>
                              )}
                            </span>
                          ) : platform === "linkedin" ? (
                            // LinkedIn: the team chooses the format (16 Nov 2026).
                            <span className="flex flex-wrap gap-2">
                              {(
                                [
                                  ["text_post", "Write post"],
                                  ["article", "Write article"],
                                ] as const
                              ).map(([format, label]) => {
                                const busy = pending && write.variables?.format === format;
                                return (
                                  <Button
                                    key={format}
                                    variant="outline"
                                    size="sm"
                                    className="gap-1.5"
                                    disabled={write.isPending || openSavedScript.isPending}
                                    onClick={() => write.mutate({ sourceId: item.id, format })}
                                    title={
                                      format === "article"
                                        ? "Uses AI calls: a LinkedIn article, an introduction and 4 to 7 sections"
                                        : "Uses AI calls: a LinkedIn text post"
                                    }
                                  >
                                    {busy ? (
                                      <Loader2 className="size-3.5 animate-spin" aria-hidden />
                                    ) : (
                                      <Sparkles className="size-3.5" aria-hidden />
                                    )}
                                    {busy ? "Writing…" : label}
                                  </Button>
                                );
                              })}
                            </span>
                          ) : (
                            <Button
                              variant="outline"
                              size="sm"
                              className="gap-1.5"
                              disabled={write.isPending || openSavedScript.isPending}
                              onClick={() => write.mutate({ sourceId: item.id })}
                              title="Uses one AI call"
                            >
                              {pending ? (
                                <Loader2 className="size-3.5 animate-spin" aria-hidden />
                              ) : (
                                <Sparkles className="size-3.5" aria-hidden />
                              )}
                              {pending ? "Writing…" : "Write script"}
                            </Button>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : !isLoading && items.length ? (
                <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
                  Nothing matches{search.trim() ? ` "${search.trim()}"` : ""}
                  {lane ? ` in ${lane}` : ""}.
                </p>
              ) : !isLoading ? (
                <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
                  {data && !data.storable
                    ? "Stories can't be stored until database migration 0010 has been applied. Run it in Supabase, then refresh."
                    : "Press Refresh topics to fetch this fortnight's stories for your lanes. It's free — a public news search."}
                </p>
              ) : null}

              {!collapsed && filtered.length > PAGE ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setCollapsed(false);
                    setExpanded((value) => !value);
                  }}
                >
                  {expanded ? "Show fewer" : `Show all ${filtered.length}`}
                </Button>
              ) : null}

              {!collapsed && data?.hidden?.length ? (
                <details className="rounded-md border px-3 py-2 text-xs">
                  <summary className="cursor-pointer text-muted-foreground">
                    {data.hidden.length} stor{data.hidden.length === 1 ? "y" : "ies"} hidden by your
                    votes
                  </summary>
                  <ul className="mt-2 space-y-1.5">
                    {data.hidden.map((item) => (
                      <li key={item.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="min-w-0 flex-1 truncate">{item.title}</span>
                        <span className="text-muted-foreground">— {item.reason}</span>
                        <VoteButtons
                          platform={platform}
                          kind="source"
                          itemId={item.id}
                          text={item.title}
                          lane={item.lane}
                        />
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}

              {scriptMessage && (
                <p role="status" className="text-sm text-muted-foreground">
                  {scriptMessage}
                </p>
              )}
              {write.data && !write.data.idea ? (
                <p className="text-xs text-destructive">{write.data.reason}</p>
              ) : null}
              {write.error ? (
                <p className="text-xs text-destructive">
                  {write.error instanceof Error
                    ? write.error.message
                    : "Couldn't write a script for that story."}
                </p>
              ) : null}

              {/* "Refreshing is free" was true when a refresh could only search the
              news feed. It can now also derive this account's lanes when it has
              none, which is model work — so the claim is qualified rather than
              quietly made false. */}
              <p className="text-xs text-muted-foreground">
                Writing or regenerating a script uses a few AI calls (about 2.6¢). Regeneration
                writes a new version using the current rules and keeps the previous version in
                history. Refreshing is free — the news search costs nothing. The first refresh on an
                account with no content lanes yet also derives them, which is two AI calls, once.
              </p>
              <div className="flex justify-center pt-2">
                <CollapseToggle
                  placement="bottom"
                  collapsed={collapsed}
                  onToggle={() => setCollapsed((value) => !value)}
                  showLabel={`Show${items.length ? ` ${items.length} stories` : ""}`}
                />
              </div>
            </CardContent>
          </Card>
        </>
      }

      {viewing ? (
        <AiIdeaCards
          key={viewing.id}
          ideas={[viewing]}
          platform={platform}
          initialOpenId={viewing.id}
          panelOnly
          onClose={() => setViewing(null)}
        />
      ) : null}
    </>
  );
}
