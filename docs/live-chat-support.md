# Restore Live Chat access

Live Chat strikes are recorded against the signed-in account in each game's Supabase project. Scripted play stays available. A suspended player can send a screenshot of the conversation to support@kolequant.xyz. Verify the player's account in the project for the game they report before resetting the strikes.

In that project's SQL Editor, look up the account using the email in the support case. For Apple accounts, use the relay email shown in Supabase Auth if applicable.

```sql
select id, email from auth.users where lower(email) = lower('<account email>');
```

Use the matching account UUID.

```sql
select public.restore_live_chat_access('<account UUID>'::uuid);
```

A result of `true` confirms the reset. A result of `false` means the account has no outstanding strikes. The player can reopen Social or restart the app to refresh Live Chat availability. No new season or player profile is required.

Apply the Live Chat safety migration in each game's project before deploying its updated Edge Function. Players cannot call the restore function. The moderation ledger retains fingerprints and decisions for retry handling and does not store raw message text.
