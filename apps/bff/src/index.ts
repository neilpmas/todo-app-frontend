import { Hono, type Context } from 'hono'
import { createBezzie, providers, cloudflareKVAdapter, type AuthenticatedVariables } from 'bezzie'
import { createClient, ConnectError, Code } from '@connectrpc/connect'
import { TemplateService, type Todo } from '@template/proto'
import { timestampDate } from '@bufbuild/protobuf/wkt'
import * as Sentry from '@sentry/cloudflare'
import { getTodoClient } from './lib/todoClient'
import { getTransport } from './lib/transport'
import { log } from './lib/log'

// This is a pure JSON API + auth-redirect service, not an HTML-rendering app --
// default-src 'none' is the correct baseline (nothing here needs scripts, styles,
// images, or frames of its own). bezzie's cspContributions() adds only what its
// OAuth flow actually needs (currently just form-action -- see bezzie's own docs
// for why connect-src/frame-src stay empty for a correct BFF architecture).
function buildCsp(contributions: Record<string, string[]>): string {
  const directives = new Map<string, string[]>([
    ['default-src', ["'none'"]],
    ['form-action', ["'self'"]],
    ['frame-ancestors', ["'none'"]],
    ['base-uri', ["'none'"]],
  ])
  for (const [directive, origins] of Object.entries(contributions)) {
    if (origins.length === 0) continue
    directives.set(directive, [...(directives.get(directive) ?? []), ...origins])
  }
  return Array.from(directives.entries())
    .map(([directive, values]) => `${directive} ${values.join(' ')}`)
    .join('; ')
}

// protobuf-es messages carry a $typeName field (and other internal shape) that
// shouldn't leak into the JSON API -- pick only the fields the frontend actually uses.
// The same limit is enforced by the web input and the backend. Counted in
// UTF-16 code units, as JavaScript and Java both count string length.
const MAX_TITLE_LENGTH = 500

const serializeTodo = (todo: Todo) => ({
  id: todo.id,
  userId: todo.userId,
  title: todo.title,
  completedAt: todo.completedAt ? timestampDate(todo.completedAt).toISOString() : null,
  createdAt: todo.createdAt ? timestampDate(todo.createdAt).toISOString() : null,
})

export interface Env {
  SESSION_KV: KVNamespace
  AUTH0_DOMAIN: string
  AUTH0_CLIENT_ID: string
  AUTH0_CLIENT_SECRET: string
  AUTH0_AUDIENCE: string
  APP_BASE_URL: string
  BACKEND_URL: string
  // Optional -- unset SENTRY_DSN is a documented no-op in the SDK, not an error.
  SENTRY_DSN?: string
}

// Auth middleware is mounted once for /api/*, not per route, so route handlers
// no longer infer bezzie's user/accessToken types from it -- declare them here.
type Variables = AuthenticatedVariables & {
  requestId: string
}

