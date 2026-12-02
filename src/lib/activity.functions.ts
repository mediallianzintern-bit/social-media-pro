// Time on the app (server/activity.ts). Every call passes the staff check in
// src/start.ts; who is asking is read from that session, never the request.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** One minute (or less) of use, from the browser's heartbeat. */
export const recordActivity = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        path: z.string().max(300),
        seconds: z.number().int().min(1).max(60),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { recordMinute } = await import("@/server/activity");
    return recordMinute({ ...data, staffEmail: context.staffEmail });
  });

/** The period's time per person. Refused for anyone who is not an admin. */
export const getTeamActivity = createServerFn({ method: "GET" })
  .validator((input: unknown) =>
    z
      .object({ from: day, to: day })
      .refine((range) => range.from <= range.to, "The start must be before the end.")
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { loadTeamActivity } = await import("@/server/activity");
    return loadTeamActivity({ ...data, staffEmail: context.staffEmail });
  });

export const teamActivityQueryOptions = (range: { from: string; to: string }) => ({
  queryKey: ["team-activity", range.from, range.to] as const,
  queryFn: () => getTeamActivity({ data: range }),
  staleTime: 60 * 1000,
});
