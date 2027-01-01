import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SKIN_REGISTRY, type ThemeKey } from '../../src/utils/skinAssets'
import {
  getTabletHomeHubArtwork,
  isTabletHomeHubArtwork,
} from '../../src/screens/HomeHub/tabletHomeHubArtwork'

describe('tablet Home Hub artwork', () => {
  it('ships a landscape counterpart for every registered phone background', () => {
    for (const key of Object.keys(SKIN_REGISTRY) as ThemeKey[]) {
      const url = getTabletHomeHubArtwork(key)
      expect(url, key).toContain('assets/skins/tablet/')
      expect(isTabletHomeHubArtwork(url), key).toBe(true)
      const assetPath = url?.slice(url.indexOf('assets/skins/tablet/'))
      expect(assetPath && existsSync(resolve('public', assetPath)), key).toBe(true)
    }
  })

  it('uses Violet Haze for night and gives the legacy rain theme its day artwork', () => {
    expect(getTabletHomeHubArtwork('night')).toMatch(/\/tablet\/violet-haze\.webp$/)
    expect(getTabletHomeHubArtwork('weather:rain:any')).toBe(
      getTabletHomeHubArtwork('weather:rain:day')
    )
    expect(getTabletHomeHubArtwork(null)).toBeNull()
    expect(isTabletHomeHubArtwork('/assets/skins/bg-night.jpg')).toBe(false)
  })
})
