// Sending the user to /auth/login on a 401 is right once. If they come straight
// back signed in and the next call is a 401 again (the backend rejecting a token
// bezzie accepts: an audience or issuer mismatch, a clock problem), redirecting
// again loops forever between this app and Auth0. So redirect at most once in
// a short window, and otherwise let the caller show an error.
const KEY = 'signInRedirectAt'
const WINDOW_MS = 60_000

/** Redirects to sign-in and returns true, or returns false if one just happened. */
export function redirectToSignIn(): boolean {
  const now = Date.now()
  try {
    const last = Number(sessionStorage.getItem(KEY) ?? 0)
    if (now - last < WINDOW_MS) {
      return false
    }
    // Only a redirect starts the window. Writing on every call would keep
    // pushing it forward, so a user retrying more often than once a minute
    // would never be redirected again.
    sessionStorage.setItem(KEY, String(now))
  } catch {
    // Storage blocked (private mode, a sandboxed frame): redirect anyway, as before.
  }
  window.location.href = '/auth/login'
  return true
}
