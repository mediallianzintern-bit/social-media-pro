// One lane's row in the plan for the next month or week (8 Dec 2026): what the
// team writes. Client-safe.
export interface PlanRow {
  lane: string;
  reels: number | null;
  /** LaneMetric keys: the metrics this lane is to grow. */
  metrics: string[];
  target: string;
  change: string;
}
