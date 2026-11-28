import { useState, useEffect, useCallback } from 'react'
import { supabase, isSupabaseConfigured } from '../lib/supabaseClient'
import { useAuthStore } from '../store/authStore'
import { logAnalyticsEvent } from '../lib/analytics'

export interface FeedbackItem {
  id: string
  user_id?: string
  name: string
  text: string
  rating?: number
  created_at: string
}

interface UseFeedbackOptions {
  autoFetch?: boolean
}

export function useFeedback({ autoFetch = true }: UseFeedbackOptions = {}) {
  const [feedbackList, setFeedbackList] = useState<FeedbackItem[]>([])
  const [loading, setLoading] = useState(autoFetch)
  const [error, setError] = useState<string | null>(null)
  const user = useAuthStore((s) => s.user)

  const fetchFeedback = useCallback(async () => {
    try {
      if (isSupabaseConfigured) {
        const { data, error } = await supabase
          .from('feedback')
          .select('*')
          .order('created_at', { ascending: false })

        if (error) throw error
        setFeedbackList((data as FeedbackItem[]) || [])
      } else {
        const mockFeedback = localStorage.getItem('prodhub_mock_feedback')
        setFeedbackList(mockFeedback ? (JSON.parse(mockFeedback) as FeedbackItem[]) : [])
      }
    } catch (err: unknown) {
      console.error('Error fetching feedback:', err)
      setError(err instanceof Error ? err.message : 'Failed to fetch feedback')

      const mockFeedback = localStorage.getItem('prodhub_mock_feedback')
      setFeedbackList(mockFeedback ? (JSON.parse(mockFeedback) as FeedbackItem[]) : [])
    } finally {
      setLoading(false)
    }
  }, [])

  const submitFeedback = async (name: string, text: string, rating: number) => {
    const isUuid = (val: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val)
    const validUserId = user?.id && isUuid(user.id) ? user.id : null

    const feedbackData = {
      user_id: validUserId,
      name,
      text,
      rating: rating || null
    }

    try {
      if (isSupabaseConfigured) {
        // 1. Submit to feedback table
        const { data, error } = await supabase
          .from('feedback')
          .insert([feedbackData])
          .select()

        if (error) throw error

        // 2. If a rating is chosen, upsert into ratings table as well
        if (rating && user && isUuid(user.id)) {
          const { error: ratingErr } = await supabase
            .from('ratings')
            .upsert(
              { user_id: user.id, score: rating },
              { onConflict: 'user_id' }
            )
          if (ratingErr) {
            console.error('Failed to sync rating to ratings table:', ratingErr)
          } else {
            void logAnalyticsEvent('rating_submitted', { score: rating })
          }
        }

        void logAnalyticsEvent('feedback_submitted', { rating })

        if (autoFetch) {
          await fetchFeedback()
        }
        return data
      } else {
        throw new Error('Supabase not configured, falling back to mock mode')
      }
    } catch (err: unknown) {
      console.warn('Supabase insert failed, using mock mode fallback:', err)

      const mockFeedback = localStorage.getItem('prodhub_mock_feedback')
      const current: FeedbackItem[] = mockFeedback ? JSON.parse(mockFeedback) : []
      const newFeedback: FeedbackItem = {
        id: `mock-fb-${Date.now()}`,
        user_id: user?.id || 'mock-user-uuid-123456',
        name,
        text,
        rating: rating || undefined,
        created_at: new Date().toISOString()
      }
      current.unshift(newFeedback)
      localStorage.setItem('prodhub_mock_feedback', JSON.stringify(current))

      if (rating) {
        const mockRatings = localStorage.getItem('prodhub_mock_ratings')
        const currentRatings: { user_id: string; score: number }[] = mockRatings ? JSON.parse(mockRatings) : []
        const userId = user?.id || 'mock-user-uuid-123456'
        const existingIdx = currentRatings.findIndex((r) => r.user_id === userId)
        if (existingIdx >= 0) {
          currentRatings[existingIdx].score = rating
        } else {
          currentRatings.push({ user_id: userId, score: rating })
        }
        localStorage.setItem('prodhub_mock_ratings', JSON.stringify(currentRatings))
        void logAnalyticsEvent('rating_submitted', { score: rating })
      }

      void logAnalyticsEvent('feedback_submitted', { rating })
      if (autoFetch) {
        setFeedbackList(current)
      }
      return [newFeedback]
    }
  }

  useEffect(() => {
    if (!autoFetch) return
    let active = true

    async function load() {
      try {
        if (isSupabaseConfigured) {
          const { data, error } = await supabase
            .from('feedback')
            .select('*')
            .order('created_at', { ascending: false })

          if (error) throw error
          if (active) setFeedbackList((data as FeedbackItem[]) || [])
        } else {
          const mockFeedback = localStorage.getItem('prodhub_mock_feedback')
          if (active) {
            setFeedbackList(mockFeedback ? (JSON.parse(mockFeedback) as FeedbackItem[]) : [])
          }
        }
      } catch (err: unknown) {
        console.error('Error fetching feedback:', err)
        if (!active) return
        setError(err instanceof Error ? err.message : 'Failed to fetch feedback')
        const mockFeedback = localStorage.getItem('prodhub_mock_feedback')
        setFeedbackList(mockFeedback ? (JSON.parse(mockFeedback) as FeedbackItem[]) : [])
      } finally {
        if (active) setLoading(false)
      }
    }

    void load()
    return () => {
      active = false
    }
  }, [autoFetch])

  return { feedbackList, loading, error, submitFeedback, refetch: fetchFeedback }
}
