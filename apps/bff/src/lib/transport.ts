import { createConnectTransport } from '@connectrpc/connect-web'
import type { Transport } from '@connectrpc/connect'
import { workersFetch } from './workersFetch'

// Long enough for a cold start (Fly boots the machine and Neon wakes: ~10-20 s
// measured), short enough that a hung backend becomes a deadline_exceeded the
// BFF can answer with a 503, instead of holding the request open indefinitely.
export const BACKEND_TIMEOUT_MS = 25_000

let cachedTransport: Transport | undefined
let cachedBaseUrl: string | undefined

export function getTransport(baseUrl: string): Transport {
  if (!cachedTransport || cachedBaseUrl !== baseUrl) {
    cachedTransport = createConnectTransport({
      baseUrl: `${baseUrl}/connect`,
      useBinaryFormat: true,
      fetch: workersFetch,
      defaultTimeoutMs: BACKEND_TIMEOUT_MS,
    })
    cachedBaseUrl = baseUrl
  }
  return cachedTransport
}
