-- Allow each signed-in profile to record its own successful verification of the same store purchase.
alter table public.live_chat_vip_purchases
  drop constraint live_chat_vip_purchases_pkey,
  add constraint live_chat_vip_purchases_pkey primary key (purchase_hash, player_id);

create or replace function public.live_chat_record_vip(p_player uuid, p_purchase_hash text)
returns boolean
language plpgsql security invoker set search_path = ''
as $$
begin
  insert into public.live_chat_vip_purchases (purchase_hash, player_id)
  values (p_purchase_hash, p_player)
  on conflict (purchase_hash, player_id) do update set verified_at = now();
  return found;
end;
$$;
