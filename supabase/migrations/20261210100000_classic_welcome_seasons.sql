create table public.classic_welcome_seasons (
  user_id uuid primary key references auth.users(id) on delete cascade,
  season_id uuid not null unique,
  claimed_at timestamptz not null default now()
);

alter table public.classic_welcome_seasons enable row level security;
revoke all on table public.classic_welcome_seasons from anon, authenticated;
grant select, insert on table public.classic_welcome_seasons to service_role;
