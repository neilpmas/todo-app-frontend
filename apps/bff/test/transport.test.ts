import { describe, it, expect, vi, afterEach } from 'vitest'
import { ConnectError, Code } from '@connectrpc/connect'
import { createConnectTransport } from '@connectrpc/connect-web'
import { workersFetch, BACKEND_TIMEOUT_MS } from '../src/lib/workersFetch'
import { getTransport } from '../src/lib/transport'

vi.mock('@connectrpc/connect-web', () => ({
  createConnectTransport: vi.fn(() => ({})),
}))

// The timeout lives in workersFetch: Connect's own defaultTimeoutMs came back
// as Code.Canceled under workerd (a 500), not DeadlineExceeded (a 503).
describe('workersFetch', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  const hangingFetch = () => vi.fn((_input: unknown, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      // As real fetch does: reject with the signal's reason.
      init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))
    }))

  it('turns a hung backend into DeadlineExceeded after BACKEND_TIMEOUT_MS', async () => {
    const deadline = new AbortController()
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal)
    vi.stubGlobal('fetch', hangingFetch())

    const pending = workersFetch('https://backend.example.com/connect/x', { method: 'POST' }).catch((e: unknown) => e)
    deadline.abort(new DOMException('timed out', 'TimeoutError'))
    const err = await pending

    expect(timeoutSpy).toHaveBeenCalledWith(BACKEND_TIMEOUT_MS)
    expect(err).toBeInstanceOf(ConnectError)
    expect((err as ConnectError).code).toBe(Code.DeadlineExceeded)
    // Longer than a cold start (Fly machine boot plus Neon wake).
    expect(BACKEND_TIMEOUT_MS).toBeGreaterThanOrEqual(20_000)
  })

  it("passes the caller's own abort through unchanged", async () => {
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(new AbortController().signal)
    vi.stubGlobal('fetch', hangingFetch())
    const caller = new AbortController()

    const pending = workersFetch('https://backend.example.com/connect/x', { signal: caller.signal }).catch((e: unknown) => e)
    caller.abort(new Error('caller gave up'))

    expect(await pending).toEqual(new Error('caller gave up'))
  })

  it.each([502, 503, 504])('logs a backend %i as a warning, not an error', async (status) => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"code":"unavailable"}', { status })))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})

    await workersFetch('https://backend.example.com/connect/x')

    expect(warn).toHaveBeenCalledOnce()
    expect(error).not.toHaveBeenCalled()
  })

  it('logs other backend failures as errors', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('boom', { status: 500 })))
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})

    await workersFetch('https://backend.example.com/connect/x')

    expect(error).toHaveBeenCalledOnce()
  })
})

describe('getTransport', () => {
  it("uses workersFetch and no Connect deadline (Connect's is Canceled under workerd)", () => {
    getTransport('https://backend.example.com')

    const options = vi.mocked(createConnectTransport).mock.calls[0][0]
    expect(options.fetch).toBe(workersFetch)
    expect(options.defaultTimeoutMs).toBeUndefined()
  })
})
