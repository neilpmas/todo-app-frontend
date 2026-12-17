# Platform

**Owns:** in `apps/bff`: `src/index.ts` apart from the `/api/todos` routes (bezzie set-up, the request-id and logging middleware, CSP, `auth.middleware()` and the `/api/*` limiter, `/auth/*`, `/api/me`, `/api/info`, `handleConnectError`, the isolate singleton and the Sentry wrapper), `src/lib/transport.ts`, `workersFetch.ts`, `log.ts`, `wrangler.toml`. In `apps/web`: `App.tsx`, `main.tsx`, `pages/` (Dashboard frame, Landing, NotFound), `components/ProtectedRoute.tsx`, `components/ui/`, `hooks/useUser.ts`, `hooks/useServerInfo.ts`, `headers.test.ts`, `wrangler.toml`, `index.html`. Also `packages/proto` set-up and the template proto, `packages/api-client` and `packages/types` (empty leftovers), root config and `.github/`. Backend: `auth`, `infrastructure`, `api`, deploy (see the backend's `docs/teams/platform.md`).

**Proto:** `template.v1.TemplateService` (GetServerInfo). Must stay identical to the backend's `src/main/proto/template/v1/service.proto`.

**BFF routes:** `/auth/login`, `/auth/callback`, `/auth/logout` (bezzie), `GET /api/me`, `GET /api/info`.

**Publishes:** to Todos: an authenticated `/api/*` request with `c.var.accessToken`, `c.var.user` and `c.var.requestId`; `getTransport`; `handleConnectError`; the Dashboard frame that mounts `TodoList`; `components/ui/*`.

**May use:** nothing of Todos' except mounting its routes and its panel.

**Tests:** web `npx vitest run` in `apps/web` (`useUser`, `Dashboard`, `headers`); BFF `npx vitest run` in `apps/bff`. Run both: Platform's changes reach every route.

**Don't touch:** the `/api/todos` routes, `todoClient.ts`, `TodoList`, `TodoItem`, `useTodos`, `todos.proto`.

**Review checklist:**
- Middleware order holds: request id → CSP → `auth.middleware()` on `/api/*` → the limiter → routes. A new `/api/*` route can't be reached unauthenticated.
- Every failure gives the user something to do: `/api/me` and `/api/todos` errors other than 401 show a message with a retry, never a blank page; 401 redirects to sign-in at most once per page load.
- An IdP outage (`DiscoveryError`) doesn't break the CSP middleware or logout.
- Backend `unavailable` and `deadline_exceeded` are 503 with `Retry-After`, not 500, and aren't reported as errors; the backend transport has a timeout.
- Responses from `/api/*` are `no-store`; CSP stays `default-src 'none'` on the BFF, and bezzie's contributions are merged, not spread.
- Logs and Sentry never carry a token, a cookie or a todo's title.
- bezzie stays current (it owns the session, refresh and rate limiting).
