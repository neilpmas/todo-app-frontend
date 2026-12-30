import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { redirectToSignIn } from './signIn'

describe('redirectToSignIn', () => {
  const originalLocation = window.location

  beforeEach(() => {
    sessionStorage.clear()
    // @ts-expect-error - mocking window.location
    delete window.location
    window.location = { ...originalLocation, href: '' }
  })

  afterEach(() => {
    window.location = originalLocation
  })

  it('redirects the first time', () => {
    expect(redirectToSignIn()).toBe(true)
    expect(window.location.href).toBe('/auth/login')
  })

  it('does not redirect again within a minute (the backend rejecting a fresh sign-in would loop)', () => {
    redirectToSignIn()
    window.location.href = ''

    expect(redirectToSignIn()).toBe(false)
    expect(window.location.href).toBe('')
  })

  it('redirects again once the window has passed', () => {
    sessionStorage.setItem('signInRedirectAt', String(Date.now() - 61_000))

    expect(redirectToSignIn()).toBe(true)
  })
  it('a blocked call does not push the window forward (A3)', () => {
    vi.useFakeTimers()
    try {
      redirectToSignIn()
      vi.advanceTimersByTime(40_000)
      expect(redirectToSignIn()).toBe(false)
      vi.advanceTimersByTime(21_000)
      window.location.href = ''

      // 61 s after the redirect, though only 21 s after the blocked call.
      expect(redirectToSignIn()).toBe(true)
      expect(window.location.href).toBe('/auth/login')
    } finally {
      vi.useRealTimers()
    }
  })
})
