// Typed-answer questions on a card. Stored in bingo_tasks.answer_blocks and
// checked in Postgres by check_answer_blocks (supabase/core-tables/20261006_answer_blocks.sql
// and 20261207_answer_blocks_choice.sql).
// A card with no blocks keeps the older single question / answer / minimum.

import { flagByCode } from './flags'

export type AnswerBlockKind = 'text' | 'number' | 'choice'

export type AnswerBlock = {
  id: string
  question: string
  kind: AnswerBlockKind
  /** kind 'text': the exact answer (case, spaces and punctuation ignored). */
  answer: string
  /** kind 'number': the team's number must be at least this. */
  min: number | null
  /** kind 'choice': flag codes shown to the team (hidden ones plus decoys). */
  options: string[]
  /** kind 'choice': the flag codes that are right. The team must pick exactly these. */
  correct: string[]
}

export function newBlock(kind: AnswerBlockKind = 'text'): AnswerBlock {
  return { id: crypto.randomUUID(), question: '', kind, answer: '', min: null, options: [], correct: [] }
}

const codes = (raw: unknown): string[] =>
  Array.isArray(raw)
    ? [...new Set(raw.filter((c): c is string => typeof c === 'string').map(c => c.toLowerCase()))].filter(c => !!flagByCode(c))
    : []

/** Read the column defensively: anything malformed is dropped. */
export function parseAnswerBlocks(raw: unknown): AnswerBlock[] {
  if (!Array.isArray(raw)) return []
  const out: AnswerBlock[] = []
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue
    const o = r as Record<string, unknown>
    const kind: AnswerBlockKind = o.kind === 'number' ? 'number' : o.kind === 'choice' ? 'choice' : 'text'
    const min = typeof o.min === 'number' && Number.isFinite(o.min) ? o.min : null
    out.push({
      id: typeof o.id === 'string' && o.id ? o.id : crypto.randomUUID(),
      question: typeof o.question === 'string' ? o.question : '',
      kind,
      answer: typeof o.answer === 'string' ? o.answer : '',
      min,
      options: codes(o.options),
      correct: codes(o.correct),
    })
  }
  return out
}

/** A block the server can actually check. */
export function isBlockComplete(b: AnswerBlock): boolean {
  if (b.kind === 'number') return b.min != null
  if (b.kind === 'choice') return b.correct.length > 0 && b.options.length >= 2 && b.correct.every(c => b.options.includes(c))
  return b.answer.trim() !== ''
}

/** The demo checks a choice block locally; the real card asks the database. */
export function choiceMatches(b: AnswerBlock, value: string): boolean {
  const picked = new Set(value.split(',').map(s => s.trim().toLowerCase()).filter(Boolean))
  return picked.size === b.correct.length && b.correct.every(c => picked.has(c))
}

/**
 * What an old single-question card looks like as blocks, so the editor can
 * open it: a minimum number becomes one number block; answer lines become one
 * text block per line, the first carrying the question.
 */
export function blocksFromLegacy(
  question: string | null | undefined, text: string | null | undefined, min: number | null | undefined,
): AnswerBlock[] {
  const q = (question ?? '').trim()
  if (min != null) return [{ ...newBlock('number'), question: q, min }]
  const lines = (text ?? '').split('\n').map(l => l.trim()).filter(Boolean)
  return lines.map((answer, i) => ({ ...newBlock('text'), question: i === 0 ? q : '', answer }))
}
