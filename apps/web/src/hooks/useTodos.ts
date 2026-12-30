import { useState, useEffect } from 'react'
import { redirectToSignIn } from '@/lib/signIn'

export interface Todo {
  id: string
  userId: string
  title: string
  completedAt: string | null
  createdAt: string
}

// The same limit is enforced by the BFF (POST /api/todos) and the backend.
export const MAX_TITLE_LENGTH = 500

const TEMP_PREFIX = 'temp-'

/** True while a new task is waiting for its create to return: it has no real id yet. */
export function isPending(todo: Todo): boolean {
  return todo.id.startsWith(TEMP_PREFIX)
}

const UNAVAILABLE = 'The app is starting up or briefly unavailable. Try again in a moment.'
const OFFLINE = "Couldn't reach the app. Check your connection."
const SIGN_IN_FAILED = "We couldn't sign you in. Try signing in again."

/** The message for a failed response, or null if it redirected to sign-in. */
function messageFor(res: Response, fallback: string): string | null {
  if (res.status === 401) return redirectToSignIn() ? null : SIGN_IN_FAILED
  if (res.status === 503) return UNAVAILABLE
  return fallback
}

export function useTodos() {
  const [todos, setTodos] = useState<Todo[]>([])
  const [loading, setLoading] = useState(true)
  // A failed load replaces the list; a failed write is shown above it.
  const [error, setError] = useState<string | null>(null)
  const [writeError, setWriteError] = useState<string | null>(null)
  const [fetchCount, setFetchCount] = useState(0)

  useEffect(() => {
    async function fetchTodos() {
      try {
        const res = await fetch('/api/todos')
        if (res.ok) {
          setTodos(await res.json())
        } else {
          const message = messageFor(res, "Something went wrong loading your tasks.")
          if (message) setError(message)
        }
      } catch {
        setError(OFFLINE)
      } finally {
        setLoading(false)
      }
    }

    fetchTodos()
  }, [fetchCount])

  function retry() {
    setLoading(true)
    setError(null)
    setWriteError(null)
    setFetchCount(c => c + 1)
  }

  function dismissWriteError() {
    setWriteError(null)
  }

  function failWrite(res: Response | null, fallback: string) {
    const message = res ? messageFor(res, fallback) : OFFLINE
    if (message) setWriteError(message)
  }

  // Rollbacks touch only the item that failed, so a change made meanwhile
  // (another add, complete or delete) survives.
  function replace(id: string, todo: Todo) {
    setTodos(prev => prev.map(t => t.id === id ? todo : t))
  }

  function remove(id: string) {
    setTodos(prev => prev.filter(t => t.id !== id))
  }

  /** Resolves true if the task was saved, false if not (the error is in writeError). */
  async function addTodo(title: string): Promise<boolean> {
    const tempTodo: Todo = {
      id: TEMP_PREFIX + crypto.randomUUID(),
      title,
      userId: '',
      completedAt: null,
      createdAt: new Date().toISOString(),
    }
    setWriteError(null)
    setTodos(prev => [...prev, tempTodo])
    let res: Response
    try {
      res = await fetch('/api/todos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title }),
      })
    } catch {
      remove(tempTodo.id)
      failWrite(null, '')
      return false
    }
    if (res.ok) {
      replace(tempTodo.id, await res.json())
      return true
    }
    remove(tempTodo.id)
    failWrite(res, "Couldn't add the task.")
    return false
  }

  async function completeTodo(id: string): Promise<void> {
    if (id.startsWith(TEMP_PREFIX)) return
    const before = todos.find(t => t.id === id)
    if (!before) return
    setWriteError(null)
    replace(id, { ...before, completedAt: new Date().toISOString() })
    let res: Response
    try {
      res = await fetch('/api/todos/' + id, { method: 'PATCH' })
    } catch {
      replace(id, before)
      failWrite(null, '')
      return
    }
    if (res.ok) {
      replace(id, await res.json())
    } else if (res.status === 404) {
      // Deleted elsewhere (another tab, or a retried request).
      remove(id)
      setWriteError('That task was already deleted.')
    } else {
      replace(id, before)
      failWrite(res, "Couldn't complete the task.")
    }
  }

  async function deleteTodo(id: string): Promise<void> {
    if (id.startsWith(TEMP_PREFIX)) return
    const index = todos.findIndex(t => t.id === id)
    if (index === -1) return
    const before = todos[index]
    setWriteError(null)
    remove(id)
    const restore = () => setTodos(prev => {
      if (prev.some(t => t.id === id)) return prev
      const next = [...prev]
      next.splice(Math.min(index, next.length), 0, before)
      return next
    })
    let res: Response
    try {
      res = await fetch('/api/todos/' + id, { method: 'DELETE' })
    } catch {
      restore()
      failWrite(null, '')
      return
    }
    // A 404 means it's already gone, which is what the user asked for.
    if (res.ok || res.status === 404) return
    restore()
    failWrite(res, "Couldn't delete the task.")
  }

  return { todos, loading, error, writeError, dismissWriteError, retry, addTodo, completeTodo, deleteTodo }
}
