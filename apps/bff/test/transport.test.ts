import { describe, it, expect, vi } from 'vitest'
import { createConnectTransport } from '@connectrpc/connect-web'
import { getTransport, BACKEND_TIMEOUT_MS } from '../src/lib/transport'

vi.mock('@connectrpc/connect-web', () => ({
  createConnectTransport: vi.fn(() => ({})),
}))

describe('getTransport', () => {
  it('sets a timeout, so a hung backend becomes deadline_exceeded (a 503), not a request held open', () => {
    getTransport('https://backend.example.com')

    expect(createConnectTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        baseUrl: 'https://backend.example.com/connect',
        defaultTimeoutMs: BACKEND_TIMEOUT_MS,
      }),
    )
    // Longer than a cold start (Fly machine boot plus Neon wake).
    expect(BACKEND_TIMEOUT_MS).toBeGreaterThanOrEqual(20_000)
  })
})