function buildApp(env: Env) {
  const isLocal = new URL(env.APP_BASE_URL).hostname === 'localhost'
  const auth = createBezzie({
    ...providers.auth0(env.AUTH0_DOMAIN),
    clientId: env.AUTH0_CLIENT_ID,
    clientSecret: env.AUTH0_CLIENT_SECRET,
    audience: env.AUTH0_AUDIENCE,
    adapter: cloudflareKVAdapter(env.SESSION_KV),
    baseUrl: env.APP_BASE_URL,
    defaultReturnTo: '/dashboard',
    secureCookies: !isLocal,
    // Explicit rather than relying on bezzie's defaults staying put --
    // flood/quota protection on /auth/login and /auth/callback, not
    // brute-force protection (Auth0's hosted login handles that). Fails
    // open on any counter-store error.
    rateLimit: { enabled: true, limit: 10, windowSeconds: 120 },
  })

  const app = new Hono<{ Bindings: Env; Variables: Variables }>()

  // Runs before auth, so every request gets one log line -- including auth
  // failures and 404s, which previously logged nothing at all. The request id
  // is threaded onto outgoing backend calls (x-request-id) so a single id
  // greps across both services' logs for the same request.
  app.use('*', async (c, next) => {
    const requestId = crypto.randomUUID()
    c.set('requestId', requestId)
    c.header('X-Request-Id', requestId)
    const startedAt = Date.now()
    await next()
    log.info('request completed', {
      requestId,
      method: c.req.method,
      path: new URL(c.req.url).pathname,
      status: c.res.status,
      durationMs: Date.now() - startedAt,
      userSub: c.var.user?.sub,
    })
  })

  // Applies to every response, auth routes included -- bezzie's own routes
  // further tighten frame-ancestors on top of whatever's already set here.
  //
  // cspContributions() needs Auth0's discovery document. If Auth0 is down (or
  // slow) it throws, and without the catch every route -- /api/* and the
  // static-asset fallthrough alike -- became a 500. Fall back to the base
  // policy instead: it is stricter (no IdP form-action), so the only thing
  // that can't work during the outage is the redirect to Auth0, which can't
  // work anyway.
  app.use('*', async (c, next) => {
    let contributions: Record<string, string[]> = {}
    try {
      contributions = await auth.cspContributions()
    } catch (err) {
      log.warn('csp contributions unavailable, using the base policy', {
        requestId: c.var.requestId,
        error: err instanceof Error ? err.message : String(err),
      })
    }
    c.header('Content-Security-Policy', buildCsp(contributions))
    await next()
  })

  // bezzie answers an expired session (past its absolute lifetime) with a 302
  // to /auth/login, for every route. A fetch() follows that redirect on to
  // Auth0, cross-origin, and fails as an opaque network error -- the web never
  // sees a 401 and shows a blank page. For the JSON API, turn any redirect from
  // the auth middleware into the 401 the web already handles. Registered before
  // auth.middleware(), so it wraps it and sees its response on the way out
  // (bezzie doesn't call next() when it redirects).
  app.use('/api/*', async (c, next) => {
    await next()
    if (c.res.status >= 300 && c.res.status < 400) {
      c.res = c.json({ error: 'Unauthenticated' }, 401)
      // Assigning c.res keeps the old response's headers; drop the redirect's.
      c.res.headers.delete('Location')
    }
  })

  // Auth runs first so the limiter below sees c.var.user and keys on the user's
  // sub. It used to be mounted ahead of the per-route auth.middleware(), so it
  // never saw a user and always fell back to keying on IP. Doing auth first also
  // means unauthenticated requests are turned away without a counter write.
  app.use('/api/*', auth.middleware())

  // General API abuse protection, separate from bezzie's own auth-route
  // limiter (config'd on createBezzie above) -- generous enough that the real
  // (single) user never notices, tight enough to blunt a scripted loop.
  app.use('/api/*', auth.rateLimiter({ limit: 30, windowSeconds: 60 }))

  app.route('/auth', auth.routes())
  app.get('/api/me', (c) => c.json(c.var.user))

  const handleConnectError = (err: unknown, c: Context<{ Bindings: Env; Variables: Variables }>) => {
    if (err instanceof ConnectError) {
      switch (err.code) {
        case Code.NotFound:
          return c.json({ error: 'Not Found' }, 404)
        // The backend rejected the input (an unparseable id, a title that
        // breaks its rule): the caller's mistake, not ours.
        case Code.InvalidArgument:
          return c.json({ error: 'Bad Request' }, 400)
        case Code.PermissionDenied:
          return c.json({ error: 'Permission Denied' }, 403)
        case Code.Unauthenticated:
          return c.json({ error: 'Unauthenticated' }, 401)
        // The backend scales to zero: a cold start, a deploy or a migration
        // (the backend's migration gate answers Unavailable) is expected and
        // short. Say so, rather than a 500 plus a Sentry event per request.
        case Code.Unavailable:
        case Code.DeadlineExceeded:
          log.warn('backend unavailable', {
            requestId: c.var.requestId,
            connectErrorCode: err.code,
            message: err.message,
          })
          c.header('Retry-After', '5')
          return c.json({ error: 'Service Unavailable' }, 503)
      }
    }
    // Only reached for ConnectError codes not handled above (i.e. genuinely
    // unexpected ones, not the routine InvalidArgument/NotFound/PermissionDenied/
    // Unauthenticated cases) and non-Connect errors -- both are worth Sentry's attention.
    Sentry.captureException(err, { extra: { requestId: c.var.requestId } })
    if (err instanceof ConnectError) {
      log.error('backend call failed', {
        requestId: c.var.requestId,
        connectErrorCode: err.code,
        message: err.message,
        rawMessage: err.rawMessage,
      })
    } else {
      log.error('backend call failed with a non-Connect error', {
        requestId: c.var.requestId,
        error: err instanceof Error ? err.message : String(err),
      })
    }
    return c.json({ error: 'Internal Server Error' }, 500)
  }

  app.get('/api/info', async (c) => {
    const client = createClient(TemplateService, getTransport(c.env.BACKEND_URL))
    try {
      const info = await client.getServerInfo(
        {},
        { headers: { authorization: `Bearer ${c.var.accessToken}`, 'x-request-id': c.var.requestId } },
      )
      return c.json({ version: info.version, environment: info.environment })
    } catch (err) {
      return handleConnectError(err, c)
    }
  })

  app.get('/api/todos', async (c) => {
    const { client, options } = getTodoClient(c.env.BACKEND_URL, c.var.accessToken, c.var.requestId)
    try {
      const response = await client.getTodos({}, options)
      return c.json(response.todos.map(serializeTodo))
    } catch (err) {
      return handleConnectError(err, c)
    }
  })

  app.post('/api/todos', async (c) => {
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: 'Invalid JSON' }, 400)
    }
    const raw = (body as { title?: unknown } | null)?.title
    const title = typeof raw === 'string' ? raw.trim() : ''
    if (title === '') {
      return c.json({ error: 'Title is required' }, 400)
    }
    if (title.length > MAX_TITLE_LENGTH) {
      return c.json({ error: `Title must be at most ${MAX_TITLE_LENGTH} characters` }, 400)
    }
    // Postgres text can't hold NUL.
    if (title.includes('\u0000')) {
      return c.json({ error: 'Title contains an invalid character' }, 400)
    }
    const { client, options } = getTodoClient(c.env.BACKEND_URL, c.var.accessToken, c.var.requestId)
    try {
      const todo = await client.createTodo({ title }, options)
      return c.json(serializeTodo(todo), 201)
    } catch (err) {
      return handleConnectError(err, c)
    }
  })

  app.patch('/api/todos/:id', async (c) => {
    const id = c.req.param('id')
    const { client, options } = getTodoClient(c.env.BACKEND_URL, c.var.accessToken, c.var.requestId)
    try {
      const todo = await client.completeTodo({ id }, options)
      return c.json(serializeTodo(todo))
    } catch (err) {
      return handleConnectError(err, c)
    }
  })

  app.delete('/api/todos/:id', async (c) => {
    const id = c.req.param('id')
    const { client, options } = getTodoClient(c.env.BACKEND_URL, c.var.accessToken, c.var.requestId)
    try {
      const response = await client.deleteTodo({ id }, options)
      if (response.success) {
        return c.body(null, 204)
      }
      return c.json({ error: 'Failed to delete todo' }, 500)
    } catch (err) {
      return handleConnectError(err, c)
    }
  })

  return app
}

// Built once per isolate: createBezzie() owns an OIDC discovery cache (and the
// limiter's in-memory pre-filter), so constructing it per request threw both
// away and re-fetched Auth0's discovery document on every single request.
// Worker bindings are stable for the life of an isolate, so capturing them here is fine.
let app: ReturnType<typeof buildApp> | undefined

const worker = {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    app ??= buildApp(env)
    return app.fetch(request, env, ctx)
  },
}

// Error tracking only for now, no performance tracing -- matches the backend's
// Sentry config, and keeps a free-tier event quota from getting eaten by spans
// nothing here needs yet.
export default Sentry.withSentry(
  (env: Env) => ({
    dsn: env.SENTRY_DSN,
    tracesSampleRate: 0,
    sendDefaultPii: false,
  }),
  worker,
)
