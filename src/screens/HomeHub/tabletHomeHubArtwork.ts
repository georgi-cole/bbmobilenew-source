import { resolveSkinAssetPath, SKIN_REGISTRY, type ThemeKey } from '../../utils/skinAssets'

export function getTabletHomeHubArtwork(theme: ThemeKey | null): string | null {
  if (!theme) return null

  if (theme === 'night') return resolveSkinAssetPath('tablet/violet-haze.webp')
  if (theme === 'day') return resolveSkinAssetPath('tablet/day.webp')
  if (theme === 'weather:rain:any') return resolveSkinAssetPath('tablet/weather-rain-day.webp')

  const entry = SKIN_REGISTRY[theme]
  if (!entry) return null

  const filename = entry.canonicalFile.slice(entry.canonicalFile.lastIndexOf('/') + 1)
  return resolveSkinAssetPath(`tablet/${filename.replace(/(?:-background)?\.[^.]+$/, '.webp')}`)
}

export function isTabletHomeHubArtwork(url: string | null): boolean {
  return url?.startsWith(resolveSkinAssetPath('tablet/')) ?? false
}
