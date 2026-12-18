-- Store verified VIP ownership without retaining a receipt or a purchase token.
create table public.live_chat_vip_purchases (
  purchase_hash text primary key check (purchase_hash ~ '^[0-9a-f]{64}$'),
  player_id uuid not null references auth.users(id) on delete cascade,
  verified_at timestamptz not null default now()
);

create index live_chat_vip_player_idx on public.live_chat_vip_purchases (player_id, verified_at);
alter table public.live_chat_vip_purchases enable row level security;
revoke all on public.live_chat_vip_purchases from public, anon, authenticated;
grant select, insert, update on public.live_chat_vip_purchases to service_role;

create function public.live_chat_has_vip(p_player uuid) returns boolean
language sql stable security invoker set search_path = ''
as $$
  select exists (
    select 1 from public.live_chat_vip_purchases
    where player_id = p_player and verified_at > now() - interval '1 day'
  );
$$;

create function public.live_chat_record_vip(p_player uuid, p_purchase_hash text) returns boolean
language plpgsql security invoker set search_path = ''
as $$
begin
  insert into public.live_chat_vip_purchases (purchase_hash, player_id)
  values (p_purchase_hash, p_player)
  on conflict (purchase_hash) do update set verified_at = now()
  where live_chat_vip_purchases.player_id = excluded.player_id;
  return found;
end;
$$;

revoke all on function public.live_chat_has_vip(uuid) from public, anon, authenticated;
revoke all on function public.live_chat_record_vip(uuid, text) from public, anon, authenticated;
grant execute on function public.live_chat_has_vip(uuid) to service_role;
grant execute on function public.live_chat_record_vip(uuid, text) to service_role;
