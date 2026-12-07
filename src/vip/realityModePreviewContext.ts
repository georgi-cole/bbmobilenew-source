import { createContext } from 'react'

export const RealityModePreviewContext = createContext<{
  canClaim: boolean
  shouldOfferAfterEviction: boolean
  isOpen: boolean
  expiresAt: number | null
  open: () => void
  cancelSignIn: () => void
} | null>(null)
