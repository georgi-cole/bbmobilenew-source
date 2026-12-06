# Ad revenue rollout

The native AdMob plugin already provides a paid-impression callback for rewarded
and interstitial ads. `ad_revenue_paid` is best-effort impression-level estimated
revenue, not a financial settlement or a purchase conversion.

## Production gate

1. Review and apply `supabase/ad-revenue-rollout.sql` as a recorded migration on
   this game's own production project. Confirm the constraint includes the
   existing event types and `ad_revenue_paid`. The checked-in SQL is a rollout
   proposal, not an already applied migration.
2. Review the store privacy disclosures and existing consent behavior before
   enabling financial measurement. Keep the existing adult opt-in to usage
   measurement and AdMob UMP checks. Do not collect this event from contextual
   child-directed ads or if optional usage measurement is declined.
3. Build a separately configured production release with
   `VITE_AD_REVENUE_ANALYTICS_ENABLED=true`, `VITE_APP_ENVIRONMENT=production`,
   `VITE_BUILD_TARGET=release` and `VITE_ADMOB_MODE=live`, using the actual
   app-specific AdMob ad units. Confirm that the deployed backend supports the
   event before switching on the flag. Keep the flag off for developer, QA,
   internal testing and demo-ad builds.
4. Run `npx vitest run src/services/ads/__tests__/admobBridge.test.ts` and the
   standard PR checks. Use test ads or a registered test device to verify ad
   delivery and reward behavior; never manufacture live ad impressions or
   click live ads for testing. Test callbacks are not production revenue.
5. Verify naturally occurring, consented production impressions appear in
   `player_events`. Compare totals to the AdMob dashboard, allowing for reporting
   lag, precision, consent coverage and missed callbacks. Use the existing distribution classification to exclude known test and unclassified installations.

## Stored fields

The event uses the existing pseudonymous installation analytics identity and
stores ad format, internal placement, value in currency micros (one million
micros per currency unit), currency code and SDK precision. It does not transmit
native response identifiers, ad unit IDs, device advertising IDs or purchase
tokens. One observed paid callback is allowed per full-screen ad request.
A dismissal or rewarded-ad completion alone is not a revenue event. The event
goes only to the backend subscriber, not sampled remote telemetry.

If tracking is disabled or consent withdrawn, queued revenue events are not
eligible for upload. Previously delivered events remain subject to the existing
data retention and deletion process.

## Read-only reconciliation

Run as an authorized operator, not through the player client:

```sql
select
  properties ->> 'currency' as currency,
  properties ->> 'precision' as sdk_precision,
  count(*) as observed_paid_impressions,
  sum((properties ->> 'value_micros')::numeric) / 1000000
    as estimated_ad_revenue
from public.player_events
where name = 'ad_revenue_paid'
  and properties ->> 'app_environment' = 'production'
  and traffic_class = 'production'
  and received_at >= now() - interval '30 days'
group by 1, 2
order by 1, 2;
```

Do not sum different currencies or treat client telemetry as an authoritative
ledger. Reconcile native purchase proceeds and refunds against Google Play /
App Store financial reports, and AdMob earnings against finalized network
reports. Google Ads should initially observe native Google Play purchase
conversions as secondary actions, with actual purchase values; do not also
import client checkout completion as a monetary purchase. Ad-revenue events
are not automatically imported into Google Ads by this change. Do not switch to
value-based bidding until a supported attribution path and sufficient
representative cohorts have been verified.
