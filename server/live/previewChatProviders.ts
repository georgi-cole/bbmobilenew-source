export type LivePreviewChatProvider = 'openai' | 'gemini'
export type LiveGeminiProvider = 'gemini' | 'geminiFlashLite35' | 'geminiFlashPreview'
export type LiveHostedChatProvider = 'openai' | LiveGeminiProvider

export const LIVE_PREVIEW_CHAT_PROVIDERS = Object.freeze({
  geminiFlashLite35: Object.freeze({
    model: 'gemini-3.5-flash-lite',
    endpoint:
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent',
    inputUsdPerMillion: 0.3,
    outputUsdPerMillion: 2.5,
  }),
  geminiFlashPreview: Object.freeze({
    model: 'gemini-3-flash-preview',
    endpoint:
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3-flash-preview:generateContent',
    inputUsdPerMillion: 0.5,
    outputUsdPerMillion: 3,
  }),
  openai: Object.freeze({
    model: 'gpt-5.4-mini-2026-03-17',
    endpoint: 'https://api.openai.com/v1/responses',
    inputUsdPerMillion: 0.75,
    outputUsdPerMillion: 4.5,
  }),
  gemini: Object.freeze({
    model: 'gemini-3.1-flash-lite',
    endpoint:
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent',
    // Eligibility is owned by the Google project, not the key or this request.
    // Use paid text rates as a conservative local estimate even on Free Tier.
    inputUsdPerMillion: 0.25,
    outputUsdPerMillion: 1.5,
  }),
})

// Conservative accounting multiplier, not a quoted exchange rate.
export const LIVE_PREVIEW_CHAT_USD_TO_EUR_MULTIPLIER = 1.25

interface ProviderResult {
  costMicroEur: number | null
  reply: string | null
  reason?: string
  invalidateKey?: boolean
  stop?: 'output_limit' | 'filtered'
}

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

export function isPreviewChatProvider(value: unknown): value is LivePreviewChatProvider {
  return value === 'openai' || value === 'gemini'
}

export function validPreviewChatKey(
  provider: LivePreviewChatProvider,
  value: unknown
): value is string {
  if (typeof value !== 'string') return false
  if (provider === 'openai') return /^sk-[A-Za-z0-9_-]{16,512}$/.test(value)
  // Google authorization keys are opaque and are not all AIza-prefixed.
  // Reject whitespace/control characters and accidental OpenAI credentials.
  return /^[\x21-\x7e]{16,2048}$/.test(value) && !value.startsWith('sk-')
}

export function previewChatProviderRequest(
  provider: LiveHostedChatProvider,
  apiKey: string,
  prompt: { instructions: string; input: string },
  maxOutputTokens: number,
  responseJsonSchema?: Record<string, unknown>,
  openaiProjectId?: string
): { endpoint: string; init: RequestInit } {
  const config = LIVE_PREVIEW_CHAT_PROVIDERS[provider]
  if (provider !== 'openai')
    return {
      endpoint: config.endpoint,
      init: {
        method: 'POST',
        headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: prompt.instructions }] },
          contents: [{ role: 'user', parts: [{ text: prompt.input }] }],
          generationConfig: {
            candidateCount: 1,
            maxOutputTokens,
            responseMimeType: responseJsonSchema ? 'application/json' : 'text/plain',
            ...(responseJsonSchema ? { responseJsonSchema } : {}),
            thinkingConfig: { thinkingLevel: 'MINIMAL', includeThoughts: false },
          },
        }),
      },
    }
  return {
    endpoint: config.endpoint,
    init: {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        ...(openaiProjectId && { 'OpenAI-Project': openaiProjectId }),
      },
      body: JSON.stringify({
        model: config.model,
        instructions: prompt.instructions,
        input: prompt.input,
        reasoning: { effort: 'none' },
        max_output_tokens: maxOutputTokens,
        ...(responseJsonSchema
          ? {
              text: {
                format: {
                  type: 'json_schema',
                  name: 'live_season_reply',
                  strict: true,
                  schema: responseJsonSchema,
                },
              },
            }
          : {}),
        store: false,
      }),
    },
  }
}

function nonnegativeInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) >= 0
}

export function previewChatCost(
  provider: LiveHostedChatProvider,
  input: number,
  output: number
): number | null {
  const config = LIVE_PREVIEW_CHAT_PROVIDERS[provider]
  const amount = Math.ceil(
    (input * config.inputUsdPerMillion + output * config.outputUsdPerMillion) *
      LIVE_PREVIEW_CHAT_USD_TO_EUR_MULTIPLIER
  )
  return nonnegativeInteger(amount) ? amount : null
}

function openAiCost(value: unknown): number | null {
  const usage = object(value)
  if (!nonnegativeInteger(usage?.input_tokens) || !nonnegativeInteger(usage?.output_tokens))
    return null
  return previewChatCost('openai', usage.input_tokens, usage.output_tokens)
}

function geminiCost(provider: LiveGeminiProvider, value: unknown): number | null {
  const usage = object(value)
  if (!usage) return null
  const prompt = usage.promptTokenCount
  const candidates = usage.candidatesTokenCount
  // Protobuf zero-valued optional counters can be absent. Total, when present,
  // detects an unaccounted counter rather than silently underestimating it.
  const thoughts = usage.thoughtsTokenCount ?? 0
  const toolPrompt = usage.toolUsePromptTokenCount ?? 0
  if (
    !nonnegativeInteger(prompt) ||
    prompt === 0 ||
    !nonnegativeInteger(candidates) ||
    !nonnegativeInteger(thoughts) ||
    !nonnegativeInteger(toolPrompt)
  )
    return null
  const input = prompt + toolPrompt
  const output = candidates + thoughts
  const total = input + output
  if (
    !nonnegativeInteger(total) ||
    (usage.totalTokenCount !== undefined && usage.totalTokenCount !== total)
  )
    return null
  // promptTokenCount already includes cached tokens. Counting it at the full
  // input price is conservative; thinking tokens belong to the output price.
  return previewChatCost(provider, input, output)
}

function boundedText(parts: string[]): string | null {
  const text = parts.join('\n').trim()
  return text && text.length <= 8_000 ? text : null
}

function openAiReply(value: unknown): string | null {
  if (!Array.isArray(value)) return null
  const parts: string[] = []
  for (const raw of value) {
    const item = object(raw)
    if (item?.type !== 'message' || item.role !== 'assistant' || !Array.isArray(item.content))
      continue
    for (const rawContent of item.content) {
      const content = object(rawContent)
      if (content?.type === 'output_text' && typeof content.text === 'string')
        parts.push(content.text)
    }
  }
  return boundedText(parts)
}

function geminiReply(value: unknown): string | null {
  if (!Array.isArray(value) || value.length !== 1) return null
  const candidate = object(value[0])
  const content = object(candidate?.content)
  if (
    candidate?.finishReason !== 'STOP' ||
    content?.role !== 'model' ||
    !Array.isArray(content.parts)
  )
    return null
  const parts: string[] = []
  for (const raw of content.parts) {
    const part = object(raw)
    if (part?.thought !== true && typeof part?.text === 'string') parts.push(part.text)
  }
  return boundedText(parts)
}

export function reportsFreeGeminiQuotaExhaustion(data: unknown): boolean {
  const error = object(object(data)?.error)
  const details = Array.isArray(error?.details) ? error.details : []
  return details.some((detail) => {
    const failure = object(detail)
    return (
      failure?.['@type'] === 'type.googleapis.com/google.rpc.QuotaFailure' &&
      Array.isArray(failure.violations) &&
      failure.violations.some((violation: unknown) => {
        const quota = object(violation)
        return (
          /free[_-]?tier/i.test(String(quota?.quotaId ?? quota?.quotaMetric ?? '')) ||
          /free[_-]?tier/i.test(String(quota?.quotaMetric ?? ''))
        )
      })
    )
  })
}

