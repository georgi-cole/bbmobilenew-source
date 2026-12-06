const PURCHASE_FAILURE_REASONS = [
  'cancelled',
  'pending',
  'product_unavailable',
  'billing_unavailable',
  'billing_disconnected',
  'billing_error',
  'ownership_unconfirmed',
  'unknown',
] as const

export type PurchaseFailureReason = (typeof PURCHASE_FAILURE_REASONS)[number]

export function isPurchaseFailureReason(value: unknown): value is PurchaseFailureReason {
  return PURCHASE_FAILURE_REASONS.some((reason) => reason === value)
}

/** Classify known store responses without exporting messages, tokens, or order identifiers. */
export function classifyPurchaseFailure(error: unknown): PurchaseFailureReason {
  const details =
    error && typeof error === 'object' ? (error as { code?: unknown; message?: unknown }) : {}
  const code = typeof details.code === 'string' ? details.code.toUpperCase() : ''
  const message =
    typeof error === 'string'
      ? error
      : typeof details.message === 'string'
        ? details.message
        : ''

  switch (code) {
    case 'USER_CANCELED':
    case 'USER_CANCELLED':
    case 'PAYMENT_CANCELED':
    case 'PAYMENT_CANCELLED':
      return 'cancelled'
    case 'PURCHASE_PENDING':
    case 'PAYMENT_PENDING':
    case 'PENDING':
      return 'pending'
    case 'ITEM_UNAVAILABLE':
      return 'product_unavailable'
    case 'BILLING_UNAVAILABLE':
    case 'SERVICE_UNAVAILABLE':
    case 'FEATURE_NOT_SUPPORTED':
      return 'billing_unavailable'
    case 'SERVICE_DISCONNECTED':
      return 'billing_disconnected'
    case 'DEVELOPER_ERROR':
    case 'NETWORK_ERROR':
      return 'billing_error'
    case 'OWNERSHIP_UNCONFIRMED':
    case 'ITEM_ALREADY_OWNED':
      return 'ownership_unconfirmed'
  }

  if (
    /\b(?:purchase|payment|transaction|checkout|user)(?: is| was)? cancel(?:l)?ed\b|\bcancel(?:l)?ed by (?:the )?user\b/i.test(
      message
    )
  )
    return 'cancelled'
  if (
    /\b(?:purchase|payment|transaction)(?: is| was)? pending\b|pending approval|ask to buy/i.test(
      message
    )
  )
    return 'pending'
  if (
    /SERVICE_DISCONNECTED|billing service disconnected|service connection is disconnected/i.test(
      message
    )
  )
    return 'billing_disconnected'
  if (
    /product not found|cannot find product|offer token not found|no one-time purchase offer details|item is not available|product is unavailable/i.test(
      message
    )
  )
    return 'product_unavailable'
  if (
    /billing (?:is )?(?:unavailable|not supported)|store unavailable|store could not be reached/i.test(
      message
    )
  )
    return 'billing_unavailable'
  if (/did not return this purchase as owned|has not confirmed this payment/i.test(message))
    return 'ownership_unconfirmed'
  return 'unknown'
}
