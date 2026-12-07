import { createClient } from 'npm:@supabase/supabase-js@2.118.0'
import { corsHeaders } from 'npm:@supabase/supabase-js@2.118.0/cors'
import { Environment, SignedDataVerifier } from 'npm:@apple/app-store-server-library@3.1.0'
import { Buffer } from 'node:buffer'

const headers = { ...corsHeaders, 'Cache-Control': 'no-store' }
const productId = 'com.georgicole.thebigeye.realitymode.3daytrial'
const duration = 72 * 60 * 60 * 1000

function respond(body: Record<string, unknown>, status = 200) {
  return Response.json(body, { status, headers })
}

function requiredEnv(name: string) {
  const value = Deno.env.get(name)
  if (!value) throw new Error('Missing preview service configuration.')
  return value
}

function appleVerifier() {
  const appId = Number(requiredEnv('REALITY_PREVIEW_APPLE_APP_ID'))
  if (!Number.isSafeInteger(appId) || appId <= 0) throw new Error('Missing App Store app ID.')
  const roots = requiredEnv('REALITY_PREVIEW_APPLE_ROOT_CA_BASE64')
    .split(',')
    .map((certificate) => Buffer.from(certificate.trim(), 'base64'))
  return new SignedDataVerifier(
    roots,
    true,
    Deno.env.get('REALITY_PREVIEW_APPLE_SANDBOX') === 'true'
      ? Environment.SANDBOX
      : Environment.PRODUCTION,
    'com.georgicole.thebigeye',
    appId
  )
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers })
  if (request.method !== 'POST') return respond({ error: 'METHOD_NOT_ALLOWED' }, 405)
  const body = await request.json().catch(() => null)
  if (!body || (body.platform !== 'ios' && body.platform !== 'android')) {
    return respond({ error: 'INVALID_REQUEST' }, 400)
  }
  const available =
    Deno.env.get(
      body.platform === 'ios' ? 'REALITY_PREVIEW_IOS_ENABLED' : 'REALITY_PREVIEW_ANDROID_ENABLED'
    ) === 'true'
  if (body.action === 'availability') return respond({ available })
  if (body.action !== 'status' && body.action !== 'claim') {
    return respond({ error: 'INVALID_REQUEST' }, 400)
  }
  const accessToken = request.headers.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1]
  if (!accessToken) return respond({ error: 'SIGN_IN_REQUIRED' }, 401)

  try {
    const admin = createClient(
      requiredEnv('SUPABASE_URL'),
      requiredEnv('SUPABASE_SERVICE_ROLE_KEY'),
      {
        auth: { persistSession: false, autoRefreshToken: false },
      }
    )
    const {
      data: { user },
      error: authError,
    } = await admin.auth.getUser(accessToken)
    if (authError || !user) return respond({ error: 'SIGN_IN_REQUIRED' }, 401)
    if (
      !user.email_confirmed_at ||
      user.is_anonymous ||
      user.app_metadata.player_analytics_admin === true
    ) {
      return respond({ error: 'ACCOUNT_INELIGIBLE' }, 403)
    }

    const previews = admin.from('player_reality_previews')
    const getPreview = () => previews.select('expires_at').eq('user_id', user.id).maybeSingle()
    const { data: existing, error: readError } = await getPreview()
    if (readError) throw readError
    if (existing || body.action === 'status') {
      return respond({ expiresAt: existing?.expires_at ?? null, serverNow: Date.now() })
    }
    if (!available) return respond({ error: 'CLAIMS_DISABLED' }, 409)

    let startedAt = Date.now()
    let appleOriginalTransactionId: string | null = null
    if (body.platform === 'ios') {
      if (typeof body.signedTransaction !== 'string' || body.signedTransaction.length > 16000) {
        return respond({ error: 'APP_STORE_TRANSACTION_REQUIRED' }, 400)
      }
      const verifier = appleVerifier()
      const transaction = await verifier
        .verifyAndDecodeTransaction(body.signedTransaction)
        .catch(() => null)
      if (
        !transaction ||
        transaction.productId !== productId ||
        transaction.type !== 'Non-Consumable' ||
        transaction.appAccountToken?.toLowerCase() !== user.id.toLowerCase() ||
        transaction.revocationDate != null ||
        (transaction.price != null && transaction.price !== 0) ||
        !transaction.originalTransactionId ||
        !transaction.originalPurchaseDate ||
        transaction.originalPurchaseDate > Date.now()
      ) {
        return respond({ error: 'APP_STORE_TRANSACTION_INVALID' }, 400)
      }
      startedAt = transaction.originalPurchaseDate
      appleOriginalTransactionId = transaction.originalTransactionId
    }

    const { error: insertError } = await previews.upsert(
      {
        user_id: user.id,
        started_at: new Date(startedAt).toISOString(),
        expires_at: new Date(startedAt + duration).toISOString(),
        apple_original_transaction_id: appleOriginalTransactionId,
      },
      { onConflict: 'user_id', ignoreDuplicates: true }
    )
    if (insertError) throw insertError
    const { data: saved, error: savedError } = await getPreview()
    if (savedError || !saved) throw new Error('Preview claim was not saved.')
    return respond({ expiresAt: saved.expires_at, serverNow: Date.now() })
  } catch {
    return respond({ error: 'PREVIEW_UNAVAILABLE' }, 503)
  }
})
