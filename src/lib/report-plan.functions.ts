// The report's Plan tab (8 Dec 2026): read and save the team's plan for the
// next month or week, as the client chosen in the switcher.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { clientScope } from "@/lib/client-scope";
import { requireStaff } from "@/lib/require-staff";

const periodKey = z.string().regex(/^(month:\d{4}-\d{2}|week:\d{4}-\d{2}-\d{2})$/);

export const getReportPlan = createServerFn({ method: "GET" })
  .middleware([requireStaff, clientScope])
  .validator((input: unknown) =>
    z.object({ platform: z.literal("instagram"), periodKey }).parse(input),
  )
  .handler(async ({ data }) => {
    const { readPlan } = await import("@/server/report-plans");
    return readPlan(data.platform, data.periodKey);
  });

export const saveReportPlan = createServerFn({ method: "POST" })
  .middleware([requireStaff, clientScope])
  .validator((input: unknown) =>
    z
      .object({
        platform: z.literal("instagram"),
        periodKey,
        rows: z
          .array(
            z.object({
              lane: z.string().min(1).max(120),
              reels: z.number().int().min(0).max(100).nullable(),
              metrics: z.array(z.enum(["reach", "views", "watch", "saves", "engagement"])).max(5),
              target: z.string().max(300),
              change: z.string().max(1000),
            }),
          )
          .max(30),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { savePlan } = await import("@/server/report-plans");
    await savePlan({ ...data, staffEmail: context.staffEmail });
    return { ok: true as const };
  });

export const reportPlanQueryOptions = (periodKey: string) => ({
  queryKey: ["report-plan", "instagram", periodKey] as const,
  queryFn: () => getReportPlan({ data: { platform: "instagram" as const, periodKey } }),
  staleTime: 60 * 1000,
});
