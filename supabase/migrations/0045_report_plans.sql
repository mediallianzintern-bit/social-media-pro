-- 0045 — the plan for the next month or week, per content lane (8 Dec 2026).
--
-- The last table of the Instagram monthly and weekly reports, laid out like
-- the agency's "Reels Performance" deck: for each lane, how many reels are
-- planned, which metrics to grow, the target and what to change. The lane's
-- score and a suggested target come from the data; these rows hold what the
-- team writes, one plan per client, platform and period (`month:2026-12`,
-- `week:2026-12-07`).
--
-- Only the server reads or writes this: RLS is on with no policies. Rows go
-- with their client when the client is deleted.
--
-- Additive only. Idempotent, and safe to re-run.

create table if not exists public.report_plans (
  id uuid primary key default gen_random_uuid(),
  client_id uuid references public.clients (id) on delete cascade,
  platform text not null default 'instagram',
  period_key text not null,
  lane text not null,
  position integer not null default 0,
  reels integer,
  metrics text[] not null default '{}',
  target text,
  change text,
  updated_by text,
  updated_at timestamptz not null default now()
);

-- New rows without a client are Pritesh's, as on every client-owned table (0040).
do $$
declare
  pritesh uuid;
begin
  select id into pritesh from public.clients where source = 'pro' order by created_at limit 1;
  if pritesh is not null then
    execute format('alter table public.report_plans alter column client_id set default %L', pritesh);
    update public.report_plans set client_id = pritesh where client_id is null;
  end if;
end $$;

create unique index if not exists report_plans_key
  on public.report_plans (client_id, platform, period_key, lane);

alter table public.report_plans enable row level security;
revoke all on public.report_plans from anon, authenticated;
