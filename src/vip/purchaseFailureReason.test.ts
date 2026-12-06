import { describe, expect, it } from 'vitest'
import { sanitizeAnalyticsEvent } from '../services/backend/analyticsSchema'
import { classifyPurchaseFailure, type PurchaseFailureReason } from './purchaseFailureReason'

describe('purchase failure analytics', () => {
  const cases: Array<[unknown, PurchaseFailureReason]> = [
    [{ code: 'USER_CANCELED', message: 'Sensitive store details' }, 'cancelled'],
    [new Error('Purchase cancelled.'), 'cancelled'],
    [new Error('Purchase pending approval.'), 'pending'],
    [new Error('Transaction pending'), 'pending'],
    [{ code: 'ITEM_UNAVAILABLE' }, 'product_unavailable'],
    [{ code: 'BILLING_UNAVAILABLE' }, 'billing_unavailable'],
    [{ code: 'SERVICE_DISCONNECTED' }, 'billing_disconnected'],
    [{ code: 'DEVELOPER_ERROR' }, 'billing_error'],
    [
      { code: 'OWNERSHIP_UNCONFIRMED', message: 'Your payment is pending.' },
      'ownership_unconfirmed',
    ],
    [new Error('Unknown store error with private details'), 'unknown'],
    [null, 'unknown'],
  ]

  it.each(cases)('classifies known store responses (%s)', (error, expected) => {
    expect(classifyPurchaseFailure(error)).toBe(expected)
  })

  it('accepts only a bounded reason and does not transmit messages or transaction data', () => {
    const event = {
      name: 'store_purchase_failed',
      occurredAt: '2026-12-06T12:00:00Z',
      sessionId: 'session',
      properties: {
        product_key: 'vip',
        failure_reason: 'cancelled',
        message: 'private order details',
        purchase_token: 'private-token',
      },
    }
    expect(sanitizeAnalyticsEvent(event)?.properties).toEqual({
      product_key: 'vip',
      failure_reason: 'cancelled',
    })
    expect(
      sanitizeAnalyticsEvent({
        ...event,
        properties: { ...event.properties, failure_reason: 'arbitrary text' },
      })?.properties
    ).toEqual({ product_key: 'vip' })
  })
})
