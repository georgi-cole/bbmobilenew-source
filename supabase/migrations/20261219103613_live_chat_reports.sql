create table public.live_chat_reports (
  reporter_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  surface text not null check (surface in ('social', 'confessional')),
  message_id text not null check (char_length(btrim(message_id)) between 1 and 200),
  reply_text text not null check (char_length(btrim(reply_text)) between 1 and 2000),
  created_at timestamptz not null default now(),
  primary key (reporter_id, surface, message_id)
);

alter table public.live_chat_reports enable row level security;

revoke all on public.live_chat_reports from public, anon, authenticated;
grant insert (surface, message_id, reply_text) on public.live_chat_reports to authenticated;
grant select on public.live_chat_reports to service_role;

create policy "Signed-in players can report a reply" on public.live_chat_reports
  for insert to authenticated
  with check (
    reporter_id = (select auth.uid())
    and (select auth.jwt() -> 'is_anonymous') = 'false'::jsonb
  );
