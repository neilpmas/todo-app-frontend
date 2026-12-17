import { ConnectError, Code } from '@connectrpc/connect'
import { log } from './log'

// Long enough for a cold start (Fly boots the machine and Neon wakes: ~10-20 s
// measured), short enough that a hung backend becomes a deadline_exceeded the
// BFF can answer with a 503, instead of holding the request open indefinitely.
export const BACKEND_TIMEOUT_MS = 25_000

// Expected while the backend scales up from zero, deploys or runs migrations;
// handleConnectError turns them into a 503, so they're not errors here.
const TRANSIENT_STATUSES = new Set([502, 503, 504])

// @connectrpc/connect-web hardcodes `redirect: "error"`, which is valid in
// browser fetch() but not implemented by the Cloudflare Workers runtime
// (only "follow" and "manual" are supported). Strip it before delegating
// to the real fetch so the Connect transport works under wrangler/Workers.
//
// The timeout lives here, not in the transport's defaultTimeoutMs: Connect
// reads the abort reason from `this` in an abort listener, which workerd
// doesn't bind, so its own deadline surfaces as Code.Canceled (a 500), not
// Code.DeadlineExceeded (a 503).
export async function workersFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const { redirect, signal, ...rest } = init ?? {}
  void redirect
  // x-request-id is already set by getTodoClient/getTransport callers on the
  // outgoing headers -- read it back here so this lower-level log line
  // correlates with the same request, not just the top-level one in index.ts.
  const requestId = new Headers(init?.headers).get('x-request-id') ?? undefined
  const timeout = AbortSignal.timeout(BACKEND_TIMEOUT_MS)
  let res: Response
  try {
    res = await fetch(input, { ...rest, signal: signal ? AbortSignal.any([signal, timeout]) : timeout })
  } catch (err) {
    if (timeout.aborted) {
      throw new ConnectError(`backend did not answer within ${BACKEND_TIMEOUT_MS} ms`, Code.DeadlineExceeded)
    }
    throw err
  }
  if (!res.ok) {
    const cloned = res.clone()
    const text = await cloned.text()
    const fields = {
      requestId,
      status: res.status,
      contentType: res.headers.get('content-type'),
      body: text.slice(0, 500),
    }
    if (TRANSIENT_STATUSES.has(res.status)) {
      log.warn('backend fetch returned a transient non-ok response', fields)
    } else {
      log.error('backend fetch returned non-ok response', fields)
    }
  }
  return res
}
