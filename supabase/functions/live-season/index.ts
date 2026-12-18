import { createAppleVipVerifier } from '../_shared/appleLiveVip.ts'
import { createLiveVipVerifier, liveVipProductIds } from '../_shared/liveVip.mjs'
import { createHostedSeasonChat } from '../../../server/live/hostedSeasonChat.ts'
import { createHostedSeasonStore } from '../../../server/live/hostedSeasonStore.ts'
import { createLivePlayerAuth } from '../../../server/live/testerAuth.ts'

function projectKey(mapName: string, prefix: string, legacyName: string) {
  const values: unknown[] = Object.values(JSON.parse(Deno.env.get(mapName) ?? '{}'))
  return (
    values.find((key): key is string => typeof key === 'string' && key.startsWith(prefix)) ??
    Deno.env.get(legacyName) ??
    ''
  )
}

function createHandler(): (request: Request) => Response | Promise<Response> {
  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
    const store = createHostedSeasonStore(
      supabaseUrl,
      projectKey('SUPABASE_SECRET_KEYS', 'sb_secret_', 'SUPABASE_SERVICE_ROLE_KEY')
    )
    return createHostedSeasonChat({
      store,
      verifyVip: createLiveVipVerifier({
        bundleId: 'com.georgicole.thebigeye',
        productIds: liveVipProductIds(Deno.env.get('LIVE_VIP_PRODUCT_ID')),
        verifyApple: createAppleVipVerifier('com.georgicole.thebigeye', 6828006735),
        googleKey: Deno.env.get('LIVE_VIP_GOOGLE_PLAY_KEY'),
      }),
      authenticateTester: createLivePlayerAuth({
        supabaseUrl,
        publishableKey: projectKey(
          'SUPABASE_PUBLISHABLE_KEYS',
          'sb_publishable_',
          'SUPABASE_ANON_KEY'
        ),
      }),
      geminiKey: Deno.env.get('BIG_EYE_LIVE_GEMINI_KEY')?.trim() ?? '',
      geminiFallbacks: ['geminiFlashLite35', 'geminiFlashPreview'],
      openaiKey:
        Deno.env.get('LIVE_OPENAI_SUBSCRIPTION_FALLBACK') === 'true'
          ? Deno.env.get('OPENAI_API_KEY')?.trim()
          : undefined,
    })
  } catch {
    return () =>
      Response.json(
        { status: 'rejected', reason: 'service_unavailable' },
        {
          status: 503,
          headers: { 'cache-control': 'no-store' },
        }
      )
  }
}

Deno.serve(createHandler())
