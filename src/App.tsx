import { lazy, Suspense, type ComponentType } from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { useAuth, useAuthInit } from './hooks/useAuth'
import { Toaster } from 'react-hot-toast'
import AppShell from './components/AppShell'

// Retry once with a full reload if a chunk hash becomes stale after a Vercel deployment
function lazyWithRetry<T extends ComponentType<unknown>>(
  importer: () => Promise<{ default: T }>
) {
  return lazy(async () => {
    const storageKey = 'prodhub_chunk_reload'
    try {
      const mod = await importer()
      sessionStorage.removeItem(storageKey)
      return mod
    } catch (error) {
      const hasReloaded = sessionStorage.getItem(storageKey) === '1'
      if (!hasReloaded) {
        sessionStorage.setItem(storageKey, '1')
        window.location.reload()
        return new Promise<never>(() => {})
      }
      throw error
    }
  })
}

const Login = lazyWithRetry(() => import('./pages/Login'))
const Home = lazyWithRetry(() => import('./pages/Home'))
const Tools = lazyWithRetry(() => import('./pages/Tools'))
const Resources = lazyWithRetry(() => import('./pages/Resources'))
const ResumeTips = lazyWithRetry(() => import('./pages/ResumeTips'))
const Cheatsheet = lazyWithRetry(() => import('./pages/Cheatsheet'))
const Feedback = lazyWithRetry(() => import('./pages/Feedback'))
const Admin = lazyWithRetry(() => import('./pages/Admin'))

function FullscreenSpinner({ label }: { label?: string }) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-neutral-50">
      <div className="flex flex-col items-center gap-2">
        <div className="w-8 h-8 border-4 border-brand-accent border-t-transparent animate-spin rounded-full"></div>
        {label && <span className="font-mono text-xs text-neutral-400">{label}</span>}
      </div>
    </div>
  )
}

// Protected Route wrapper
function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth()

  if (loading) {
    return <FullscreenSpinner label="Loading Session..." />
  }

  return user ? <AppShell>{children}</AppShell> : <Navigate to="/login" replace />
}

// Admin Route wrapper
function AdminRoute({ children }: { children: React.ReactNode }) {
  const { user, role, loading } = useAuth()

  if (loading) {
    return <FullscreenSpinner />
  }

  if (!user) {
    return <Navigate to="/login" replace />
  }

  return role === 'admin' ? <AppShell>{children}</AppShell> : <Navigate to="/" replace />
}

export default function App() {
  // Initialize authentication state listener once at app root
  useAuthInit()

  return (
    <BrowserRouter>
      <Toaster
        position="bottom-right"
        toastOptions={{
          className: 'font-display font-semibold text-sm rounded-none border-2 border-neutral-900 bg-neutral-0 text-neutral-950',
          duration: 4000,
          style: {
            boxShadow: 'none',
          },
          success: {
            iconTheme: {
              primary: 'var(--color-brand-positive)',
              secondary: 'var(--color-neutral-0)',
            },
          },
          error: {
            iconTheme: {
              primary: 'var(--color-brand-danger)',
              secondary: 'var(--color-neutral-0)',
            },
          }
        }}
      />
      <Suspense fallback={<FullscreenSpinner />}>
        <Routes>
          <Route path="/login" element={<Login />} />

          {/* Protected Routes */}
          <Route path="/" element={<ProtectedRoute><Home /></ProtectedRoute>} />
          <Route path="/tools" element={<ProtectedRoute><Tools /></ProtectedRoute>} />
          <Route path="/resources" element={<ProtectedRoute><Resources /></ProtectedRoute>} />
          <Route path="/resume-tips" element={<ProtectedRoute><ResumeTips /></ProtectedRoute>} />
          <Route path="/cheatsheet" element={<ProtectedRoute><Cheatsheet /></ProtectedRoute>} />
          <Route path="/feedback" element={<ProtectedRoute><Feedback /></ProtectedRoute>} />

          {/* Admin Route */}
          <Route path="/admin" element={<AdminRoute><Admin /></AdminRoute>} />

          {/* Catch-all */}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  )
}
