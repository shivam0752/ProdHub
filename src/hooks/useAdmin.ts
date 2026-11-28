import { useState, useEffect } from 'react'
import type { RealtimePostgresChangesPayload } from '@supabase/supabase-js'
import { supabase, isSupabaseConfigured } from '../lib/supabaseClient'
import type { ResourceSuggestion, Resource } from './useResources'
import { SEEDED_RESOURCES, invalidateResourcesCache } from './useResources'

export function useAdmin() {
  const [suggestions, setSuggestions] = useState<ResourceSuggestion[]>([])
  const [resources, setResources] = useState<Resource[]>([])
  const [resourcesLoading, setResourcesLoading] = useState(true)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true

    async function fetchPendingSuggestions() {
      try {
        if (isSupabaseConfigured) {
          const { data, error } = await supabase
            .from('resource_suggestions')
            .select('*')
            .eq('status', 'pending')
            .order('created_at', { ascending: false })

          if (error) throw error
          if (active) setSuggestions((data as ResourceSuggestion[]) || [])
        } else {
          const mockSuggestions = localStorage.getItem('prodhub_mock_suggestions')
          const current: ResourceSuggestion[] = mockSuggestions ? JSON.parse(mockSuggestions) : []
          if (active) setSuggestions(current.filter((s) => s.status === 'pending'))
        }
      } catch (err: unknown) {
        console.error('Error fetching suggestions:', err)
        if (active) {
          setError(err instanceof Error ? err.message : 'Failed to fetch suggestions')
        }
      } finally {
        if (active) setLoading(false)
      }
    }

    async function fetchResources() {
      try {
        if (isSupabaseConfigured) {
          const { data, error } = await supabase
            .from('resources')
            .select('*')
            .order('created_at', { ascending: false })
          if (error) throw error
          if (!active) return
          if (data && data.length > 0) {
            setResources(data as Resource[])
          } else {
            setResources(SEEDED_RESOURCES)
          }
        } else {
          const local = localStorage.getItem('prodhub_mock_resources')
          if (!active) return
          if (local) {
            const parsed: Resource[] = JSON.parse(local)
            const seededIds = new Set(SEEDED_RESOURCES.map((r) => r.id))
            const localExtras = parsed.filter((r) => !seededIds.has(r.id))
            setResources([...SEEDED_RESOURCES, ...localExtras])
          } else {
            setResources(SEEDED_RESOURCES)
          }
        }
      } catch (err: unknown) {
        console.error('Error fetching resources for admin:', err)
        if (active) setResources(SEEDED_RESOURCES)
      } finally {
        if (active) setResourcesLoading(false)
      }
    }

    void fetchPendingSuggestions()
    void fetchResources()

    if (isSupabaseConfigured) {
      const channel = supabase
        .channel('admin-resource-suggestions')
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'resource_suggestions'
          },
          (payload: RealtimePostgresChangesPayload<ResourceSuggestion>) => {
            if (payload.eventType === 'INSERT') {
              const newSuggestion = payload.new
              if (newSuggestion.status === 'pending') {
                setSuggestions((prev) => [newSuggestion, ...prev])
              }
            } else if (payload.eventType === 'UPDATE' || payload.eventType === 'DELETE') {
              const updatedRow = payload.eventType === 'UPDATE' ? payload.new : undefined
              const oldRow = payload.old
              const id = updatedRow?.id || oldRow?.id

              if (payload.eventType === 'DELETE' || (updatedRow && updatedRow.status !== 'pending')) {
                setSuggestions((prev) => prev.filter((item) => item.id !== id))
              } else if (updatedRow && updatedRow.status === 'pending') {
                setSuggestions((prev) => {
                  const exists = prev.some((item) => item.id === id)
                  if (exists) {
                    return prev.map((item) => (item.id === id ? updatedRow : item))
                  }
                  return [updatedRow, ...prev]
                })
              }
            }
          }
        )
        .subscribe()

      return () => {
        active = false
        supabase.removeChannel(channel)
      }
    }

    return () => {
      active = false
    }
  }, [])

  const updateResource = async (
    id: string,
    updates: Partial<Pick<Resource, 'title' | 'url' | 'description' | 'editorial_note' | 'type' | 'tags'>>
  ) => {
    if (isSupabaseConfigured) {
      const { error } = await supabase
        .from('resources')
        .update(updates)
        .eq('id', id)
      if (error) throw error
    } else {
      const local = localStorage.getItem('prodhub_mock_resources')
      const all: Resource[] = local ? JSON.parse(local) : SEEDED_RESOURCES
      const updated = all.map((r) => (r.id === id ? { ...r, ...updates } : r))
      localStorage.setItem('prodhub_mock_resources', JSON.stringify(updated))
    }
    invalidateResourcesCache()
    setResources((prev) => prev.map((r) => (r.id === id ? { ...r, ...updates } : r)))
  }

  const deleteResource = async (id: string) => {
    if (isSupabaseConfigured) {
      const { error } = await supabase
        .from('resources')
        .delete()
        .eq('id', id)
      if (error) throw error
    } else {
      const local = localStorage.getItem('prodhub_mock_resources')
      const all: Resource[] = local ? JSON.parse(local) : SEEDED_RESOURCES
      const filtered = all.filter((r) => r.id !== id)
      localStorage.setItem('prodhub_mock_resources', JSON.stringify(filtered))
    }
    invalidateResourcesCache()
    setResources((prev) => prev.filter((r) => r.id !== id))
  }

  const approveSuggestion = async (suggestionId: string, editorialNote: string) => {
    if (!editorialNote.trim()) {
      throw new Error('Editorial note is required before approval')
    }

    if (isSupabaseConfigured) {
      const { data: suggestion, error: fetchErr } = await supabase
        .from('resource_suggestions')
        .select('*')
        .eq('id', suggestionId)
        .single()

      if (fetchErr) throw fetchErr
      if (!suggestion) throw new Error('Suggestion not found')

      const { error: insertErr } = await supabase
        .from('resources')
        .insert([
          {
            title: suggestion.title,
            type: suggestion.type,
            url: suggestion.url,
            description: suggestion.description,
            editorial_note: editorialNote,
            approved: true
          }
        ])

      if (insertErr) throw insertErr

      const { error: updateErr } = await supabase
        .from('resource_suggestions')
        .update({ status: 'approved' })
        .eq('id', suggestionId)

      if (updateErr) throw updateErr

      invalidateResourcesCache()
      setSuggestions((prev) => prev.filter((item) => item.id !== suggestionId))
    } else {
      const mockSuggestions = localStorage.getItem('prodhub_mock_suggestions')
      const currentSuggestions: ResourceSuggestion[] = mockSuggestions ? JSON.parse(mockSuggestions) : []
      const suggestion = currentSuggestions.find((s) => s.id === suggestionId)

      if (!suggestion) throw new Error('Suggestion not found')
      suggestion.status = 'approved'
      localStorage.setItem('prodhub_mock_suggestions', JSON.stringify(currentSuggestions))

      const mockResources = localStorage.getItem('prodhub_mock_resources')
      const currentResources: Resource[] = mockResources ? JSON.parse(mockResources) : []

      const newResource: Resource = {
        id: `mock-res-${Date.now()}`,
        title: suggestion.title,
        type: suggestion.type,
        url: suggestion.url,
        description: suggestion.description,
        editorial_note: editorialNote,
        approved: true,
        created_at: new Date().toISOString()
      }
      currentResources.push(newResource)
      localStorage.setItem('prodhub_mock_resources', JSON.stringify(currentResources))

      invalidateResourcesCache()
      setSuggestions((prev) => prev.filter((item) => item.id !== suggestionId))
    }
  }

  const rejectSuggestion = async (suggestionId: string) => {
    if (isSupabaseConfigured) {
      const { error } = await supabase
        .from('resource_suggestions')
        .update({ status: 'rejected' })
        .eq('id', suggestionId)

      if (error) throw error

      setSuggestions((prev) => prev.filter((item) => item.id !== suggestionId))
    } else {
      const mockSuggestions = localStorage.getItem('prodhub_mock_suggestions')
      const currentSuggestions: ResourceSuggestion[] = mockSuggestions ? JSON.parse(mockSuggestions) : []
      const suggestion = currentSuggestions.find((s) => s.id === suggestionId)

      if (!suggestion) throw new Error('Suggestion not found')
      suggestion.status = 'rejected'
      localStorage.setItem('prodhub_mock_suggestions', JSON.stringify(currentSuggestions))

      setSuggestions((prev) => prev.filter((item) => item.id !== suggestionId))
    }
  }

  return {
    suggestions,
    loading,
    error,
    resources,
    resourcesLoading,
    updateResource,
    deleteResource,
    approveSuggestion,
    rejectSuggestion
  }
}
