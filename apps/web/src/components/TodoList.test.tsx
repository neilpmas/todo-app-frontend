import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { TodoList } from './TodoList'
import { MAX_TITLE_LENGTH } from '@/hooks/useTodos'

const saved = { id: '1', userId: 'u', title: 'Saved', completedAt: null, createdAt: '2024-01-01T00:00:00.000Z' }
const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response
const fail = (status: number) => ({ ok: false, status, json: async () => ({}) }) as Response

describe('TodoList', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn())
    sessionStorage.clear()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  async function renderLoaded() {
    vi.mocked(fetch).mockResolvedValueOnce(ok([saved]))
    render(<TodoList />)
    await screen.findByText('Saved')
  }

  function add(title: string) {
    const input = screen.getByRole('textbox', { name: 'New task' })
    fireEvent.change(input, { target: { value: title } })
    fireEvent.click(screen.getByRole('button', { name: /add/i }))
  }

  it('B2: a failed add keeps the list, shows a dismissible message and gives the title back', async () => {
    await renderLoaded()
    vi.mocked(fetch).mockResolvedValueOnce(fail(500))

    add('New task title')

    expect(await screen.findByRole('alert')).toHaveTextContent(/couldn't add/i)
    expect(screen.getByText('Saved')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'New task' })).toHaveValue('New task title')

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('B1: complete and delete are disabled until a new task is saved', async () => {
    await renderLoaded()
    let resolve!: (res: Response) => void
    vi.mocked(fetch).mockReturnValueOnce(new Promise<Response>(r => { resolve = r }))

    add('Pending')

    expect(await screen.findByText('Saving…')).toBeInTheDocument()
    const completes = screen.getAllByRole('button', { name: 'Complete task' })
    const deletes = screen.getAllByRole('button', { name: 'Delete task' })
    expect(completes[1]).toBeDisabled()
    expect(deletes[1]).toBeDisabled()

    resolve(ok({ ...saved, id: '2', title: 'Pending' }))
    await waitFor(() => expect(screen.queryByText('Saving…')).not.toBeInTheDocument())
    expect(screen.getAllByRole('button', { name: 'Delete task' })[1]).toBeEnabled()
  })

  it('B5: the input stops at the title limit', async () => {
    await renderLoaded()

    expect(screen.getByRole('textbox', { name: 'New task' })).toHaveAttribute('maxLength', String(MAX_TITLE_LENGTH))
  })

  it("shows the load error's own message", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(fail(503))
    render(<TodoList />)

    expect(await screen.findByText(/starting up/)).toBeInTheDocument()
  })
})
