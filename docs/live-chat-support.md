# Restore Live Chat

## Restore one account

Live Chat strikes are recorded against the signed-in account in each game's Supabase project. Scripted play stays available. A suspended player can send a screenshot of the conversation to support@kolequant.xyz. Verify the player's account in the project for the game they report before resetting the strikes.

Open the game's project in the Supabase Dashboard, then choose Authentication → Users. Find the signed-in email from the support case. Apple sign-ins may use a relay email. Use the same project's SQL Editor → New query to check the account and its strikes.

```sql
select u.id, u.email, coalesce(s.strikes, 0) as strikes
from auth.users u
left join public.live_chat_safety_accounts s on s.player_id = u.id
where lower(u.email) = lower('<account email>');
```

Use the matching account UUID.

```sql
select public.restore_live_chat_access('<account UUID>'::uuid);
```

A result of `true` confirms the reset. `false` means there were no outstanding strikes for that UUID. In Social → Live Chat, select **Check Live Chat** or reopen Social. The player's conversation, resources, and saved season stay in place.

The project owner runs the restore query. The account audit records the restoration time and count. Moderation uses fingerprints, and repeat strikes require previously delivered turns in the same conversation.

## Restore shared service capacity

In Supabase → Edge Functions → `live-season` → Logs, look for the structured `service`, `operation`, and `reason` fields. `global_budget_limit` is shared capacity. `season_budget_limit` is a limit for the active season. For `provider_auth_error`, check the Gemini credential in Edge Function secrets and replace it with a working key if needed.

For `global_budget_limit` and `accounting_frozen`, inspect the ledger in SQL Editor.

```sql
select revision, state->'committed' as lifetime_estimate,
  state->'dailyLimit' as utc_daily_limit, state->'dailyBudget' as utc_daily_usage,
  state->'frozen' as accounting_frozen
from big_eye_live.accounting where singleton;
```

Shared daily capacity, when configured, renews at midnight UTC. To configure or change the limit to an approved amount, the project owner calls `set_live_chat_daily_budget` with millionths of a euro. For example, `select public.set_live_chat_daily_budget(600000);` sets an estimated €0.60 per UTC day. The function includes already committed usage for today and preserves the lifetime ledger. The per-season caps and unresolved holds continue to apply.

For `accounting_frozen`, inspect the relevant `state->'budget'->'breaches'` in `big_eye_live.seasons` and reconcile the provider usage first. After reviewing the cause and the displayed revision, the project owner can run `select public.resume_live_chat_after_accounting_review(<revision>);`. If it returns `false`, check the revision and any in-flight provider calls before trying again. Affected seasons keep their own breach records, and player data stays available.

Apply the Live Chat recovery migration in the game's project before deploying its updated Edge Function.

## VIP replies and rewarded ads

VIP has 22 replies on a game day with eight or more active housemates, 18 with five to seven, and 15 with four or fewer. Social, alliance, and Confessional replies share this allowance. The first five Social turns per game day use no Energy. Later delivered Social turns spend one. All player-requested replies, including bonus replies, count toward 90 per signed-in account per UTC day. Automatic openers use their existing allowance.

In Live Chat, eligible players can recharge three temporary Social Energy by watching an ad, up to five times per UTC day. A recharge prompted at the VIP game-day reply limit also earns three replies for that same game day after AdMob confirms it. To activate the reply reward, set `LIVE_CHAT_REWARDED_AD_UNITS` to the verified rewarded units' numeric IDs and configure each unit's verified callback URL as `/functions/v1/live-season/admob-reward` on the project's Supabase origin. The iOS internal TestFlight workflow can select Google demo ads for Energy recharge testing. Verified reply rewards use the configured live units and the signed AdMob callback.

The OpenAI route uses `LIVE_OPENAI_PROMO_API_KEY` from the organization linked to the grant. It can reuse `OPENAI_API_KEY` when `LIVE_OPENAI_SUBSCRIPTION_FALLBACK` is `true`. The grant must name the funded project, and the gateway sends that project with every request. To activate a grant, the owner runs `select public.set_live_chat_openai_promo_grant('<project ID>', <amount>, '<stop time>'::timestamptz);`. Confirm the current promotional balance and use a conservative amount in millionths of a euro. Use the grant expiry or an earlier stop time for a playtest.

Gemini models require a separately verified credit-backed project configured as `LIVE_GEMINI_PROMO_API_KEY`. The owner enables its grant with `select public.set_live_chat_promo_grant('gemini', <amount>, '<expiry>'::timestamptz);`. Each route reserves against its own grant and stops at its limit or stop time. Shared UTC daily capacity is available as an additional limit.

Apply the reply allowance and OpenAI project migrations before deploying the gateway. Confirmed ad credit is recorded once per AdMob transaction and is available when the player next checks Live Chat. Saved games retain completed interactions when the service reaches its allowance.
