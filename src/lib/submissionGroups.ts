// The Approvals page shows everything one team sent for one card as ONE box:
// photos, clips, links, the typed answer and the battle result together, with a
// checklist of what the card still needs. Pure display logic: it reads rows and
// never writes, so scores, scans and submissions are untouched.

import type { BingoPhotoSubmission } from '../types/database.ts'
import { inputKinds, isComplete, type CompletionInputs, type InputKind, type InputProgress } from './completionInputs.ts'

type Sub = BingoPhotoSubmission

/** Which card input a submission row satisfies. Mirrors the approve code and the database trigger. */
export function kindOf(s: Pick<Sub, 'media_type'>): InputKind {
  switch (s.media_type) {
    case 'video': return 'video'
    case 'link': return 'link'
    case 'versus': return 'versus'
    case 'text': return 'answer'
    default: return 'photo'
  }
}

const KIND_ORDER: InputKind[] = ['photo', 'video', 'link', 'versus', 'answer']
const byCreated = (a: Sub, b: Sub) => a.created_at.localeCompare(b.created_at)

export type SubmissionGroup = {
  key: string
  teamId: string
  taskId: string
  scanId: string | null
  /** Rows that need a look or count towards the card: photos first, then result, then text. */
  current: Sub[]
  /** Rejected rows the team has since replaced with a newer one of the same kind. Newest first. */
  earlier: Sub[]
  /** Every row, current and earlier. */
  all: Sub[]
  latestAt: string
}

/**
 * One group per team and card (the scan, so a card placed in two boxes stays
 * two groups). Nothing is dropped: a row either shows in `current` or sits in
 * `earlier`, and anything pending or approved is always in `current`.
 * Groups with something waiting come first, then newest activity first.
 */
export function groupSubmissions(subs: Sub[]): SubmissionGroup[] {
  const map = new Map<string, Sub[]>()
  for (const s of subs) {
    const key = s.scan_id ?? `${s.team_id}|${s.task_id}`
    const list = map.get(key)
    if (list) list.push(s); else map.set(key, [s])
  }
  const groups: SubmissionGroup[] = []
  for (const [key, list] of map) {
    const all = [...list].sort(byCreated)
    const current: Sub[] = []
    const earlier: Sub[] = []
    for (const s of all) {
      const k = kindOf(s)
      const replaced = s.status === 'rejected' && all.some(o => o.id !== s.id && kindOf(o) === k && byCreated(o, s) > 0)
      ;(replaced ? earlier : current).push(s)
    }
    current.sort((a, b) => KIND_ORDER.indexOf(kindOf(a)) - KIND_ORDER.indexOf(kindOf(b)) || byCreated(a, b))
    earlier.sort((a, b) => byCreated(b, a))
    groups.push({
      key, teamId: all[0].team_id, taskId: all[0].task_id, scanId: all[0].scan_id,
      current, earlier, all, latestAt: all[all.length - 1].created_at,
    })
  }
  const waiting = (g: SubmissionGroup) => g.all.some(s => s.status === 'pending')
  return groups.sort((a, b) => Number(waiting(b)) - Number(waiting(a)) || b.latestAt.localeCompare(a.latestAt))
}

export type StepState = 'approved' | 'pending' | 'rejected' | 'missing'
export type Step = {
  kind: InputKind; rule: CompletionInputs[InputKind]; state: StepState; bySystem: boolean
  /** Typed answers only: how it is judged, in words for the admin. */
  note?: string
}

/**
 * What the card asks for and where each part stands, plus whether the card is
 * finished now and whether approving everything waiting would finish it.
 */
export function checklist(inputs: CompletionInputs, rows: Sub[], answerOk: boolean, cardChecksAnswer = false) {
  const steps: Step[] = inputKinds(inputs).map(kind => {
    const mine = rows.filter(r => kindOf(r) === kind)
    const bySystem = kind === 'answer' && answerOk && !mine.some(r => r.status === 'approved')
    const state: StepState =
      bySystem || mine.some(r => r.status === 'approved') ? 'approved'
      : mine.some(r => r.status === 'pending') ? 'pending'
      : mine.some(r => r.status === 'rejected') ? 'rejected' : 'missing'
    let note: string | undefined
    if (kind === 'answer') {
      note = bySystem ? 'passed, checked by the system'
        : mine.length > 0 ? 'free text, you decide'
        : cardChecksAnswer ? 'not passed yet (system-checked)'
        : 'nothing typed yet'
    }
    return { kind, rule: inputs[kind], state, bySystem, note }
  })
  const now: InputProgress = {}
  const ifApproved: InputProgress = {}
  for (const s of steps) {
    if (s.state === 'approved') now[s.kind] = true
    if (s.state === 'approved' || s.state === 'pending') ifApproved[s.kind] = true
  }
  return { steps, complete: isComplete(inputs, now), completeIfApproved: isComplete(inputs, ifApproved) }
}
