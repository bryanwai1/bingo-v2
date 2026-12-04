import type { ReactNode } from 'react'
import type { BingoPhotoSubmission } from '../types/database'
import { INPUT_LABELS, type CompletionInputs } from '../lib/completionInputs'
import { checklist, kindOf, type StepState, type SubmissionGroup } from '../lib/submissionGroups'
import type { AnswerAttempt } from '../lib/answerAttempts'
import type { AnswerBlock } from '../lib/answerBlocks'
import { flagByCode, flagUrl } from '../lib/flags'

type Sub = BingoPhotoSubmission

const RING = { approved: '#16a34a', rejected: '#dc2626', pending: 'var(--a-border)' } as const
const STEP_MARK: Record<StepState, { mark: string; color: string }> = {
  approved: { mark: '✓', color: '#16a34a' },
  pending: { mark: '⏳', color: '#d97706' },
  rejected: { mark: '✗', color: '#dc2626' },
  missing: { mark: '○', color: 'var(--a-text-3)' },
}

/** What the team entered for one checked answer, laid out per question. */
function AttemptView({ attempt, blocks }: { attempt: AnswerAttempt; blocks: AnswerBlock[] }) {
  const when = new Date(attempt.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  const rows = attempt.kind === 'number' || blocks.length === 0
    ? attempt.values.map((v, i) => ({ q: attempt.kind === 'number' ? 'Number' : `Answer ${i + 1}`, v, kind: 'text' as const, ok: attempt.results[i] }))
    : blocks.map((b, i) => ({ q: b.question || `Question ${i + 1}`, v: attempt.values[i] ?? '', kind: b.kind, ok: attempt.results[i] }))
  return (
    <div className="rounded-lg border a-border p-2" style={{ background: 'var(--a-surface)' }}>
      <p className="text-[10px] font-black mb-1.5" style={{ color: attempt.passed ? '#16a34a' : '#dc2626' }}>
        {attempt.passed ? '✓ Passed' : '✗ Not right'} <span className="a-text-3 font-bold">· {when}</span>
      </p>
      <div className="flex flex-col gap-1.5">
        {rows.map((r, i) => (
          <div key={i}>
            <p className="text-[10px] a-text-3 truncate" title={r.q}>
              <span style={{ color: r.ok ? '#16a34a' : '#dc2626' }}>{r.ok ? '✓' : '✗'}</span> {r.q}
            </p>
            {r.kind === 'choice' ? (
              <div className="flex flex-wrap gap-1 mt-0.5">
                {r.v.split(',').filter(Boolean).map(code => (
                  <span key={code} className="inline-flex items-center gap-1 rounded border a-border px-1 py-0.5 text-[10px] font-bold a-text">
                    <img src={flagUrl(code)} alt="" className="w-4 h-3 object-cover" />{flagByCode(code)?.name ?? code}
                  </span>
                ))}
                {!r.v && <span className="text-[10px] a-text-3">nothing picked</span>}
              </div>
            ) : (
              <p className="text-xs font-bold a-text break-words">{r.v || '—'}</p>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

/**
 * Everything one team sent for one card, as a single box: the photos, the typed
 * answer and the battle result side by side, a checklist of what the card needs,
 * and one Approve / Reject for the lot. Earlier rejected attempts are collapsed.
 * It only calls the page's existing approve / reject / undo handlers.
 */
export function SubmissionGroupCard({
  group, teamName, taskTitle, inputs, answerOk, cardChecksAnswer, attempts = [], blocks = [], renderThumb, selected, onSelect,
  onSetStatus, onUndo, busy, readOnly,
}: {
  group: SubmissionGroup
  teamName: string
  taskTitle: string
  inputs: CompletionInputs
  answerOk: boolean
  /** The card has a correct answer the system checks (fixed, number or several questions). */
  cardChecksAnswer: boolean
  /** What the team entered each time they checked the answer, newest first. */
  attempts?: AnswerAttempt[]
  /** The card's questions, to label what was entered. */
  blocks?: AnswerBlock[]
  renderThumb: (sub: Sub) => ReactNode
  selected: Set<string>
  onSelect: (subs: Sub[], checked: boolean) => void
  onSetStatus: (subs: Sub[], status: 'approved' | 'rejected') => void
  onUndo: (sub: Sub) => void
  busy: boolean
  readOnly: boolean
}) {
  const pending = group.all.filter(s => s.status === 'pending')
  const { steps, complete, completeIfApproved } = checklist(inputs, group.all, answerOk, cardChecksAnswer)
  const allSelected = group.all.every(s => selected.has(s.id))
  const missing = steps.filter(s => (s.rule === 'required' || s.rule === 'auto') && s.state !== 'approved' && s.state !== 'pending')

  const item = (sub: Sub) => {
    const ring = RING[sub.status]
    const k = kindOf(sub)
    return (
      <div key={sub.id} className="rounded-xl overflow-hidden border-2" style={{ borderColor: ring, background: 'var(--a-surface)' }}>
        <div className="a-surface-2">{renderThumb(sub)}</div>
        <div className="p-2">
          <p className="text-[11px] font-black a-text truncate">
            {INPUT_LABELS[k].emoji} {INPUT_LABELS[k].label}
            <span style={{ color: ring }}>
              {sub.status === 'approved' ? ' ✓ approved' : sub.status === 'rejected' ? ' ✗ rejected' : ''}
            </span>
          </p>
          {sub.status === 'rejected' && sub.review_note && (
            <p className="text-[11px] a-text-3 truncate" title={sub.review_note}>“{sub.review_note}”</p>
          )}
          {!readOnly && (
            sub.status === 'pending' ? (
              <div className="grid grid-cols-2 gap-1.5 mt-1.5">
                <button onClick={() => onSetStatus([sub], 'approved')} disabled={busy}
                  className="py-1.5 rounded-md text-[11px] font-black text-white bg-green-600 hover:bg-green-500 disabled:opacity-40">✓</button>
                <button onClick={() => onSetStatus([sub], 'rejected')} disabled={busy}
                  className="py-1.5 rounded-md text-[11px] font-black text-red-500 border border-red-500/40 hover:bg-red-500/10 disabled:opacity-40">✗</button>
              </div>
            ) : (
              <button onClick={() => onUndo(sub)} disabled={busy}
                className="mt-1 text-[11px] a-text-3 hover:a-text underline">Undo</button>
            )
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="rounded-2xl border-2 a-border a-surface-2 p-3"
         style={{ borderColor: pending.length > 0 ? 'var(--a-brand)' : undefined }}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mb-3">
        <input type="checkbox" checked={allSelected} onChange={e => onSelect(group.all, e.target.checked)}
          aria-label="Select this group" className="w-4 h-4 accent-teal-500" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-black a-text truncate">{teamName} · {taskTitle}</p>
          <div className="flex flex-wrap items-center gap-1.5 mt-1">
            {steps.map(s => (
              <span key={s.kind} className="text-[10px] font-bold rounded-full px-2 py-0.5 border a-border"
                    style={{ color: STEP_MARK[s.state].color }}
                    title={s.rule === 'optional' ? 'Optional' : 'Needed'}>
                {STEP_MARK[s.state].mark} {INPUT_LABELS[s.kind].label}
                {s.note ? ` · ${s.note}` : ''}{s.rule === 'optional' ? ' (optional)' : ''}
              </span>
            ))}
            {complete && <span className="text-[10px] font-black text-green-500">Tile complete</span>}
          </div>
        </div>
      </div>

      {attempts.length > 0 && (
        <div className="mb-3">
          <p className="text-[11px] font-black a-text mb-1.5">✏️ What the team entered</p>
          <AttemptView attempt={attempts[0]} blocks={blocks} />
          {attempts.length > 1 && (
            <details className="mt-1.5">
              <summary className="text-[11px] font-bold a-text-3 cursor-pointer select-none">
                Earlier checks ({attempts.length - 1})
              </summary>
              <div className="flex flex-col gap-1.5 mt-1.5">
                {attempts.slice(1).map(a => <AttemptView key={a.id} attempt={a} blocks={blocks} />)}
              </div>
            </details>
          )}
        </div>
      )}

      <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))' }}>
        {group.current.map(item)}
      </div>

      {pending.length > 0 && !readOnly && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button onClick={() => onSetStatus(pending, 'approved')} disabled={busy}
            className="px-4 py-2 rounded-lg text-xs font-bold bg-green-500 a-text hover:bg-green-600 disabled:opacity-40">
            ✓ Approve all {pending.length}
          </button>
          <button onClick={() => onSetStatus(pending, 'rejected')} disabled={busy}
            className="px-4 py-2 rounded-lg text-xs font-bold bg-red-500/20 text-red-300 border border-red-500/30 hover:bg-red-500/30 disabled:opacity-40">
            ✗ Reject all {pending.length}
          </button>
          <span className="text-[11px] a-text-3">
            {completeIfApproved
              ? 'Approving these finishes the tile.'
              : missing.length > 0 ? `Tile still needs: ${missing.map(m => INPUT_LABELS[m.kind].label).join(', ')}.` : ''}
          </span>
        </div>
      )}

      {group.earlier.length > 0 && (
        <details className="mt-3">
          <summary className="text-[11px] font-bold a-text-3 cursor-pointer select-none">
            Earlier attempts ({group.earlier.length}), rejected and since replaced
          </summary>
          <div className="grid gap-3 mt-2" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))' }}>
            {group.earlier.map(item)}
          </div>
        </details>
      )}
    </div>
  )
}
