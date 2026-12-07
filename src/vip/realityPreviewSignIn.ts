const key = 'bbmobilenew:reality-preview-sign-in'

export type RealityPreviewReturnPath = '/' | '/game' | '/store'

export function readRealityPreviewSignIn(): RealityPreviewReturnPath | null {
  try {
    const path = sessionStorage.getItem(key)
    if (path === '/' || path === '/game' || path === '/store') return path
  } catch {
    // An in-app sign-in can still use the current route state.
  }
  return null
}

export function saveRealityPreviewSignIn(path: RealityPreviewReturnPath | null) {
  try {
    if (path) sessionStorage.setItem(key, path)
    else sessionStorage.removeItem(key)
  } catch {
    // The provider keeps the request in memory while the app stays open.
  }
}
