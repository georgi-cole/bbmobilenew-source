create table public.player_reality_previews (
  user_id uuid primary key references auth.users (id) on delete cascade,
  started_at timestamptz not null,
  expires_at timestamptz not null,
  apple_original_transaction_id text unique,
  check (expires_at = started_at + interval '72 hours')
);

alter table public.player_reality_previews enable row level security;
revoke all on table public.player_reality_previews from public, anon, authenticated;
grant select, insert on table public.player_reality_previews to service_role;

comment on table public.player_reality_previews is
  'One Reality Mode preview per player account. Only the authenticated preview Edge Function may grant access.';
