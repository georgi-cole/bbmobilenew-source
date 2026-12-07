import { createContext } from 'react'

export const RealityModePreviewContext = createContext<{
  canClaim: boolean
  expiresAt: number | null
  open: () => void
} | null>(null)
