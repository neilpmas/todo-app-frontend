import { renderHook, waitFor, act } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { useUser } from './useUser'

describe('useUser', () => {
  const originalLocation = window.location

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn())
    sessionStorage.clear()
    // @ts-expect-error - mocking window.location
    delete window.location
    window.location = { ...originalLocation, href: '' }
  })

  afterEach(() => {
    window.location = originalLocation
  })

  it('returns the user when /api/me succeeds', async () => {
    const mockUser = { id: '1', name: 'John Doe', email: 'john@example.com' }
    vi.mocked(fetch).mockResolvedValueOnce({ ok: true, json: async () => mockUser } as Response)

    const { result } = renderHook(() => useUser())

    expect(result.current.loading).toBe(true)
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.user).toEqual(mockUser)
    expect(result.current.error).toBeNull()
  })

  it('redirects to /auth/login on 401, staying in the loading state', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({ ok: false, status: 401 } as Response)

    const { result } = renderHook(() => useUser())

    await waitFor(() => expect(window.location.href).toBe('/auth/login'))
    expect(result.current.loading).toBe(true)
  })

  it('shows an error instead of redirecting again on a second 401 straight after sign-in', async () => {
    sessionStorage.setItem('signInRedirectAt', String(Date.now() - 5_000))
    vi.mocked(fetch).mockResolvedValueOnce({ ok: false, status: 401 } as Response)

    const { result } = renderHook(() => useUser())

    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(window.location.href).toBe('')
    expect(result.current.error).toMatch(/couldn't sign you in/)
  })

  it.each([500, 502, 503])('sets an error (not a blank page) on a %i', async (status) => {
    vi.mocked(fetch).mockResolvedValueOnce({ ok: false, status } as Response)

    const { result } = renderHook(() => useUser())

    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.user).toBeNull()
    expect(result.current.error).not.toBeNull()
  })

  it('sets an error on a network failure, and retry fetches again', async () => {
    vi.mocked(fetch).mockRejectedValueOnce(new Error('Network error'))

    const { result } = renderHook(() => useUser())

    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.error).not.toBeNull()

    const mockUser = { id: '1', name: 'John Doe' }
    vi.mocked(fetch).mockResolvedValueOnce({ ok: true, json: async () => mockUser } as Response)
    await act(() => result.current.retry())

    expect(result.current.user).toEqual(mockUser)
    expect(result.current.error).toBeNull()
  })
})
