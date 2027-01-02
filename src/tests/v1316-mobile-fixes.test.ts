import { describe, expect, it } from 'vitest'
import { computeMobileInsets, type MobileInsetInput } from '../view/mobileInsets'

const BASE: MobileInsetInput = {
  isMobile: true,
  isPhone: true,
  hasNativeChrome: false,
  hostRect: { top: 0, bottom: 844, height: 844 },
  navbarRects: [],
  toolbarRects: [],
  headerRects: [],
  visualViewport: { height: 844, offsetTop: 0 },
  windowInnerHeight: 844,
  baselineHeight: 844,
  baselineHostHeight: 844,
  hasFocusedInput: false,
  envTop: 0,
  envBottom: 34,
  envLeft: 0,
  envRight: 0,
  obsSafeBottom: 0,
  obsToolbarHeight: 0,
}

describe('v1.3.16 Android keyboard overlap & Capacitor resize fixes', () => {
  it('returns keyboardHeight=0 and bottom=0 when Obsidian already shrunk Android main-tab hostRect to vvBottom', () => {
    const res = computeMobileInsets({
      ...BASE,
      hostRect: { top: 90, bottom: 520, height: 430 },
      visualViewport: { height: 520, offsetTop: 0 },
      windowInnerHeight: 844,
      baselineHeight: 844,
      baselineHostHeight: 754,
      hasFocusedInput: true,
      navbarRects: [{ top: 758, bottom: 816, height: 58 }],
      envBottom: 24,
    })
    expect(res.keyboardOpen).toBe(true)
    expect(res.keyboardHeight).toBe(0)
    expect(res.bottom).toBe(0)
  })

  it('returns exact keyboard overlap when mobile sidebar drawer stays full-height behind the keyboard', () => {
    const res = computeMobileInsets({
      ...BASE,
      hostRect: { top: 0, bottom: 844, height: 844 },
      visualViewport: { height: 520, offsetTop: 0 },
      windowInnerHeight: 844,
      baselineHeight: 844,
      baselineHostHeight: 844,
      hasFocusedInput: true,
      navbarRects: [{ top: 758, bottom: 816, height: 58 }],
      envBottom: 24,
    })
    expect(res.keyboardOpen).toBe(true)
    expect(res.keyboardHeight).toBe(324)
    expect(res.bottom).toBe(324)
  })

  it('detects keyboard open via baselineHostHeight shrink even when visualViewport reports full height', () => {
    const res = computeMobileInsets({
      ...BASE,
      hostRect: { top: 84, bottom: 514, height: 430 },
      visualViewport: { height: 844, offsetTop: 0 },
      windowInnerHeight: 844,
      baselineHeight: 844,
      baselineHostHeight: 760,
      hasFocusedInput: true,
      navbarRects: [{ top: 758, bottom: 816, height: 58 }],
      envBottom: 24,
    })
    expect(res.keyboardOpen).toBe(true)
    expect(res.keyboardHeight).toBe(0)
    expect(res.bottom).toBe(0)
  })
})
