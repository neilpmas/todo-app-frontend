# Todos

**Owns:** `packages/proto/proto/todos/v1/todos.proto` and its generated code; in `apps/bff/src/index.ts` the `/api/todos` routes (`GET`, `POST`, `PATCH /:id`, `DELETE /:id`) and `serializeTodo`; `apps/bff/src/lib/todoClient.ts`; in `apps/web/src`, `components/TodoList.tsx`, `components/TodoItem.tsx`, `hooks/useTodos.ts` and `hooks/useTodos.test.ts`. Backend: `com.template.todos` and `app.todos` (see the backend's `docs/teams/todos.md`).

**Proto:** `todos.v1.TodosService` (CreateTodo, GetTodos, CompleteTodo, DeleteTodo). Must stay identical to the backend's `src/main/proto/todos.proto`.

**BFF routes:** `GET /api/todos`, `POST /api/todos` (`{ title }`), `PATCH /api/todos/:id` (complete), `DELETE /api/todos/:id`. JSON shape: `{ id, userId, title, completedAt, createdAt }` (ISO strings or null).

**Publishes:** `TodoList`, which the Dashboard (Platform) mounts.

**May use:** Platform's authenticated request (`c.var.accessToken`, `c.var.requestId`), `getTransport`, `handleConnectError`; in the web, `components/ui/*`.

**Tests:** web `npx vitest run src/hooks/useTodos.test.ts` (in `apps/web`); BFF `npx vitest run` (in `apps/bff`, the `/api/todos` cases in `test/index.test.ts`).

**Don't touch:** bezzie set-up, the middleware order, CSP, the limiter, `handleConnectError`, `useUser`, `ProtectedRoute`, the Dashboard frame.

**Review checklist:**
- Every route is behind Platform's `/api/*` auth middleware (nothing mounted before it), and passes the user's access token, never a user id from the request.
- Title rules (required, trimmed, a maximum length) are the same in the input, the BFF, the backend and the column; bad JSON is a 400, not a 500.
- Optimistic updates: a `temp-` id is never sent to the backend; a failure rolls back only the item that failed; a 404 on delete counts as done.
- A failed write shows a write error and keeps the list and the typed text; only a failed load shows "Couldn't load your tasks".
- 401 handling goes through Platform's sign-in redirect, at most once per page load.
- A proto change is additive, matches the backend's copy, and the backend ships first.
