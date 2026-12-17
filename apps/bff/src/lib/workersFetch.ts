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
  const { redirect, signal, headers: initHeaders, ...rest } = init ?? {}
  void redirect
  const headers = new Headers(initHeaders)
  // x-request-id is already set by getTodoClient/getTransport callers on the
  // outgoing headers -- read it back here so this lower-level log line
  // correlates with the same request, not just the top-level one in index.ts.
  const requestId = headers.get('x-request-id') ?? undefined
  // Tell the backend our deadline, as Connect's defaultTimeoutMs would have,
  // so it stops work the BFF has already given up on.
  if (!headers.has('connect-timeout-ms')) headers.set('connect-timeout-ms', String(BACKEND_TIMEOUT_MS))
  const timeout = AbortSignal.timeout(BACKEND_TIMEOUT_MS)
  let res: Response
  let body: ArrayBuffer
  try {
    res = await fetch(input, { ...rest, headers, signal: signal ? AbortSignal.any([signal, timeout]) : timeout })
    // Read the whole body under the same deadline: a backend that sends its
    // headers and then stalls would otherwise fail later, inside Connect, as
    // Canceled. Every RPC is unary, so the bodies are small.
    body = await res.arrayBuffer()
  } catch (err) {
    if (timeout.aborted) {
      throw new ConnectError(`backend did not answer within ${BACKEND_TIMEOUT_MS} ms`, Code.DeadlineExceeded)
    }
    throw err
  }
  if (!res.ok) {
    const fields = {
      requestId,
      status: res.status,
      contentType: res.headers.get('content-type'),
      body: new TextDecoder().decode(body).slice(0, 500),
    }
    if (TRANSIENT_STATUSES.has(res.status)) {
      log.warn('backend fetch returned a transient non-ok response', fields)
    } else {
      log.error('backend fetch returned non-ok response', fields)
    }
  }
  // A 204 or 304 may not carry a body, even an empty one.
  return new Response(body.byteLength > 0 ? body : null, {
    status: res.status,
    statusText: res.statusText,
    headers: res.headers,
  })
}
