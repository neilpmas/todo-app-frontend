import { renderHook, waitFor, act } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { useTodos, isPending, type Todo } from './useTodos'

const todo = (id: string, title = 'Test'): Todo => ({
  id,
  userId: 'user-1',
  title,
  completedAt: null,
  createdAt: '2024-01-01T00:00:00.000Z',
})

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response
const fail = (status: number) => ({ ok: false, status, json: async () => ({}) }) as Response

/** A fetch that stays pending until resolve() is called. */
function deferred() {
  let resolve!: (res: Response) => void
  const promise = new Promise<Response>(r => { resolve = r })
  return { promise, resolve }
}

async function loaded(initial: Todo[]) {
  vi.mocked(fetch).mockResolvedValueOnce(ok(initial))
  const hook = renderHook(() => useTodos())
  await waitFor(() => expect(hook.result.current.loading).toBe(false))
  return hook
}

describe('useTodos', () => {
  const originalLocation = window.location

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn())
    sessionStorage.clear()
    // @ts-expect-error - mocking window.location
    delete window.location
    window.location = { ...originalLocation, href: '' }
  })

  afterEach(() => {
    window.location = originalLocation
    vi.unstubAllGlobals()
  })

  describe('loading', () => {
    it('loads todos on mount', async () => {
      const { result } = await loaded([todo('1')])

      expect(result.current.todos).toEqual([todo('1')])
      expect(result.current.error).toBe(null)
    })

    it('redirects to sign-in on 401', async () => {
      vi.mocked(fetch).mockResolvedValueOnce(fail(401))
      renderHook(() => useTodos())

      await waitFor(() => expect(window.location.href).toBe('/auth/login'))
    })

    it("shows an error instead of redirecting again within a minute (A3: no sign-in loop)", async () => {
      sessionStorage.setItem('signInRedirectAt', String(Date.now()))
      vi.mocked(fetch).mockResolvedValueOnce(fail(401))
      const { result } = renderHook(() => useTodos())

      await waitFor(() => expect(result.current.loading).toBe(false))
      expect(window.location.href).toBe('')
      expect(result.current.error).toMatch(/couldn't sign you in/i)
    })

    it.each([
      [503, /starting up/],
      [500, /something went wrong/i],
    ])('shows a message for a %i', async (status, message) => {
      vi.mocked(fetch).mockResolvedValueOnce(fail(status))
      const { result } = renderHook(() => useTodos())

      await waitFor(() => expect(result.current.loading).toBe(false))
      expect(result.current.error).toMatch(message)
    })

    it('shows a message on a network error', async () => {
      vi.mocked(fetch).mockRejectedValueOnce(new Error('offline'))
      const { result } = renderHook(() => useTodos())

      await waitFor(() => expect(result.current.loading).toBe(false))
      expect(result.current.error).toMatch(/couldn't reach/i)
    })

    it('retries after an error', async () => {
      vi.mocked(fetch).mockResolvedValueOnce(fail(500))
      const { result } = renderHook(() => useTodos())
      await waitFor(() => expect(result.current.error).not.toBe(null))

      vi.mocked(fetch).mockResolvedValueOnce(ok([todo('1')]))
      act(() => result.current.retry())

      await waitFor(() => expect(result.current.todos).toEqual([todo('1')]))
      expect(result.current.error).toBe(null)
    })
  })

  describe('adding', () => {
    it('shows the new task at once, then swaps in the saved one', async () => {
      const { result } = await loaded([])
      const create = deferred()
      vi.mocked(fetch).mockReturnValueOnce(create.promise)

      let saved: Promise<boolean>
      act(() => { saved = result.current.addTodo('New') })
      expect(result.current.todos).toHaveLength(1)
      expect(isPending(result.current.todos[0])).toBe(true)

      await act(async () => { create.resolve(ok(todo('2', 'New'))) })
      expect(await saved!).toBe(true)
      expect(result.current.todos).toEqual([todo('2', 'New')])
    })

    it('B2: a failed add keeps the list, removes only the new task and sets a write error', async () => {
      const { result } = await loaded([todo('1')])
      vi.mocked(fetch).mockResolvedValueOnce(fail(500))

      let saved = true
      await act(async () => { saved = await result.current.addTodo('New') })

      expect(saved).toBe(false)
      expect(result.current.todos).toEqual([todo('1')])
      expect(result.current.error).toBe(null)
      expect(result.current.writeError).toMatch(/couldn't add/i)

      act(() => result.current.dismissWriteError())
      expect(result.current.writeError).toBe(null)
    })

    it('B3: a failed add does not undo another add that succeeded meanwhile', async () => {
      const { result } = await loaded([])
      const first = deferred()
      const second = deferred()
      vi.mocked(fetch).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)

      act(() => { result.current.addTodo('A') })
      act(() => { result.current.addTodo('B') })
      await act(async () => { first.resolve(ok(todo('a', 'A'))) })
      await act(async () => { second.resolve(fail(500)) })

      expect(result.current.todos).toEqual([todo('a', 'A')])
    })

    it('redirects to sign-in on 401', async () => {
      const { result } = await loaded([])
      vi.mocked(fetch).mockResolvedValueOnce(fail(401))

      await act(async () => { await result.current.addTodo('New') })

      expect(window.location.href).toBe('/auth/login')
    })

    it('says the app is starting up on a 503', async () => {
      const { result } = await loaded([])
      vi.mocked(fetch).mockResolvedValueOnce(fail(503))

      await act(async () => { await result.current.addTodo('New') })

      expect(result.current.writeError).toMatch(/starting up/)
    })
  })

  describe('completing', () => {
    it('marks the task done, then uses the saved one', async () => {
      const { result } = await loaded([todo('1')])
      const done = { ...todo('1'), completedAt: '2024-01-02T00:00:00.000Z' }
      vi.mocked(fetch).mockResolvedValueOnce(ok(done))

      await act(async () => { await result.current.completeTodo('1') })

      expect(fetch).toHaveBeenLastCalledWith('/api/todos/1', { method: 'PATCH' })
      expect(result.current.todos).toEqual([done])
    })

    it('B1: does nothing for a task that is still being saved', async () => {
      const { result } = await loaded([])
      vi.mocked(fetch).mockReturnValueOnce(deferred().promise)
      act(() => { result.current.addTodo('New') })
      const temp = result.current.todos[0]

      await act(async () => { await result.current.completeTodo(temp.id) })
      await act(async () => { await result.current.deleteTodo(temp.id) })

      expect(fetch).toHaveBeenCalledTimes(2)
      expect(result.current.todos).toEqual([temp])
    })

    it('B3: a failed complete restores only that task', async () => {
      const { result } = await loaded([todo('1'), todo('2')])
      const patch = deferred()
      vi.mocked(fetch).mockReturnValueOnce(patch.promise).mockResolvedValueOnce({ ok: true, status: 204 } as Response)

      act(() => { result.current.completeTodo('1') })
      await act(async () => { await result.current.deleteTodo('2') })
      await act(async () => { patch.resolve(fail(500)) })

      expect(result.current.todos).toEqual([todo('1')])
      expect(result.current.writeError).toMatch(/couldn't complete/i)
    })

    it('B4: a 404 removes the task, since it was deleted elsewhere', async () => {
      const { result } = await loaded([todo('1'), todo('2')])
      vi.mocked(fetch).mockResolvedValueOnce(fail(404))

      await act(async () => { await result.current.completeTodo('1') })

      expect(result.current.todos).toEqual([todo('2')])
      expect(result.current.writeError).toMatch(/already deleted/)
    })

    it('redirects to sign-in on 401', async () => {
      const { result } = await loaded([todo('1')])
      vi.mocked(fetch).mockResolvedValueOnce(fail(401))

      await act(async () => { await result.current.completeTodo('1') })

      expect(window.location.href).toBe('/auth/login')
    })
  })

  describe('deleting', () => {
    it('removes the task', async () => {
      const { result } = await loaded([todo('1'), todo('2')])
      vi.mocked(fetch).mockResolvedValueOnce({ ok: true, status: 204 } as Response)

      await act(async () => { await result.current.deleteTodo('1') })

      expect(fetch).toHaveBeenLastCalledWith('/api/todos/1', { method: 'DELETE' })
      expect(result.current.todos).toEqual([todo('2')])
    })

    it('B4: treats a 404 as success', async () => {
      const { result } = await loaded([todo('1')])
      vi.mocked(fetch).mockResolvedValueOnce(fail(404))

      await act(async () => { await result.current.deleteTodo('1') })

      expect(result.current.todos).toEqual([])
      expect(result.current.writeError).toBe(null)
    })

    it('B2, B3: a failed delete puts the task back in its place, keeping the list and other changes', async () => {
      const { result } = await loaded([todo('1'), todo('2'), todo('3')])
      const del = deferred()
      vi.mocked(fetch).mockReturnValueOnce(del.promise).mockResolvedValueOnce(ok(todo('4')))

      act(() => { result.current.deleteTodo('2') })
      await act(async () => { await result.current.addTodo('Test') })
      await act(async () => { del.resolve(fail(500)) })

      expect(result.current.todos.map(t => t.id)).toEqual(['1', '2', '3', '4'])
      expect(result.current.error).toBe(null)
      expect(result.current.writeError).toMatch(/couldn't delete/i)
    })

    it('restores the task on a network error', async () => {
      const { result } = await loaded([todo('1')])
      vi.mocked(fetch).mockRejectedValueOnce(new Error('offline'))

      await act(async () => { await result.current.deleteTodo('1') })

      expect(result.current.todos).toEqual([todo('1')])
      expect(result.current.writeError).toMatch(/couldn't reach/i)
    })

    it('redirects to sign-in on 401', async () => {
      const { result } = await loaded([todo('1')])
      vi.mocked(fetch).mockResolvedValueOnce(fail(401))

      await act(async () => { await result.current.deleteTodo('1') })

      expect(window.location.href).toBe('/auth/login')
    })
  })
})
