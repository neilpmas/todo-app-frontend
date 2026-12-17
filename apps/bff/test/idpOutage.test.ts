import { describe, it, expect, vi } from 'vitest'
import type { ExecutionContext } from '@cloudflare/workers-types'
import worker from '../src/index'
import type { Env } from '../src'

// Its own file: the worker caches its app, and bezzie its discovery document,
// per isolate (module instance), so an outage has to be there from the start.

vi.mock('../src/lib/transport', () => ({
  getTransport: vi.fn(),
}))

vi.stubGlobal('fetch', async (url: string) => {
  if (url.includes('.well-known/openid-configuration')) {
    return new Response('upstream unavailable', { status: 503 })
  }
  return new Response('', { status: 404 })
})

describe('BFF Worker during an identity provider outage', () => {
  const TEST_ENV = {
    SESSION_KV: { get: vi.fn(async () => null), put: vi.fn(), delete: vi.fn() },
    AUTH0_DOMAIN: 'test.example.com',
    AUTH0_CLIENT_ID: 'test-client-id',
    AUTH0_CLIENT_SECRET: 'test-client-secret',
    AUTH0_AUDIENCE: 'https://api.test.example.com',
    APP_BASE_URL: 'https://test.example.com',
    BACKEND_URL: 'https://backend.example.com',
  } as unknown as Env
  const ctx = { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as unknown as ExecutionContext

  it('still answers /api/* (401 when signed out), with the base CSP, instead of a 500', async () => {
    const response = await worker.fetch(new Request('https://test.example.com/api/me'), TEST_ENV, ctx)

    expect(response.status).toBe(401)
    expect(response.headers.get('Content-Security-Policy')).toBe(
      "default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    )
  })
})
