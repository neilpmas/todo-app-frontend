import { useState, useEffect, useCallback } from 'react'
import { redirectToSignIn } from '@/lib/signIn'

export interface User {
  id: string
  name?: string
  email?: string
  picture?: string
}

type Result = { user: User } | { error: string } | { redirecting: true }

async function fetchMe(): Promise<Result> {
  try {
    const res = await fetch('/api/me')
    if (res.ok) return { user: await res.json() }
    if (res.status === 401) {
      return redirectToSignIn() ? { redirecting: true } : { error: "We couldn't sign you in." }
    }
    if (res.status === 503) return { error: 'The app is starting up or briefly unavailable.' }
    return { error: 'Something went wrong loading your account.' }
  } catch (err) {
    console.error('Failed to fetch user', err)
    return { error: "Couldn't reach the app. Check your connection." }
  }
}

/**
 * The signed-in user. `error` is set when /api/me fails for any reason other
 * than a normal sign-in redirect (the BFF is down or erroring, the network is
 * gone, or sign-in keeps failing), so the page can say so instead of rendering
 * nothing. While a sign-in redirect is under way, `loading` stays true.
 */
export function useUser() {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const apply = useCallback((result: Result) => {
    if ('redirecting' in result) return
    if ('user' in result) setUser(result.user)
    setError('error' in result ? result.error : null)
    setLoading(false)
  }, [])

  useEffect(() => {
    fetchMe().then(apply)
  }, [apply])

  const retry = useCallback(() => {
    setLoading(true)
    setError(null)
    return fetchMe().then(apply)
  }, [apply])

  return { user, loading, error, retry }
}
