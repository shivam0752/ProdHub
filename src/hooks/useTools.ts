import { useState, useEffect } from 'react'
import { supabase, isSupabaseConfigured } from '../lib/supabaseClient'
import { SEEDED_TOOLS } from '../constants/tools'
import type { Tool } from '../constants/tools'

let cachedTools: Tool[] | null = null
let inFlightToolsFetch: Promise<Tool[]> | null = null

async function loadToolsFromSource(): Promise<Tool[]> {
  if (cachedTools) return cachedTools
  if (inFlightToolsFetch) return inFlightToolsFetch

  inFlightToolsFetch = (async () => {
    try {
      if (isSupabaseConfigured) {
        const { data, error } = await supabase
          .from('tools')
          .select('id, category, title, definition, example, deep_dive')
          .order('title', { ascending: true })

        if (error) throw error

        const resolved = data && data.length > 0 ? (data as Tool[]) : SEEDED_TOOLS
        cachedTools = resolved
        return resolved
      }

      cachedTools = SEEDED_TOOLS
      return SEEDED_TOOLS
    } finally {
      inFlightToolsFetch = null
    }
  })()

  return inFlightToolsFetch
}

export function useTools() {
  const [tools, setTools] = useState<Tool[]>(() => cachedTools ?? [])
  const [loading, setLoading] = useState(() => cachedTools === null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (cachedTools) return

    let active = true

    async function fetchTools() {
      try {
        const data = await loadToolsFromSource()
        if (!active) return
        setTools(data)
      } catch (err: unknown) {
        console.error('Error fetching tools from Supabase:', err)
        if (!active) return
        const message = err instanceof Error ? err.message : 'Failed to fetch tools'
        setError(message)
        // Fallback on error to ensure app works
        setTools(SEEDED_TOOLS)
      } finally {
        if (active) {
          setLoading(false)
        }
      }
    }

    void fetchTools()
    return () => {
      active = false
    }
  }, [])

  return { tools, loading, error }
}
