import { ReactNode } from 'react'
import { useUser } from '../hooks/useUser'
import { Button, buttonVariants } from './ui/button'

interface ProtectedRouteProps {
  children: ReactNode
}

// Note: Dashboard also calls useUser(), resulting in two /api/me fetches.
// If that becomes a concern, lift user state into React Context.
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

  return <>{children}</>
}
