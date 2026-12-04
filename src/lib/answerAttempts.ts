import { useEffect, useMemo, useState } from 'react'
import { supabase } from './supabase'

/** One check of a system-checked answer, kept by the database (bingo_answer_attempts). */
export type AnswerAttempt = {
  id: string
  scan_id: string
  kind: 'blocks' | 'number'
  values: string[]
  results: boolean[]
  passed: boolean
  created_at: string
}

/**
 * What teams entered when they checked answers, newest first, by scan. Reads
 * only work signed in as an admin; for anyone else the map stays empty.
 * Refreshes every 20 seconds while mounted so new attempts appear.
 */
export function useAnswerAttempts(scanIds: string[]): Map<string, AnswerAttempt[]> {
  const key = useMemo(() => [...new Set(scanIds.filter(Boolean))].sort().join(','), [scanIds])
  const [byScan, setByScan] = useState<Map<string, AnswerAttempt[]>>(new Map())

  useEffect(() => {
    const ids = key ? key.split(',') : []
    if (ids.length === 0) { setByScan(new Map()); return }
    let live = true
    const load = async () => {
      const rows: AnswerAttempt[] = []
      for (let i = 0; i < ids.length; i += 80) {
        const { data, error } = await supabase
          .from('bingo_answer_attempts').select('*')
          .in('scan_id', ids.slice(i, i + 80)).order('created_at', { ascending: false })
        if (error) return
        rows.push(...((data ?? []) as AnswerAttempt[]))
      }
      if (!live) return
      const m = new Map<string, AnswerAttempt[]>()
      for (const r of rows) m.set(r.scan_id, [...(m.get(r.scan_id) ?? []), r])
      setByScan(m)
    }
    void load()
    const t = setInterval(() => void load(), 20000)
    return () => { live = false; clearInterval(t) }
  }, [key])

  return byScan
}
