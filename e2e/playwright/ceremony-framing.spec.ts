import { expect, test } from './support/test'

test('landscape ceremonies keep nominees on their platforms and the cast inside the shot', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 624 })
  await page.goto('./#/twists-test')
  const moduleBase = new URL('./', page.url()).href
  const frames = await page.evaluate(async (base) => {
    const filmBase = `${base}src/cinematic/ceremonies/`
    const { createClip } = (await import(
      `${filmBase}renderer.js`
    )) as typeof import('../../src/cinematic/ceremonies/renderer')
    const { default: cast } = (await import(`${filmBase}cast.json?import`)) as {
      default: typeof import('../../src/cinematic/ceremonies/cast.json')
    }
    const finn = cast.characters.find((member) => member.id === 'finn')!
    const kai = cast.characters.find((member) => member.id === 'kai')!
    const remy = cast.characters.find((member) => member.id === 'remy')!
    document.documentElement.style.setProperty('--game-cinematic-width', '1216px')
    document.documentElement.style.setProperty('--game-cinematic-height', '594px')

    const shots = [
      { scene: 'nominations', time: 7000, actors: '.nom-person', detail: { nomineeCount: 2 } },
      { scene: 'nominations', time: 6900, actors: '.nom-person', detail: { nomineeCount: 3 } },
      { scene: 'ambush', time: 2350, actors: '.shot-wide .cine-body' },
      { scene: 'ambush', time: 4550, actors: '.shot-detail .cine-body' },
      { scene: 'exit', time: 1100, actors: '.departure-near' },
    ]

    const frames = []
    for (const shot of shots) {
      const clip = createClip()
      try {
        await clip.prepare(
          shot.scene,
          { a: finn, b: kai, c: shot.detail?.nomineeCount === 2 ? kai : remy },
          undefined,
          shot.detail
        )
        clip.mount(
          document.body,
          () => {},
          () => {}
        )
        clip.seek(shot.time)
        const scene = clip.root!
        const stage = scene.getBoundingClientRect()
        const actorBounds = Array.from(
          scene.querySelectorAll<HTMLElement>(shot.actors),
          (actor) => {
            const box = actor.getBoundingClientRect()
            const platform = actor.parentElement
              ?.querySelector('.nom-platform')
              ?.getBoundingClientRect()
            const feetY = parseFloat(actor.style.getPropertyValue('--feet-y')) / 100
            return {
              clearance: Math.min(
                box.top - stage.top,
                box.left - stage.left,
                stage.right - box.right,
                stage.bottom - box.bottom
              ),
              footGap: platform
                ? box.top + box.height * feetY - (platform.top + 0.16 * platform.width)
                : null,
              centerGap: platform
                ? box.left + box.width / 2 - (platform.left + platform.width / 2)
                : null,
            }
          }
        )
        frames.push({ scene: shot.scene, time: shot.time, actorBounds })
      } finally {
        clip.stop()
      }
    }
    return frames
  }, moduleBase)

  expect(frames.map(({ actorBounds }) => actorBounds.length)).toEqual([2, 3, 2, 3, 1])
  for (const { scene, time, actorBounds } of frames) {
    for (const { clearance, footGap, centerGap } of actorBounds) {
      expect(clearance, `${scene} at ${time}ms`).toBeGreaterThan(16)
      if (footGap !== null) expect(Math.abs(footGap)).toBeLessThan(1)
      if (centerGap !== null) expect(Math.abs(centerGap)).toBeLessThan(1)
    }
  }
})
