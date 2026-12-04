import { useState } from 'react'
import { newBlock, type AnswerBlock, type AnswerBlockKind } from '../lib/answerBlocks'
import { FLAGS, flagUrl } from '../lib/flags'

/**
 * Admin picker for a 'Pick flags' question. Tap a flag to cycle it:
 * off -> decoy (shown to the team, wrong) -> correct answer -> off.
 * "Add all flags" fills the pool with every country so the hidden ones can't
 * be guessed.
 */
function FlagPoolPicker({
  options, correct, onChange,
}: {
  options: string[]
  correct: string[]
  onChange: (options: string[], correct: string[]) => void
}) {
  const [filter, setFilter] = useState('')
  const q = filter.trim().toLowerCase()
  const shown = q ? FLAGS.filter(f => f.name.toLowerCase().includes(q)) : FLAGS

  const cycle = (code: string) => {
    if (!options.includes(code)) return onChange([...options, code], correct)
    if (!correct.includes(code)) return onChange(options, [...correct, code])
    onChange(options.filter(c => c !== code), correct.filter(c => c !== code))
  }

  return (
    <div>
      <p className="text-xs text-gray-500 mb-2">
        Tap a flag: once = shown to teams as a wrong choice, twice = a <b className="text-green-600">correct answer</b>, three times = remove.
        Teams must pick exactly the correct flags.
      </p>
      <div className="flex flex-wrap items-center gap-2 mb-2">
        <input
          type="search" value={filter} onChange={e => setFilter(e.target.value)} placeholder="Search a country"
          className="flex-1 min-w-[10rem] px-3 py-1.5 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-violet-500"
        />
        <button type="button" onClick={() => onChange(FLAGS.map(f => f.code), correct)}
          className="px-3 py-1.5 rounded-lg text-xs font-bold bg-violet-50 text-violet-700 hover:bg-violet-100">Add all flags</button>
        <button type="button" onClick={() => onChange([], [])}
          className="px-3 py-1.5 rounded-lg text-xs font-bold bg-gray-100 text-gray-600 hover:bg-gray-200">Clear</button>
      </div>
      <p className="text-xs font-bold mb-2 text-gray-600">
        {options.length} flags shown to teams · <span className={correct.length ? 'text-green-600' : 'text-red-500'}>{correct.length} correct</span>
        {options.length > 0 && options.length < 8 && <span className="text-amber-600"> · add more wrong choices so it can't be guessed</span>}
      </p>
      <div className="grid grid-cols-4 sm:grid-cols-6 gap-1.5 max-h-72 overflow-y-auto rounded-lg border border-gray-200 p-1.5 bg-gray-50">
        {shown.map(f => {
          const inPool = options.includes(f.code)
          const hidden = correct.includes(f.code)
          return (
            <button
              key={f.code} type="button" onClick={() => cycle(f.code)} title={f.name}
              className={`relative rounded-md overflow-hidden bg-white text-left border-2 ${
                hidden ? 'border-green-500' : inPool ? 'border-violet-400' : 'border-transparent opacity-50 hover:opacity-100'
              }`}
            >
              <img src={flagUrl(f.code)} alt="" loading="lazy" draggable={false} className="w-full aspect-[3/2] object-cover" />
              <span className="block px-1 py-0.5 text-[9px] leading-tight font-semibold text-gray-700 truncate">{f.name}</span>
              {hidden && <span className="absolute top-0.5 right-0.5 px-1 rounded bg-green-500 text-white text-[9px] font-black">CORRECT</span>}
            </button>
          )
        })}
      </div>
    </div>
  )
}

/**
 * Admin editor for a card's questions. Each block is a Question plus an exact
 * Answer, a Minimum number, or a flag picture-choice; "+ Add question" appends
 * another. The card passes when every block is answered correctly.
 */
export function AnswerBlocksEditor({
  blocks, onChange,
}: {
  blocks: AnswerBlock[]
  onChange: (next: AnswerBlock[]) => void
}) {
  const update = (id: string, patch: Partial<AnswerBlock>) =>
    onChange(blocks.map(b => (b.id === id ? { ...b, ...patch } : b)))
  const remove = (id: string) => onChange(blocks.filter(b => b.id !== id))
  const move = (i: number, d: -1 | 1) => {
    const j = i + d
    if (j < 0 || j >= blocks.length) return
    const next = [...blocks]
    ;[next[i], next[j]] = [next[j], next[i]]
    onChange(next)
  }

  const kinds: { value: AnswerBlockKind; label: string }[] = [
    { value: 'text', label: 'Text answer' },
    { value: 'number', label: 'Minimum number' },
    { value: 'choice', label: 'Pick flags' },
  ]
  const field = 'w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-violet-500'

  return (
    <div className="flex flex-col gap-3 mb-5">
      {blocks.length === 0 && (
        <p className="text-xs text-gray-500 rounded-lg bg-gray-50 border border-dashed border-gray-300 px-3 py-4 text-center">
          No questions yet. With none, the team writes free text that you approve like a photo.
        </p>
      )}

      {blocks.map((b, i) => (
        <div key={b.id} className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between gap-2 mb-3">
            <span className="text-xs font-black uppercase tracking-wider text-violet-600">Question {i + 1}</span>
            <div className="flex items-center gap-1">
              <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up"
                className="w-7 h-7 rounded text-gray-400 hover:bg-gray-100 disabled:opacity-30">↑</button>
              <button type="button" onClick={() => move(i, 1)} disabled={i === blocks.length - 1} aria-label="Move down"
                className="w-7 h-7 rounded text-gray-400 hover:bg-gray-100 disabled:opacity-30">↓</button>
              <button type="button" onClick={() => remove(b.id)} aria-label={`Remove question ${i + 1}`}
                className="w-7 h-7 rounded text-red-400 hover:bg-red-50 font-bold">✕</button>
            </div>
          </div>

          <label className="block text-xs font-semibold text-gray-600 mb-1">Question</label>
          <input
            type="text" value={b.question}
            onChange={e => update(b.id, { question: e.target.value })}
            placeholder="e.g. What are Grab's 4H values?"
            className={`${field} mb-3`}
          />

          <div className="inline-flex rounded-lg border border-gray-200 overflow-hidden mb-3" role="group" aria-label="Answer type">
            {kinds.map(k => (
              <button
                key={k.value} type="button"
                onClick={() => update(b.id, { kind: k.value })}
                className={`px-3 py-1.5 text-xs font-bold transition-colors ${
                  b.kind === k.value ? 'bg-violet-600 text-white' : 'bg-white text-gray-500 hover:bg-gray-50'
                }`}
              >
                {k.label}
              </button>
            ))}
          </div>

          {b.kind === 'text' ? (
            <>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Answer</label>
              <input
                type="text" value={b.answer}
                onChange={e => update(b.id, { answer: e.target.value })}
                placeholder="The exact answer (capitals, spaces and punctuation are ignored)"
                className={field}
              />
            </>
          ) : b.kind === 'choice' ? (
            <FlagPoolPicker
              options={b.options} correct={b.correct}
              onChange={(options, correct) => update(b.id, { options, correct })}
            />
          ) : (
            <>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Minimum number</label>
              <input
                type="number" min={0} value={b.min ?? ''}
                onChange={e => update(b.id, { min: e.target.value === '' ? null : Math.max(0, Math.round(Number(e.target.value))) })}
                placeholder="e.g. 18000 - passes when the team's number is at least this"
                className={field}
              />
            </>
          )}
        </div>
      ))}

      <button
        type="button" onClick={() => onChange([...blocks, newBlock()])}
        className="w-full py-2.5 rounded-xl border-2 border-dashed border-violet-300 text-violet-600 text-sm font-bold hover:bg-violet-50 transition-colors"
      >
        + Add question
      </button>
    </div>
  )
}
