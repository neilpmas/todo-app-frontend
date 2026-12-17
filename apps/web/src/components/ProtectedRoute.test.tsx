import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import ProtectedRoute from './ProtectedRoute'
import { useUser } from '@/hooks/useUser'

vi.mock('@/hooks/useUser')

describe('ProtectedRoute', () => {
  it('shows the error with a way forward instead of a blank page', () => {
    const retry = vi.fn()
    vi.mocked(useUser).mockReturnValue({ user: null, loading: false, error: 'The app is starting up.', retry })

    render(<ProtectedRoute><p>secret</p></ProtectedRoute>)

    expect(screen.getByRole('alert')).toHaveTextContent('The app is starting up.')
    expect(screen.queryByText('secret')).toBeNull()
    expect(screen.getByRole('link', { name: 'Sign in again' })).toHaveAttribute('href', '/auth/login')
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(retry).toHaveBeenCalled()
  })

  it('renders its children for a signed-in user', () => {
    vi.mocked(useUser).mockReturnValue({ user: { id: '1' }, loading: false, error: null, retry: vi.fn() })

    render(<ProtectedRoute><p>secret</p></ProtectedRoute>)

    expect(screen.getByText('secret')).toBeInTheDocument()
  })
})
