import { describe, it, expect, beforeEach, afterEach } from 'vitest'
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
})
