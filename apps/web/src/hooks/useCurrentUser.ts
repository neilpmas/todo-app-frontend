import { createContext, useContext } from 'react'
import type { User } from './useUser'

// ProtectedRoute fetches the user once (useUser) and provides it here, so the
// pages inside it share one /api/me result and one error state. A second
// useUser() in a page meant a second fetch whose failure rendered nothing.
export const CurrentUserContext = createContext<User | null>(null)

/** The signed-in user. Only for components rendered inside ProtectedRoute. */
export function useCurrentUser(): User {
  const user = useContext(CurrentUserContext)
  if (!user) {
    throw new Error('useCurrentUser() must be used inside <ProtectedRoute>')
  }
  return user
}
