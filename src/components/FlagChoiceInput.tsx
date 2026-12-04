import { useMemo, useState } from 'react'
import { flagByCode, flagUrl } from '../lib/flags'

/**
 * Picture multiple-choice for an answer block of kind 'choice': a scrollable
 * grid of flags the team taps to select. The value is the picked codes joined
 * by commas, which is what check_answer_blocks expects. `count` is how many
 * are right, shown as a hint ("Pick 3").
 */
export function FlagChoiceInput({
  options, count, value, onChange, accent, wrong,
}: {
  options: string[]
  count: number
  value: string
  onChange: (next: string) => void
  accent: string
  wrong?: boolean
}) {
  const [filter, setFilter] = useState('')
  const picked = useMemo(() => new Set(value.split(',').filter(Boolean)), [value])
  const flags = useMemo(
    () => options.map(c => flagByCode(c)).filter((f): f is NonNullable<typeof f> => !!f)
      .sort((a, b) => a.name.localeCompare(b.name)),
    [options],
  )
  const q = filter.trim().toLowerCase()
  const shown = q ? flags.filter(f => f.name.toLowerCase().includes(q)) : flags

  const toggle = (code: string) => {
    const next = new Set(picked)
    if (next.has(code)) next.delete(code); else next.add(code)
    onChange([...next].join(','))
  }

  return (
    <div>
      <div className="flex items-center gap-2 mb-2">
        <input
          type="search" value={filter} onChange={e => setFilter(e.target.value)}
          placeholder="Search a country" autoComplete="off"
          className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-white/10 border-2 border-white/25 text-white placeholder-white/30 text-sm font-bold focus:outline-none focus:border-white/50"
        />
        <span className="shrink-0 text-xs font-black uppercase tracking-wider text-white/70">
          {picked.size} / {count} picked
        </span>
      </div>
      <div
        className={`grid grid-cols-3 sm:grid-cols-4 gap-2 max-h-80 overflow-y-auto rounded-2xl p-2 bg-black/20 border-2 ${wrong ? 'border-red-400/70' : 'border-white/15'}`}
      >
        {shown.length === 0 && <p className="col-span-full text-center text-white/50 text-xs font-bold py-6">No flag matches.</p>}
        {shown.map(f => {
          const on = picked.has(f.code)
          return (
            <button
              key={f.code} type="button" onClick={() => toggle(f.code)} aria-pressed={on}
              className="relative rounded-xl overflow-hidden bg-white/10 text-left transition-transform active:scale-95"
              style={{ outline: on ? `3px solid ${accent}` : '1px solid rgba(255,255,255,0.15)', outlineOffset: on ? '-1px' : '-1px' }}
            >
              <img src={flagUrl(f.code)} alt="" loading="lazy" draggable={false}
                className="w-full aspect-[3/2] object-cover bg-white/5" />
              <span className="block px-1.5 py-1 text-[10px] leading-tight font-bold text-white/85 truncate">{f.name}</span>
              {on && (
                <span className="absolute top-1 right-1 w-5 h-5 rounded-full text-[11px] font-black flex items-center justify-center text-black"
                  style={{ backgroundColor: accent }}>✓</span>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}
