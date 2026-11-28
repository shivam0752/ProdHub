import { useEffect } from 'react'
import { supabase, isSupabaseConfigured } from '../lib/supabaseClient'
import { useAuthStore } from '../store/authStore'
import type { User, AuthChangeEvent, Session } from '@supabase/supabase-js'

const AUTH_INIT_TIMEOUT_MS = 6000

// Module-level deduplication so concurrent auth events never fire duplicate role queries
let authInitialized = false
let inFlightRoleFetch: { userId: string; promise: Promise<'user' | 'admin'> } | null = null
let resolvedRoleUserId: string | null = null

async function fetchRoleOnce(userId: string): Promise<'user' | 'admin'> {
  const { role } = useAuthStore.getState()
  if (resolvedRoleUserId === userId && role) {
    return role
  }

  if (inFlightRoleFetch && inFlightRoleFetch.userId === userId) {
    return inFlightRoleFetch.promise
  }

  const promise = (async (): Promise<'user' | 'admin'> => {
    try {
      const { data, error } = await supabase
        .from('users')
        .select('role')
        .eq('id', userId)
        .single()

      if (error) throw error
      const fetchedRole = (data?.role as 'user' | 'admin') || 'user'
      resolvedRoleUserId = userId
      return fetchedRole
    } catch (err) {
      console.error('Error fetching role:', err)
      return 'user'
    } finally {
      if (inFlightRoleFetch?.userId === userId) {
        inFlightRoleFetch = null
      }
    }
  })()

  inFlightRoleFetch = { userId, promise }
  return promise
}

async function applySession(session: Session | null) {
  const { setUser, setRole, setLoading } = useAuthStore.getState()
  const sessionUser = session?.user ?? null
  setUser(sessionUser)

  if (sessionUser) {
    const userRole = await fetchRoleOnce(sessionUser.id)
    // Only apply if user hasn't signed out while role fetch was in flight
    if (useAuthStore.getState().user?.id === sessionUser.id) {
      setRole(userRole)
    }
  } else {
    resolvedRoleUserId = null
    setRole(null)
  }

  setLoading(false)
}

/**
 * Initializes authentication state once at the application root.
 * Must be called only once (in App.tsx).
 */
export function useAuthInit() {
  useEffect(() => {
    if (authInitialized) return
    authInitialized = true

    const { setUser, setRole, setLoading } = useAuthStore.getState()

    if (isSupabaseConfigured) {
      let settled = false
      const timeoutId = window.setTimeout(() => {
        if (!settled) {
          console.warn('Auth initialization timed out; releasing loading guard.')
          setLoading(false)
        }
      }, AUTH_INIT_TIMEOUT_MS)

      const finish = () => {
        settled = true
        window.clearTimeout(timeoutId)
      }

      supabase.auth
        .getSession()
        .then(async ({ data: { session } }: { data: { session: Session | null } }) => {
          await applySession(session)
        })
        .catch((err: unknown) => {
          console.error('Error getting initial session:', err)
          setUser(null)
          setRole(null)
          setLoading(false)
        })
        .finally(finish)

      const { data: { subscription } } = supabase.auth.onAuthStateChange(
        (_event: AuthChangeEvent, session: Session | null) => {
          void applySession(session).finally(finish)
        }
      )

      return () => {
        window.clearTimeout(timeoutId)
        subscription.unsubscribe()
        authInitialized = false
      }
    } else {
      // Mock mode for local testing
      try {
        const storedUser = localStorage.getItem('prodhub_mock_user')
        const storedRole = localStorage.getItem('prodhub_mock_role')

        if (storedUser) {
          setUser(JSON.parse(storedUser))
          setRole((storedRole as 'user' | 'admin') || 'user')
        } else {
          setUser(null)
          setRole(null)
        }
      } catch {
        setUser(null)
        setRole(null)
      } finally {
        setLoading(false)
      }

      return () => {
        authInitialized = false
      }
    }
  }, [])
}

async function signInWithGoogle() {
  if (isSupabaseConfigured) {
    await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: window.location.origin
      }
    })
  } else {
    const { setUser, setRole } = useAuthStore.getState()
    const mockUser: Partial<User> = {
      id: 'mock-user-uuid-123456',
      email: 'aspiringpm@nextleap.in',
      email_confirmed_at: new Date().toISOString(),
      user_metadata: {
        full_name: 'Ananya Sharma',
        avatar_url: 'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&q=80&w=120'
      },
      app_metadata: {},
      aud: 'authenticated',
      created_at: new Date().toISOString(),
    }

    localStorage.setItem('prodhub_mock_user', JSON.stringify(mockUser))
    localStorage.setItem('prodhub_mock_role', 'admin')
    setUser(mockUser as User)
    setRole('admin')
  }
}

async function signOut() {
  const { setUser, setRole } = useAuthStore.getState()
  resolvedRoleUserId = null
  if (isSupabaseConfigured) {
    await supabase.auth.signOut()
  } else {
    localStorage.removeItem('prodhub_mock_user')
    localStorage.removeItem('prodhub_mock_role')
    setUser(null)
    setRole(null)
  }
}

export function useAuth() {
  const user = useAuthStore((s) => s.user)
  const role = useAuthStore((s) => s.role)
  const loading = useAuthStore((s) => s.loading)

  return { user, role, loading, signInWithGoogle, signOut }
}
