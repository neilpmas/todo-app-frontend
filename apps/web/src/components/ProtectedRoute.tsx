import { ReactNode } from 'react'
import { useUser } from '../hooks/useUser'
import { CurrentUserContext } from '../hooks/useCurrentUser'
import { Button, buttonVariants } from './ui/button'

interface ProtectedRouteProps {
  children: ReactNode
}

// The one place /api/me is fetched: pages inside read the user with
// useCurrentUser(), so there is one request and one error state.
export default function ProtectedRoute({ children }: ProtectedRouteProps) {
  const { user, loading, error, retry } = useUser()

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <p>Loading...</p>
      </div>
    )
  }

  if (error || !user) {
    return (
      <div role="alert" className="flex flex-col items-center justify-center min-h-screen gap-4">
        <p>{error ?? 'Something went wrong loading your account.'}</p>
        <div className="flex gap-2">
          <Button onClick={retry}>Try again</Button>
          <a href="/auth/login" className={buttonVariants({ variant: 'outline' })}>
            Sign in again
          </a>
        </div>
      </div>
    )
  }

  return <CurrentUserContext.Provider value={user}>{children}</CurrentUserContext.Provider>
}
