// What both reports share (26 Nov 2026): the period dropdown, Download PDF, the
// switch between the client-facing Performance report and the Technical
// performance report, and printing in light mode.
//
// None of the controls print: the PDF a client receives is the report alone.
import { Link } from "@tanstack/react-router";
import { CalendarRange, Download } from "lucide-react";
import { useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { PLATFORM_META } from "@/lib/platform-meta";
import type { PlatformId } from "@/lib/analytics-types";
import type { ClientReportPlatform } from "@/lib/report-types";
import { REPORT_PERIOD_LABEL, REPORT_PERIODS } from "@/lib/report-types";
import type { ReportSearch } from "@/lib/report-page";
import { lastFullMonth, lastFullWeek, monthOptions, weekOptions } from "@/lib/report-periods";

const searchOf = ({ period, from, to, month, week }: ReportSearch) => ({
  period,
  ...(from ? { from } : {}),
  ...(to ? { to } : {}),
  ...(month ? { month } : {}),
  ...(week ? { week } : {}),
});

/** The two reports, side by side; the period carries over between them. */
export function ReportSwitch({
  current,
  search,
}: {
  current: "client" | "technical";
  search: ReportSearch;
}) {
  const tab = (active: boolean) =>
    cn(
      "inline-flex h-11 items-center rounded-md px-3 text-sm font-medium transition-colors",
      active ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground",
    );
  return (
    <nav
      aria-label="Report"
      className="inline-flex items-center gap-1 rounded-lg border bg-card p-1 print:hidden"
    >
      <Link
        to="/report"
        search={searchOf(search)}
        className={tab(current === "client")}
        aria-current={current === "client" ? "page" : undefined}
      >
        Performance report
      </Link>
      <Link
        to="/technical-report"
        search={searchOf(search)}
        className={tab(current === "technical")}
        aria-current={current === "technical" ? "page" : undefined}
      >
        Technical report
      </Link>
    </nav>
  );
}

const CUSTOM = "custom";

/** The dropdown's value for a period: "30d", "week:2026-11-23", "month:2026-10", "custom". */
function choiceOf({ period, month, week }: ReportSearch): string {
  if (period === "month") return `month:${month ?? lastFullMonth()}`;
  if (period === "week") return `week:${week ?? lastFullWeek()}`;
  return period;
}

/**
 * The period: one dropdown, per the UI/UX brief (12 Nov 2026), in place of a
 * row of buttons. Every heading on the page reads from it. Months are calendar
 * months, compared with the month before; "Custom dates" opens its own picker.
 */
export function ReportControls({
  search,
  periodLabel,
  onChoose,
}: {
  search: ReportSearch;
  /** How the chosen period reads, shown on the dropdown for custom dates. */
  periodLabel: string;
  onChoose: (search: ReportSearch) => void;
}) {
  const { period, from, to } = search;
  const today = new Date().toLocaleDateString("en-CA");
  const months = useMemo(() => monthOptions(), []);
  const weeks = useMemo(() => weekOptions(), []);
  const [draftFrom, setDraftFrom] = useState(from ?? "");
  const [draftTo, setDraftTo] = useState(to ?? "");
  const [customOpen, setCustomOpen] = useState(false);
  // "Custom dates…" opens its picker only once the dropdown has closed: the
  // dropdown hands focus back to its button as it closes, and a picker already
  // open would take that as a click outside and close straight away.
  const customPending = useRef(false);
  const value = choiceOf(search);

  const choose = (next: string) => {
    if (next === CUSTOM) {
      customPending.current = true;
      return;
    }
    if (next.startsWith("month:")) onChoose({ period: "month", month: next.slice(6) });
    else if (next.startsWith("week:")) onChoose({ period: "week", week: next.slice(5) });
    else onChoose({ period: next as ReportSearch["period"] });
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
      <Popover open={customOpen} onOpenChange={setCustomOpen}>
        <PopoverAnchor asChild>
          <div className="w-full sm:w-72">
            <label htmlFor="report-period" className="sr-only">
              Reporting period
            </label>
            <Select value={value} onValueChange={choose}>
              <SelectTrigger id="report-period" className="h-11 gap-2 text-sm">
                <CalendarRange className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                {period === "custom" ? (
                  <span className="flex-1 truncate text-left">{periodLabel}</span>
                ) : (
                  <span className="flex-1 truncate text-left">
                    <SelectValue />
                  </span>
                )}
              </SelectTrigger>
              <SelectContent
                onCloseAutoFocus={(event) => {
                  if (!customPending.current) return;
                  customPending.current = false;
                  event.preventDefault();
                  setCustomOpen(true);
                }}
              >
                {REPORT_PERIODS.map((option) => (
                  <SelectItem key={option} value={option} className="min-h-10">
                    {REPORT_PERIOD_LABEL[option]}
                  </SelectItem>
                ))}
                <SelectSeparator />
                <SelectGroup>
                  <SelectLabel className="text-[13px]">Weekly report</SelectLabel>
                  {weeks.map((option) => (
                    <SelectItem
                      key={option.week}
                      value={`week:${option.week}`}
                      className="min-h-10"
                    >
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
                <SelectSeparator />
                <SelectGroup>
                  <SelectLabel className="text-[13px]">Monthly report</SelectLabel>
                  {months.map((option) => (
                    <SelectItem
                      key={option.month}
                      value={`month:${option.month}`}
                      className="min-h-10"
                    >
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
                <SelectSeparator />
                <SelectItem
                  value={CUSTOM}
                  className="min-h-10"
                  // Picking it again while it is already chosen changes no value,
                  // so mark it here too.
                  onPointerUp={() => (customPending.current = true)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") customPending.current = true;
                  }}
                >
                  Custom dates…
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
        </PopoverAnchor>
        <PopoverContent align="start" className="w-72 space-y-3">
          <p className="text-sm font-semibold">Custom dates</p>
          <label className="block space-y-1">
            <span className="text-[13px] text-muted-foreground">From</span>
            <Input
              type="date"
              value={draftFrom}
              max={draftTo || today}
              onChange={(event) => setDraftFrom(event.target.value)}
            />
          </label>
          <label className="block space-y-1">
            <span className="text-[13px] text-muted-foreground">To (leave empty for today)</span>
            <Input
              type="date"
              value={draftTo}
              min={draftFrom || undefined}
              max={today}
              onChange={(event) => setDraftTo(event.target.value)}
            />
          </label>
          <Button
            className="h-11 w-full"
            disabled={!draftFrom || Boolean(draftTo && draftTo < draftFrom)}
            onClick={() => {
              onChoose({
                period: "custom",
                from: draftFrom,
                ...(draftTo ? { to: draftTo } : {}),
              });
              setCustomOpen(false);
            }}
          >
            Show this period
          </Button>
        </PopoverContent>
      </Popover>
      <Button variant="outline" className="h-11 gap-1.5" onClick={() => window.print()}>
        <Download className="size-4" aria-hidden />
        Download PDF
      </Button>
    </div>
  );
}

/** The two reports, one at a time: the Instagram and LinkedIn reports are separate. */
export function PlatformSwitch({
  platforms,
  current,
  onChoose,
}: {
  platforms: ClientReportPlatform[];
  current: PlatformId;
  onChoose: (platform: PlatformId) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label="Account"
      className="grid grid-cols-2 gap-2 rounded-xl border bg-card p-1.5 print:hidden"
    >
      {platforms.map((entry) => {
        const active = entry.platform === current;
        return (
          <button
            key={entry.platform}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChoose(entry.platform)}
            className={cn(
              "flex min-h-12 items-center justify-center gap-2 rounded-lg px-3 text-sm font-semibold transition-colors",
              active
                ? "bg-secondary text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <img src={`/logos/${entry.platform}.svg`} alt="" className="size-5" />
            {PLATFORM_META[entry.platform].label} report
          </button>
        );
      })}
    </div>
  );
}
