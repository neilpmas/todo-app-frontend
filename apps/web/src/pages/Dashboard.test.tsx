import { render, screen } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import Dashboard from './Dashboard'
import { CurrentUserContext } from '@/hooks/useCurrentUser'
import { useServerInfo } from '@/hooks/useServerInfo'

vi.mock('@/hooks/useServerInfo')
vi.mock('@/components/TodoList', () => ({
  TodoList: () => null,
}))

describe('Dashboard', () => {
  it('logs out via a POST form, not a GET link', () => {
    vi.mocked(useServerInfo).mockReturnValue({ info: null, loading: true })

    render(
      <CurrentUserContext.Provider value={{ id: 'user-1', name: 'Test User', email: 'test@example.com' }}>
        <Dashboard />
      </CurrentUserContext.Provider>,
    )

    const logoutButton = screen.getByRole('button', { name: 'Logout' })
    const form = logoutButton.closest('form')

    // bezzie only registers /auth/logout as a POST route -- a GET (e.g. a plain
    // <a href>) 404s. This guards against that regressing back to a link.
    expect(form).not.toBeNull()
    expect(form).toHaveAttribute('action', '/auth/logout')
    expect(form).toHaveAttribute('method', 'post')
  })
})
