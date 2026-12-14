// The team's plan for the next month or week, per content lane (0045_report_plans).
//
// Its own module: the table is read and written only by the report's Plan
// tab. Filtered by the request's client here, not through tenant/db.ts, whose
// list mirrors migration 0040. Supabase only; without the migration every read
// says so and every write explains what is missing.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { PlanRow } from "@/lib/report-plan";

import { currentClientId } from "./clients/context";
import { hasDurableStore } from "./store";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = () => supabaseAdmin as any;

function schemaNotReady(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code ?? "";
  return ["42703", "42P01", "PGRST204", "PGRST205"].includes(code);
}

export const PLAN_NOT_READY =
  "Saving the plan needs migration 0045_report_plans.sql run in Supabase.";

interface Row {
  lane: string;
  position: number;
  reels: number | null;
  metrics: string[] | null;
  target: string | null;
  change: string | null;
  updated_by: string | null;
  updated_at: string;
}

/** The saved plan for a period; `ready: false` until the migration is applied. */
export async function readPlan(
  platform: string,
  periodKey: string,
): Promise<{
  ready: boolean;
  rows: PlanRow[];
  updatedBy: string | null;
  updatedAt: string | null;
}> {
  if (!hasDurableStore()) return { ready: false, rows: [], updatedBy: null, updatedAt: null };
  let query = db()
    .from("report_plans")
    .select("lane, position, reels, metrics, target, change, updated_by, updated_at")
    .eq("platform", platform)
    .eq("period_key", periodKey);
  const client = currentClientId();
  if (client) query = query.eq("client_id", client);
  const { data, error } = await query.order("position");
  if (error && schemaNotReady(error))
    return { ready: false, rows: [], updatedBy: null, updatedAt: null };
  if (error) throw new Error(`report_plans read failed: ${error.message}`);
  const rows = (data ?? []) as Row[];
  const latest = rows.reduce<Row | null>(
    (top, row) => (!top || row.updated_at > top.updated_at ? row : top),
    null,
  );
  return {
    ready: true,
    rows: rows.map((row) => ({
      lane: row.lane,
      reels: row.reels,
      metrics: row.metrics ?? [],
      target: row.target ?? "",
      change: row.change ?? "",
    })),
    updatedBy: latest?.updated_by ?? null,
    updatedAt: latest?.updated_at ?? null,
  };
}

/** Replaces the period's plan with these rows, in this order. */
export async function savePlan(input: {
  platform: string;
  periodKey: string;
  rows: PlanRow[];
  staffEmail: string;
}): Promise<void> {
  if (!hasDurableStore()) throw new Error(PLAN_NOT_READY);
  const client = currentClientId();
  let remove = db()
    .from("report_plans")
    .delete()
    .eq("platform", input.platform)
    .eq("period_key", input.periodKey);
  if (client) remove = remove.eq("client_id", client);
  const { error: removeError } = await remove;
  if (removeError && schemaNotReady(removeError)) throw new Error(PLAN_NOT_READY);
  if (removeError) throw new Error(`report_plans save failed: ${removeError.message}`);
  if (!input.rows.length) return;
  const now = new Date().toISOString();
  const { error } = await db()
    .from("report_plans")
    .insert(
      input.rows.map((row, position) => ({
        ...(client ? { client_id: client } : {}),
        platform: input.platform,
        period_key: input.periodKey,
        lane: row.lane,
        position,
        reels: row.reels,
        metrics: row.metrics,
        target: row.target.trim() || null,
        change: row.change.trim() || null,
        updated_by: input.staffEmail,
        updated_at: now,
      })),
    );
  if (error && schemaNotReady(error)) throw new Error(PLAN_NOT_READY);
  if (error) throw new Error(`report_plans save failed: ${error.message}`);
}
