create function public.set_live_chat_openai_promo_grant(
  p_project_id text,
  p_limit_micro_eur bigint,
  p_expires_at timestamptz
) returns void
language plpgsql security invoker set search_path = ''
as $$
begin
  if p_project_id is null or length(p_project_id) > 128 or p_project_id !~ '^proj_[A-Za-z0-9]+$'
    then raise exception 'Enter the OpenAI project ID for the verified grant'; end if;

  perform public.set_live_chat_promo_grant('openai', p_limit_micro_eur, p_expires_at);
  update big_eye_live.accounting
    set state = pg_catalog.jsonb_set(state, '{promoGrant,projectId}', pg_catalog.to_jsonb(p_project_id))
    where singleton;
end;
$$;

revoke all on function public.set_live_chat_openai_promo_grant(text, bigint, timestamptz)
  from public, anon, authenticated, service_role;