function geminiError(status: number, data: Record<string, unknown> | null): ProviderResult {
  const error = object(data?.error)
  const details = Array.isArray(error?.details) ? error.details.map(object) : []
  const reasons = details.map((detail) => detail?.reason)
  const invalidKey =
    status === 401 ||
    reasons.some((reason) => ['API_KEY_INVALID', 'API_KEY_EXPIRED'].includes(String(reason)))
  const verification =
    error?.status === 'FREE_TIER_VERIFICATION_REQUIRED' ||
    reasons.includes('FREE_TIER_VERIFICATION_REQUIRED')
  const region =
    error?.status === 'FAILED_PRECONDITION' &&
    typeof error.message === 'string' &&
    /country|region|location/i.test(error.message)
  const reason = invalidKey
    ? 'provider_auth_error'
    : verification
      ? 'provider_verification_required'
      : region
        ? 'provider_region_unavailable'
        : status === 403
          ? 'provider_permission_denied'
          : status === 404
            ? 'provider_model_unavailable'
            : status === 402
              ? 'provider_billing_required'
              : status === 429
                ? 'provider_quota_exhausted'
                : 'provider_unavailable'
  // Google documents received HTTP 4xx/5xx as unbilled. Keep the failed request
  // identity, but do not consume the local allowance for a confirmed rejection.
  return {
    costMicroEur: status >= 400 && status < 600 ? 0 : null,
    reply: null,
    reason,
    invalidateKey: invalidKey,
  }
}

export function previewChatProviderResult(
  provider: LiveHostedChatProvider,
  result: { ok: boolean; status: number; data: unknown }
): ProviderResult {
  const data = object(result.data)
  if (provider !== 'openai') {
    if (!result.ok) return geminiError(result.status, data)
    const feedback = object(data?.promptFeedback)
    if (
      typeof feedback?.blockReason === 'string' &&
      ['SAFETY', 'OTHER', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'IMAGE_SAFETY'].includes(
        feedback.blockReason
      ) &&
      (data?.candidates === undefined ||
        (Array.isArray(data.candidates) && data.candidates.length === 0))
    )
      return {
        costMicroEur: 0,
        reply: null,
        reason: 'provider_result_incomplete',
        stop: 'filtered',
      }
    // modelVersion reports the serving version, not necessarily the stable
    // alias. The fixed, non-configurable URL selects the costed model.
    const reply = geminiReply(data?.candidates)
    const usage = object(data?.usageMetadata)
    const finish = Array.isArray(data?.candidates)
      ? object(data.candidates[0])?.finishReason
      : undefined
    return {
      costMicroEur:
        reply && usage?.candidatesTokenCount === 0
          ? null
          : geminiCost(provider, data?.usageMetadata),
      reply,
      ...(finish === 'MAX_TOKENS' && { stop: 'output_limit' }),
      ...(['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII'].includes(
        String(finish)
      ) && { stop: 'filtered' }),
    }
  }
  if (!result.ok) {
    const error = object(data?.error)
    const reason =
      result.status === 401
        ? 'provider_auth_error'
        : result.status === 402 ||
            (result.status === 429 &&
              [
                'insufficient_quota',
                'billing_hard_limit_reached',
                'credit_balance_exhausted',
                'api_key_spend_limit_exceeded',
              ].includes(String(error?.code)))
          ? 'provider_billing_required'
          : result.status === 429
            ? 'provider_rate_limited'
            : 'provider_unavailable'
    return { costMicroEur: null, reply: null, reason, invalidateKey: result.status === 401 }
  }
  const incompleteReason = object(data?.incomplete_details)?.reason
  const refused =
    Array.isArray(data?.output) &&
    data.output.some((item) => {
      const content = object(item)?.content
      return Array.isArray(content) && content.some((part) => object(part)?.type === 'refusal')
    })
  return {
    costMicroEur:
      data?.model === LIVE_PREVIEW_CHAT_PROVIDERS.openai.model ? openAiCost(data.usage) : null,
    reply: data?.status === 'completed' ? openAiReply(data.output) : null,
    ...(data?.status === 'incomplete' &&
      incompleteReason === 'max_output_tokens' && {
        stop: 'output_limit',
      }),
    ...((refused || incompleteReason === 'content_filter') && { stop: 'filtered' }),
  }
}
