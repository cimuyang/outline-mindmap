import { describe, expect, it } from 'vitest'
import { DEFAULT_WHEEL_BINDINGS, normalizeWheelBindings } from '../settings/ViewPreferences'
import { computeMobileInsets, type MobileInsetInput } from '../view/mobileInsets'

const BASE_INSET_INPUT: MobileInsetInput = {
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
  hasFocusedInput: false,
  envTop: 0,
  envBottom: 34,
  envLeft: 0,
  envRight: 0,
  obsSafeBottom: 0,
  obsToolbarHeight: 0,
}

describe('computeMobileInsets', () => {
  it('returns zeroes on desktop regardless of other fields', () => {
    expect(
      computeMobileInsets({
        ...BASE_INSET_INPUT,
        isMobile: false,
        navbarRects: [{ top: 760, bottom: 840, height: 80 }],
        envBottom: 34,
        envLeft: 44,
      }),
    ).toEqual({
      top: 0,
      bottom: 0,
      left: 0,
      right: 0,
      keyboardOpen: false,
      keyboardHeight: 0,
    })
  })

  it('measures iPhone floating .mobile-navbar overlap accurately', () => {
    const res = computeMobileInsets({
      ...BASE_INSET_INPUT,
      navbarRects: [{ top: 758, bottom: 816, height: 58 }],
    })
    expect(res.bottom).toBe(86)
    expect(res.keyboardOpen).toBe(false)
  })

  it('handles iPhone Native Chrome fallback when navbar is rendered outside WebView', () => {
    const fallback = computeMobileInsets({
      ...BASE_INSET_INPUT,
      hasNativeChrome: true,
      envBottom: 34,
      obsSafeBottom: 34,
      obsToolbarHeight: 0,
    })
    expect(fallback.bottom).toBe(98)

    const customToolbar = computeMobileInsets({
      ...BASE_INSET_INPUT,
      hasNativeChrome: true,
      envBottom: 34,
      obsSafeBottom: 34,
      obsToolbarHeight: 56,
    })
    expect(customToolbar.bottom).toBe(102)

    const alreadyIncludesBar = computeMobileInsets({
      ...BASE_INSET_INPUT,
      hasNativeChrome: true,
      envBottom: 34,
      obsSafeBottom: 92,
    })
    expect(alreadyIncludesBar.bottom).toBe(92)
  })

  it('returns 0 overlap on tablets and Android docked navbars outside hostRect', () => {
    const tablet = computeMobileInsets({
      ...BASE_INSET_INPUT,
      isPhone: false,
      hasNativeChrome: true,
      envBottom: 20,
      obsSafeBottom: 20,
    })
    expect(tablet.bottom).toBe(20)

    const androidDocked = computeMobileInsets({
      ...BASE_INSET_INPUT,
      isPhone: true,
      hostRect: { top: 0, bottom: 720, height: 720 },
      navbarRects: [{ top: 720, bottom: 776, height: 56 }],
      envBottom: 0,
    })
    expect(androidDocked.bottom).toBe(0)
  })

  it('avoids double-counting navbar or Home Indicator when iOS keyboard is open', () => {
    const res = computeMobileInsets({
      ...BASE_INSET_INPUT,
      visualViewport: { height: 510, offsetTop: 0 },
      navbarRects: [{ top: 758, bottom: 816, height: 58 }],
      toolbarRects: [{ top: 466, bottom: 510, height: 44 }],
      envBottom: 34,
      obsSafeBottom: 92,
    })
    expect(res.keyboardOpen).toBe(true)
    expect(res.keyboardHeight).toBe(334)
    expect(res.bottom).toBe(334 + 44)
  })

  it('detects Android adjustResize keyboard shrink and drops hidden navbar overlap', () => {
    const res = computeMobileInsets({
      ...BASE_INSET_INPUT,
      hostRect: { top: 0, bottom: 520, height: 520 },
      visualViewport: { height: 520, offsetTop: 0 },
      windowInnerHeight: 520,
      baselineHeight: 844,
      hasFocusedInput: true,
      navbarRects: [{ top: 440, bottom: 500, height: 60 }],
      envBottom: 24,
    })
    expect(res.keyboardOpen).toBe(true)
    expect(res.keyboardHeight).toBe(0)
    expect(res.bottom).toBe(0)
  })

  it('captures landscape left/right safe areas and floating header overlap', () => {
    const res = computeMobileInsets({
      ...BASE_INSET_INPUT,
      hostRect: { top: 0, bottom: 390, height: 390 },
      headerRects: [{ top: 0, bottom: 48, height: 48 }],
      envLeft: 44,
      envRight: 44,
      envBottom: 21,
      windowInnerHeight: 390,
      baselineHeight: 390,
      visualViewport: { height: 390, offsetTop: 0 },
    })
    expect(res.top).toBe(48)
    expect(res.left).toBe(44)
    expect(res.right).toBe(44)
    expect(res.bottom).toBe(21)
  })
})

describe('wheel settings normalization', () => {
  it('defaults to plain pan-y, ctrl zoom, shift pan-x', () => {
    expect(normalizeWheelBindings(null)).toEqual(DEFAULT_WHEEL_BINDINGS)
    expect(DEFAULT_WHEEL_BINDINGS).toEqual({
      plain: 'pan-y',
      ctrl: 'zoom',
      shift: 'pan-x',
    })
  })

  it('preserves valid custom bindings and sanitizes invalid entries', () => {
    expect(
      normalizeWheelBindings({ plain: 'zoom', ctrl: 'pan-y', shift: 'pan-x' }),
    ).toEqual({
      plain: 'zoom',
      ctrl: 'pan-y',
      shift: 'pan-x',
    })

    expect(
      normalizeWheelBindings({ plain: 'bogus', ctrl: 123, shift: 'zoom' }),
    ).toEqual({
      plain: 'pan-y',
      ctrl: 'zoom',
      shift: 'zoom',
    })
  })
})
