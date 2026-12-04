// One card's figure against the period before (lib/previous-period.ts): a
// green up arrow when it rose, a red down arrow when it fell, and what the
// figure was in that period.
import { ArrowDown, ArrowRight, ArrowUp } from "lucide-react";

import { delta, ratioText } from "@/lib/previous-period";
import { cn } from "@/lib/utils";

export function PeriodDelta({
  current,
  previous,
  label,
  format,
  endOfPeriod = false,
  unavailable,
  className,
}: {
  current: number | null;
  previous: number | null;
  /** The previous period's days, e.g. "20 Nov – 26 Nov". */
  label: string;
  /** How the card writes its figure. */
  format: (value: number) => string;
  /**
   * The previous figure is a total as that period ENDED, not an aggregate over
   * it: for followers. Leads with the count and says "at the end of", because
   * the card's own "Down 10" measures the change WITHIN this period, and the
   * two differ when a sync was missed (4 Dec 2026).
   */
  endOfPeriod?: boolean;
  /** Why the two periods cannot be compared, said instead of an arrow. */
  unavailable?: string | undefined;
  className?: string;
}) {
  const raw = unavailable ? null : delta(current, previous);
  // Judged on the figures as the card writes them: 5.4999 against 5.5 both
  // read "5.5", and an arrow between them would point at nothing.
  const change =
    raw && current != null && previous != null && format(current) === format(previous)
      ? { ...raw, direction: "same" as const }
      : raw;
  if (!change || previous == null) {
    return (
      <p className={cn("text-[12px] text-muted-foreground", className)}>
        {unavailable ?? `No figures for ${label} to compare with`}
      </p>
    );
  }
  const Icon =
    change.direction === "up" ? ArrowUp : change.direction === "down" ? ArrowDown : ArrowRight;
  const amount =
    change.direction === "same"
      ? "No change"
      : endOfPeriod
        ? `${format(Math.abs(change.difference))}${change.ratio == null ? "" : ` (${ratioText(change.ratio)})`}`
        : change.ratio == null
          ? format(Math.abs(change.difference))
          : ratioText(change.ratio);
  const words =
    change.direction === "up" ? "Up" : change.direction === "down" ? "Down" : "Unchanged";
  return (
    <p
      className={cn("flex flex-wrap items-center gap-x-1.5 text-[12px]", className)}
      aria-label={`${words} ${amount === "No change" ? "" : amount} against ${format(previous)} ${endOfPeriod ? "at the end of" : "in"} ${label}`}
    >
      <span
        className={cn(
          "inline-flex items-center gap-0.5 font-semibold tabular-nums",
          change.direction === "up"
            ? "text-emerald-700 dark:text-emerald-400"
            : change.direction === "down"
              ? "text-red-700 dark:text-red-400"
              : "text-muted-foreground",
        )}
      >
        <Icon className="size-3.5 shrink-0" aria-hidden />
        {amount}
      </span>
      <span className="text-muted-foreground">
        vs <span className="font-medium text-foreground tabular-nums">{format(previous)}</span>{" "}
        {endOfPeriod ? "at the end of" : "in"} {label}
      </span>
    </p>
  );
}
