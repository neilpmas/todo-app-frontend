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

  it('turns a body that stalls after the headers into DeadlineExceeded', async () => {
    const deadline = new AbortController()
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal)
    // Headers arrive, then the body never finishes; as real fetch does, the
    // abort rejects the body read with the signal's reason. (A Response over
    // an aborted JS stream leaks an unhandled rejection in the workerd test
    // runtime, so the body is stubbed.)
    vi.stubGlobal('fetch', vi.fn(async (_input: unknown, init?: RequestInit) => ({
      ok: true,
      status: 200,
      headers: new Headers(),
      arrayBuffer: () => new Promise<ArrayBuffer>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))
      }),
    }) as unknown as Response))

    const pending = workersFetch('https://backend.example.com/connect/x', { method: 'POST' }).catch((e: unknown) => e)
    await new Promise((r) => setTimeout(r, 0))
    deadline.abort(new DOMException('timed out', 'TimeoutError'))
    const err = await pending

    expect(err).toBeInstanceOf(ConnectError)
    expect((err as ConnectError).code).toBe(Code.DeadlineExceeded)
  })

  it('returns the response with its status, headers and body intact', async () => {
    vi.stubGlobal('fetch', vi.fn(async () =>
      new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'application/proto' } })))

    const res = await workersFetch('https://backend.example.com/connect/x')

    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/proto')
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]))
  })

  it('handles a response with no body', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 204 })))

    const res = await workersFetch('https://backend.example.com/connect/x')

    expect(res.status).toBe(204)
    expect(await res.text()).toBe('')
  })

  it('tells the backend the deadline with Connect-Timeout-Ms, keeping the other headers', async () => {
    const fetchMock = vi.fn(async () => new Response(''))
    vi.stubGlobal('fetch', fetchMock)

    await workersFetch('https://backend.example.com/connect/x', { headers: { 'x-request-id': 'r1' } })

    const sent = new Headers((fetchMock.mock.calls[0] as unknown as [unknown, RequestInit])[1].headers)
    expect(sent.get('connect-timeout-ms')).toBe(String(BACKEND_TIMEOUT_MS))
    expect(sent.get('x-request-id')).toBe('r1')
  })

  it('keeps a Connect-Timeout-Ms the caller set', async () => {
    const fetchMock = vi.fn(async () => new Response(''))
    vi.stubGlobal('fetch', fetchMock)

    await workersFetch('https://backend.example.com/connect/x', { headers: { 'connect-timeout-ms': '1000' } })

    const sent = new Headers((fetchMock.mock.calls[0] as unknown as [unknown, RequestInit])[1].headers)
    expect(sent.get('connect-timeout-ms')).toBe('1000')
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
