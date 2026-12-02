-- 0044 — time on the app, per person (2 Dec 2026).
--
-- For admins only (Settings › Time on the app). While someone has the app on
-- screen and has clicked, typed, scrolled or touched it in the last 3 minutes,
-- their browser sends one ping a minute. Each ping adds that minute to their
-- current session; a gap of more than 5 minutes starts a new one. A session
-- keeps the minutes spent on each page and on each client account.
--
-- Only the server reads or writes this: RLS is on with no policies, and the
-- function can be run by the service role alone. Who the time belongs to is
-- the signed-in email the server verified, never anything the browser says.
--
-- Additive only. Idempotent, and safe to re-run.

create table if not exists public.activity_sessions (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  started_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  active_seconds integer not null default 0,
  -- {"Instagram": 540, "Ideas": 300}: seconds on each page.
  pages jsonb not null default '{}'::jsonb,
  -- {"Dr. Pritesh Patel": 840}: seconds on each client account.
  clients jsonb not null default '{}'::jsonb
);

create index if not exists activity_sessions_email_seen
  on public.activity_sessions (email, last_seen_at desc);
create index if not exists activity_sessions_started
  on public.activity_sessions (started_at);

alter table public.activity_sessions enable row level security;
revoke all on public.activity_sessions from anon, authenticated;

-- One ping: up to 60 seconds, never more than has passed since the person's
-- last ping, so two open tabs count once, not twice.
create or replace function public.record_activity(
  p_email text,
  p_page text,
  p_client text,
  p_seconds integer
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  open_id uuid;
  open_seen timestamptz;
  credit integer := greatest(0, least(coalesce(p_seconds, 0), 60));
  page text := coalesce(nullif(p_page, ''), 'Other');
  account text := coalesce(nullif(p_client, ''), 'Unknown');
begin
  -- Two tabs pinging at once must not open two sessions.
  perform pg_advisory_xact_lock(hashtext('activity:' || p_email));

  select id, last_seen_at into open_id, open_seen
    from public.activity_sessions
   where email = p_email
     and last_seen_at > now() - interval '5 minutes'
   order by last_seen_at desc
   limit 1;

  if open_id is null then
    insert into public.activity_sessions
      (email, started_at, last_seen_at, active_seconds, pages, clients)
    values (
      p_email,
      now() - make_interval(secs => credit),
      now(),
      credit,
      jsonb_build_object(page, credit),
      jsonb_build_object(account, credit)
    );
  else
    credit := least(credit, greatest(0, floor(extract(epoch from (now() - open_seen)))::integer));
    update public.activity_sessions
       set last_seen_at = now(),
           active_seconds = active_seconds + credit,
           pages = jsonb_set(
             pages, array[page], to_jsonb(coalesce((pages ->> page)::integer, 0) + credit)
           ),
           clients = jsonb_set(
             clients, array[account], to_jsonb(coalesce((clients ->> account)::integer, 0) + credit)
           )
     where id = open_id;
  end if;
end;
$$;

revoke all on function public.record_activity(text, text, text, integer) from public, anon, authenticated;
grant execute on function public.record_activity(text, text, text, integer) to service_role;
