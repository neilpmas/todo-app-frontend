# Architecture

The todo app's frontend is a Turborepo monorepo: a React SPA (`apps/web`) and a Hono BFF (`apps/bff`), both on Cloudflare Workers at `todo.neilmason.dev`, plus shared packages. It is split between **two teams**, the same two that own [todo-app-backend](https://github.com/neilpmas/todo-app-backend)'s modules (see its `ARCHITECTURE.md`), so that each can change its part without the other.

The test for the split: could each team, or each parallel agent session, change its part without touching the other's files? A team owns a slice end to end (proto, BFF routes, web pages, tests), never a layer.

## Teams

| Team | Owns here | Backend |
|---|---|---|
| **Todos** | the todos proto copy; the `/api/todos` BFF routes and `lib/todoClient.ts`; the web's task list (`TodoList`, `TodoItem`, `useTodos`) | `com.template.todos`, `app.todos` |
| **Platform** (the shell) | sign-in (bezzie: `/auth/*`, `/api/me`), the BFF's app set-up, CSP, rate limits, logging, Sentry, error mapping and the backend transport; the web's routing, `ProtectedRoute`, `useUser`, the Dashboard page frame, Landing and NotFound, the `ui/` components; the template proto copy and `/api/info`; build, CI and Workers config | `auth`, `infrastructure`, `api`, deploy |

Platform only gates and routes: it signs the user in, turns failures into statuses, and gives each team a place to mount. Todos depends on Platform (the authenticated request, the backend transport, the Dashboard frame); Platform depends on nothing of Todos' except mounting its routes and its panel.

## Files by team (today)

The code isn't in team folders yet, so ownership is by file:

| Path | Team |
|---|---|
| `packages/proto/proto/todos/v1/todos.proto`, `packages/proto/src/gen/todos/**` | Todos |
| `packages/proto/proto/template/v1/service.proto`, `packages/proto/src/gen/template/**`, `packages/proto/src/index.ts`, `buf.*` | Platform |
| `apps/bff/src/index.ts`: the `/api/todos` routes and `serializeTodo` | Todos |
| `apps/bff/src/index.ts`: everything else (bezzie set-up, middleware, CSP, limiter, `/api/me`, `/api/info`, `handleConnectError`, the worker export) | Platform |
| `apps/bff/src/lib/todoClient.ts` | Todos |
| `apps/bff/src/lib/transport.ts`, `workersFetch.ts`, `log.ts`, `wrangler.toml` | Platform |
| `apps/bff/test/index.test.ts` | both (Todos' route tests, Platform's auth and header tests) |
| `apps/web/src/components/TodoList.tsx`, `TodoItem.tsx`, `hooks/useTodos.ts` (+ test) | Todos |
| `apps/web/src/App.tsx`, `main.tsx`, `pages/*`, `components/ProtectedRoute.tsx`, `components/ui/*`, `hooks/useUser.ts`, `hooks/useServerInfo.ts`, `headers.test.ts`, `wrangler.toml`, `index.html` | Platform |
| `packages/api-client`, `packages/types` | Platform (empty template leftovers) |
| root config, `turbo.json`, `.github/` | Platform |

Two files are shared hotspots today: `apps/bff/src/index.ts` (both teams' routes) and `apps/bff/test/index.test.ts`. The planned split (below) gives each team its own.

## How a call flows

```
web: Dashboard (Platform frame) → TodoList / useTodos (Todos)
  → fetch /api/todos (same origin, session cookie)
BFF: Sentry wrapper, request id, CSP, bezzie auth.middleware() (session → access token, refresh), /api/* limiter   (Platform)
  → /api/todos route → todoClient → Connect over transport/workersFetch → backend                                    (Todos, via Platform's transport)
  ← ConnectError → handleConnectError → JSON status                                                                   (Platform)
```

- Signed-out requests to `/api/*` get 401 from bezzie, and the web redirects to `/auth/login`.
- The BFF maps backend `not_found` → 404, `permission_denied` → 403, `unauthenticated` → 401, everything else → 500.

## Changing things

- **One team per PR.** A PR that crosses teams says so in its title.
- **Proto:** each `.proto` here must stay identical to the backend's copy. Change both in the same pair of PRs; changes are additive; the backend deploys first. Regenerate with buf and commit `src/gen/**`.
- **Shared code:** `components/ui/` is Platform's. A component moves into shared code only when a second team needs it, in a Platform PR.
- **Who reviews what:** each team's brief in [`docs/teams/`](docs/teams/) has its own review checklist.

## Planned (not done yet)

- Team folders in the BFF (`apps/bff/src/platform/`, `todos/`, each a Hono sub-app mounted by `index.ts`, with the tests split to match) and in the web (`app/` for the shell, `shared/`, `todos/`), plus an eslint rule for import direction.
- A check that the proto copies here and in the backend are identical.

## Known gaps (from the 2026-12-17 integration review)

See `task-todo-app/reviews/integration-todo-app-2026-12-17.md`: Platform's error handling (blank page on non-401 errors, Auth0 discovery outages, the 90-day redirect, 503 mapping) and Todos' write handling (temp ids, rollback, write errors hiding the list).
