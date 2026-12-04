import { HelpInfoEditor } from '../components/HelpInfoEditor'
import { hasHelp, normalizeHelp, type HelpInfo } from '../lib/helpInfo'
import { useEffect, useState, useCallback, useMemo, useRef } from 'react'
import { isComplete, effectiveInputs, usesInputs } from '../lib/completionInputs'
import { groupSubmissions } from '../lib/submissionGroups'
import { parseAnswerBlocks } from '../lib/answerBlocks'
import { useAnswerAttempts } from '../lib/answerAttempts'
import { SubmissionGroupCard } from '../components/SubmissionGroupCard'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { QRCodeSVG } from 'qrcode.react'
import JSZip from 'jszip'
import { supabase } from '../lib/supabase'
import { CategoryIcon } from '../components/BingoTileFace'
import { useBingoAuth } from '../hooks/useBingoAuth'
import { announceBoardReset } from '../hooks/useBoardReset'
import { SchedulePreview } from '../components/SchedulePreview'
import { timerPatchForGame } from '../lib/gameClock'
import type { BingoTask, BingoTeam, BingoScan, BingoSettings, BingoSection, BingoCategory, BingoChallengeSection, BingoMember, BingoPhotoSubmission, BingoBoardCard, BingoDuel, BonusItem, PauseSpan } from '../types/database'
import { buildBingoSlots, completedBingoLines, scoreWithBingoLines } from '../lib/bingoLines'
import { boxPoints, resolveBonusWindow, BONUS_PRESETS, DEFAULT_BONUS_FULL_MIN, DEFAULT_BONUS_TIMER_MIN } from '../lib/timeBonus'
import { TileFace } from '../components/BingoTileFace'
import { SCOREBOARD_THEMES, getScoreboardTheme } from '../lib/scoreboardThemes'
import { isGridSlot, nextPrizeSlot, canAddPrize } from '../lib/prizeCard/logic'
import { PLAYER_THEMES, normalizePlayerTheme } from '../lib/playerThemes'
import { TileIconPicker } from '../components/TileIconPicker'
import { BonusTimerPreview } from '../components/BonusTimerPreview'
import { ensureBoardCopy } from '../lib/boardCopy'
import { Menu, MenuItem, MenuDivider } from '../components/AdminHeader'
import { AdminSection } from '../components/AdminSection'
import { AdminSidebar, type AdminView } from '../components/AdminSidebar'
import { activeFaces, faceName, faceColor, slotFor, normaliseFaceCount, TILES_PER_FACE } from '../lib/cubeFaces'
import { CubeBoard } from '../components/CubeBoard'
import { logAdjustment } from '../lib/adjustments'
import { RunEventPanel, Step, LiveGamePanel } from '../components/RunEventPanel'
import { CONTEST_GAMES, getContestGame } from '../lib/contestGames'
import { SupportInbox } from '../components/SupportInbox'
import { aitbHeroUrlByName } from '../lib/aitbActivities'
import { LED_HEX, LED_KEYS } from '../lib/ledColors'
import { duelBonusByTeam } from '../hooks/useBingoDuels'

// Sanitize a string into a filesystem-safe filename component.
function sanitizeForFilename(s: string): string {
  return s
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 80) || 'unknown'
}

function extFromUrl(url: string): string {
  const match = url.split('?')[0].match(/\.([a-zA-Z0-9]{2,5})$/)
  return match ? match[1].toLowerCase() : 'jpg'
}

function SubmissionThumb({ url, fill = false, video = false, link = false, versus, text = false }: {
  url: string; fill?: boolean; video?: boolean; link?: boolean
  /** A battle claim: nothing to look at but who they fought and how it went. */
  versus?: { opponent: string; won: boolean | null }
  /** A free-text answer: url holds the text itself. */
  text?: boolean
}) {
  const [broken, setBroken] = useState(false)
  if (text) {
    return (
      <div className={`${fill ? 'w-full aspect-square' : 'w-28 h-28'} flex flex-col items-start justify-start gap-1 rounded-lg border a-border bg-white/5 p-3 text-left flex-shrink-0 overflow-y-auto`}>
        <span className="a-text-3 text-[9px] font-bold uppercase tracking-wider">✏️ typed answer</span>
        <span className="a-text text-[12px] font-bold leading-snug whitespace-pre-wrap break-words">{url}</span>
      </div>
    )
  }
  if (versus) {
    return (
      <div className={`${fill ? 'w-full aspect-square' : 'w-28 h-28'} flex flex-col items-center justify-center gap-1 rounded-lg border a-border bg-white/5 px-2 text-center flex-shrink-0`}>
        <span className="text-2xl">⚔️</span>
        <span className="a-text-3 text-[9px] font-bold uppercase tracking-wider">battled</span>
        <span className="a-text text-[12px] font-black leading-tight line-clamp-2">{versus.opponent}</span>
        <span className={`text-[11px] font-black ${versus.won ? 'text-green-500' : 'text-red-400'}`}>
          {versus.won == null ? 'result unknown' : versus.won ? '🏆 says they won' : '😅 says they lost'}
        </span>
      </div>
    )
  }
  if (link) {
    // Nothing to render but the address — show it, and let the reviewer open it.
    let host = url
    try { host = new URL(url).hostname.replace(/^www\./, '') } catch { /* keep the raw string */ }
    return (
      <a href={url} target="_blank" rel="noopener noreferrer"
        className={`${fill ? 'w-full aspect-square' : 'w-28 h-28'} flex flex-col items-center justify-center gap-1 rounded-lg border a-border bg-white/5 hover:bg-white/10 transition-colors px-2 text-center flex-shrink-0`}
        title={url}>
        <span className="text-2xl">🔗</span>
        <span className="a-text text-[11px] font-bold break-all leading-tight line-clamp-2">{host}</span>
        <span className="a-text-3 text-[9px] font-bold uppercase tracking-wider">Open link ↗</span>
      </a>
    )
  }
  if (video && !broken) {
    // Inline so a reviewer can watch without leaving the queue; the link still
    // opens the file full size.
    return (
      <video
        src={url}
        controls
        preload="metadata"
        onError={() => setBroken(true)}
        className={`${fill ? 'w-full aspect-square' : 'w-28 h-28 rounded-lg border a-border'} object-cover bg-black`}
      />
    )
  }
  if (broken) {
    return (
      <div
        className={`${fill ? "w-full aspect-square" : "w-28 h-28"} flex flex-col items-center justify-center rounded-lg border border-red-500/30 bg-red-500/10 text-red-300 text-[10px] font-bold flex-shrink-0 text-center px-2`}
        title="The file is missing from storage. The submission row can be deleted."
      >
        <span className="text-2xl mb-1">🚫</span>
        <span>File missing</span>
      </div>
    )
  }
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className={fill ? "block" : "flex-shrink-0"}>
      <img
        src={url}
        alt="submission"
        onError={() => setBroken(true)}
        className={`${fill ? "w-full aspect-square" : "w-28 h-28 rounded-lg border a-border"} object-cover hover:opacity-90 transition-opacity`}
      />
    </a>
  )
}

// Countdown display for the Run Event tab: seconds -> MM:SS.
function formatTime(seconds: number): string {
  const total = Math.max(0, Math.round(seconds))
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

// Sub-accounts can't `select *` across every board, so rows keyed to my
// boards/teams are fetched in `.in()` chunks small enough for the URL limit.
/**
 * Chunked `in` fetch for one slice of a table: a chosen column list plus an
 * optional equality filter. The library needs only a few narrow columns from
 * photos and pages, so this avoids dragging every column of every row back
 * just to read a URL and one line of text.
 */
async function fetchSliceInChunks<T>(
  table: string, column: string, ids: string[],
  select: string, eq?: { col: string; val: number | string },
): Promise<T[]> {
  if (ids.length === 0) return []
  const out: T[] = []
  for (let i = 0; i < ids.length; i += 150) {
    let q = supabase.from(table).select(select).in(column, ids.slice(i, i + 150))
    if (eq) q = q.eq(eq.col, eq.val)
    const { data } = await q
    if (data) out.push(...(data as T[]))
  }
  return out
}

async function fetchInChunks<T>(table: string, column: string, ids: string[]): Promise<T[]> {
  if (ids.length === 0) return []
  const out: T[] = []
  for (let i = 0; i < ids.length; i += 150) {
    const { data } = await supabase.from(table).select('*').in(column, ids.slice(i, i + 150))
    if (data) out.push(...(data as T[]))
  }
  return out
}

// ── Board tile (interactive editor with drag support) ──────────────────────────
function BoardTile({
  task,
  index,
  total,
  isDragOver,
  isBeingDragged,
  onMoveLeft,
  onMoveRight,
  onRemove,
  onEdit,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  onDragLeave,
  selected,
  onSelect,
}: {
  task: BingoTask
  index: number
  total: number
  isDragOver: boolean
  isBeingDragged: boolean
  onMoveLeft: () => void
  onMoveRight: () => void
  onRemove: () => void
  onEdit: () => void
  /** Phone: a tap picks this tile; the action bar above the grid then moves, edits or removes it. */
  selected?: boolean
  onSelect?: () => void
  onDragStart: (e: React.DragEvent) => void
  onDragOver: (e: React.DragEvent) => void
  onDrop: (e: React.DragEvent) => void
  onDragEnd: () => void
  onDragLeave: () => void
}) {
  // JS-driven hover state rather than Tailwind's group-hover: some Windows
  // setups (pen/touch digitizer drivers, even with no touchscreen) report
  // `hover: none` to the browser, which silently hides CSS-only group-hover
  // reveals. A real mouseenter/mouseleave pair always fires regardless.
  const [isHovered, setIsHovered] = useState(false)
  return (
    <div
      draggable
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDragLeave={onDragLeave}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onClick={onSelect}
      className={`relative aspect-square rounded-lg overflow-hidden cursor-grab active:cursor-grabbing select-none transition-all duration-150 ${
        isBeingDragged ? 'opacity-40 scale-95' : ''
      } ${isDragOver ? 'ring-2 ring-white scale-105' : ''} ${selected ? 'ring-4 ring-teal-400' : ''}`}
      style={{ backgroundColor: task.hex_code }}
    >
      {/* Drag-over highlight */}
      {isDragOver && (
        <div className="absolute inset-0 a-surface/30 z-30 rounded-lg pointer-events-none" />
      )}

      {task.is_board_copy && (
        <span className="absolute bottom-0.5 left-0.5 z-10 pointer-events-none text-[7px] bg-black/60 a-text rounded px-1 py-px leading-tight font-bold" title="This board has its own copy of this card">
          COPY
        </span>
      )}

      {/* Category badge */}
      {task.category && (
        <div className="absolute top-0.5 left-0.5 right-0.5 z-10 pointer-events-none">
          <span className="block text-[7px] bg-black/40 a-text rounded px-1 py-px truncate leading-tight font-bold">
            {task.category}
          </span>
        </div>
      )}

      {/* Title */}
      <div className="absolute inset-0 flex items-center justify-center p-1.5 pt-4">
        <p className="a-text font-black text-[9px] text-center leading-tight line-clamp-3 break-words">
          {task.title}
        </p>
      </div>

      {/* Hover controls */}
      <div className={`max-lg:hidden absolute inset-0 bg-black/65 transition-opacity duration-150 flex flex-col z-20 ${isHovered ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}>
        <div className="flex-1 flex items-center justify-center">
          <button
            onClick={e => { e.stopPropagation(); onEdit() }}
            className="text-base hover:scale-125 transition-transform"
            title="Edit tile"
          >
            ✏️
          </button>
        </div>
        <div className="flex items-center justify-between px-1.5 pb-1.5">
          <button
            onClick={e => { e.stopPropagation(); onMoveLeft() }}
            disabled={index === 0}
            className="a-text hover:a-text disabled:opacity-20 font-bold text-xs leading-none px-0.5"
            title="Move left"
          >
            ◀
          </button>
          <button
            onClick={e => { e.stopPropagation(); onRemove() }}
            className="text-red-300 hover:text-red-100 font-bold text-xs leading-none"
            title="Remove from grid"
          >
            ✕
          </button>
          <button
            onClick={e => { e.stopPropagation(); onMoveRight() }}
            disabled={index === total - 1}
            className="a-text hover:a-text disabled:opacity-20 font-bold text-xs leading-none px-0.5"
            title="Move right"
          >
            ▶
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Category group block (used in Board tab gallery) ──────────────────────────
/**
 * Bulk colour / points for one category, behind an explicit Apply.
 *
 * The controls this replaces wrote straight through on every `onChange` — so
 * dragging the colour picker rewrote every card in the group, repeatedly, with
 * no undo. They also seeded themselves from `group.tasks[0]`, presenting the
 * first card's value as if it were the whole group's.
 */
/** The bonus window to preview: what was typed, else what the cards share, else the default. */
function previewWindow(bFull: string, bTimer: string, uFull?: number | null, uTimer?: number | null) {
  const m = (v: string) => { const x = parseFloat(v); return Number.isFinite(x) ? Math.min(600, Math.max(1, x)) : undefined }
  const full = m(bFull) ?? uFull ?? DEFAULT_BONUS_FULL_MIN
  const timer = Math.max(full, m(bTimer) ?? uTimer ?? DEFAULT_BONUS_TIMER_MIN)
  return { full, timer }
}
/** What "Apply to all" can change on every card of a category. undefined = leave alone; a bonus of null = board default. */
type BulkPatch = { hex?: string; points?: number; bonusFull?: number | null; bonusTimer?: number | null; tileIcon?: string | null }
type BulkColumns = { hex_code?: string; hex_custom?: boolean; points?: number; bonus_full_minutes?: number | null; bonus_timer_minutes?: number | null; tile_icon?: string | null }

function BulkApplyPanel({ group, onApply, iconKey, onIcon, scope = 'library' }: {
  /** 'board': the cards listed are this board's own placements (each gets its own copy first). */
  scope?: 'library' | 'board'
  group: { label: string; key: string; tasks: BingoTask[] }
  onApply: (tasks: BingoTask[], patch: BulkPatch) => void | Promise<void>
  /** The category's fallback icon (null = chosen from the category name). */
  iconKey: string | null
  onIcon: (key: string | null) => void | Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const n = group.tasks.length

  // Uniform only when every card agrees; otherwise the field starts empty and
  // reads "Mixed", so nothing is applied by accident.
  const hexes = new Set(group.tasks.map(t => t.hex_code))
  const pointsSet = new Set(group.tasks.map(t => t.points ?? 0))
  const uniformHex = hexes.size === 1 ? [...hexes][0] : null
  const uniformPoints = pointsSet.size === 1 ? [...pointsSet][0] : null
  // Mixed colours: start the picker on the group's most common colour (the
  // one the category actually looks like), not an unrelated default.
  const counts = new Map<string, number>()
  for (const t of group.tasks) if (t.hex_code) counts.set(t.hex_code, (counts.get(t.hex_code) ?? 0) + 1)
  const startHex = uniformHex ?? [...counts].sort((x, y) => y[1] - x[1])[0]?.[0] ?? '#3B82F6'
  const fullSet = new Set(group.tasks.map(t => t.bonus_full_minutes ?? null))
  const timerSet = new Set(group.tasks.map(t => t.bonus_timer_minutes ?? null))
  const uniformFull = fullSet.size === 1 ? [...fullSet][0] : undefined
  const uniformTimer = timerSet.size === 1 ? [...timerSet][0] : undefined

  const [hex, setHex] = useState<string>(startHex)
  const [pts, setPts] = useState('')
  // Bonus timer: blank leaves each card as it is; "board default" clears them.
  const [bFull, setBFull] = useState('')
  const [bTimer, setBTimer] = useState('')
  const [bReset, setBReset] = useState(false)
  const [replay, setReplay] = useState(0)
  const [icon, setIcon] = useState<string | null>(iconKey)
  const [iconChanged, setIconChanged] = useState(false)
  const [showIcons, setShowIcons] = useState(false)
  const [busy, setBusy] = useState(false)

  const openDialog = () => {
    setHex(startHex)
    setPts(uniformPoints !== null ? String(uniformPoints) : '')
    setBFull(uniformFull != null ? String(uniformFull) : '')
    setBTimer(uniformTimer != null ? String(uniformTimer) : '')
    setBReset(false)
    setReplay(r => r + 1)
    setIcon(iconKey); setIconChanged(false); setShowIcons(false)
    setOpen(true)
  }
  const close = () => { if (!busy) setOpen(false) }

  const trigger = (
    <button
      onClick={openDialog}
      title={`Change colour, points, bonus timer or icon for all ${n} ${group.label} card${n === 1 ? '' : 's'} at once`}
      className="flex-shrink-0 px-2.5 py-1 rounded-lg border a-border a-surface-2 a-text-2 text-[11px] font-bold hover:a-surface transition-colors"
    >
      {scope === 'board' ? <>Apply to all {n} on this board</> : <>Apply to all {n}</>}
    </button>
  )
  if (!open) return trigger

  const ptsNum = pts.trim() === '' ? null : Math.max(0, parseFloat(pts) || 0)
  const mins = (v: string) => {
    const x = parseFloat(v)
    return Number.isFinite(x) ? Math.min(600, Math.max(1, x)) : undefined
  }
  const canIcon = group.key !== '__none__' && scope !== 'board'
  const input = 'px-2.5 py-1.5 text-sm border a-border a-surface a-text rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-500'

  const apply = async () => {
    setBusy(true)
    try {
      // A force apply: the colour shown always goes to every card, so the
      // group can be re-synced even when nothing was edited.
      const patch: BulkPatch = { hex }
      if (ptsNum !== null) patch.points = ptsNum
      if (bReset) { patch.bonusFull = null; patch.bonusTimer = null }
      else {
        const f = mins(bFull), t = mins(bTimer)
        if (f !== undefined) patch.bonusFull = f
        if (t !== undefined) patch.bonusTimer = t
      }
      if (scope === 'board' && iconChanged) patch.tileIcon = icon
      await onApply(group.tasks, patch)
      if (canIcon && iconChanged) await onIcon(icon)
      setOpen(false)
    } finally { setBusy(false) }
  }

  const row = (label: string, hint: string | null, body: React.ReactNode) => (
    <div className="flex items-start gap-4 py-3 border-t a-border first:border-t-0">
      <div className="w-28 flex-shrink-0 pt-1.5">
        <p className="text-sm font-bold a-text">{label}</p>
        {hint && <p className="text-[11px] a-text-3 leading-snug mt-0.5">{hint}</p>}
      </div>
      <div className="flex-1 min-w-0">{body}</div>
    </div>
  )

  return (
    <>
      {trigger}
      <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 px-4" onClick={close}>
        <div className="a-surface rounded-2xl shadow-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto animate-bounce-in"
          role="dialog" aria-label={`Apply to all ${group.label} cards`} onClick={e => e.stopPropagation()}
          onKeyDown={e => { if (e.key === 'Escape') close() }}>
          <div className="px-6 py-4 border-b a-border flex items-center justify-between">
            <div>
              <h3 className="text-lg font-bold a-text">{group.label}</h3>
              <p className="text-xs a-text-3 mt-0.5">
                {scope === 'board'
                  ? `Applies to the ${n} card${n === 1 ? '' : 's'} on this board only. The Card Library and other boards are not affected.`
                  : `Applies to all ${n} library card${n === 1 ? '' : 's'} in this category. Boards that already have their own copy keep their values.`}
              </p>
            </div>
            <button onClick={close} className="a-text-2 hover:a-text text-2xl font-light" aria-label="Close">&times;</button>
          </div>

          <div className="px-6 py-2">
            {row('Colour', null, (
              <div className="flex items-center gap-2">
                <input type="color" value={hex} onChange={e => setHex(e.target.value)}
                  className="w-10 h-9 rounded cursor-pointer border a-border" title="Colour to apply" />
                <input type="text" value={hex} onChange={e => setHex(e.target.value)}
                  placeholder={uniformHex ? undefined : 'Mixed'}
                  className={`${input} w-28 font-mono`} title="Exact hex code to apply" />
              </div>
            ))}

            {row('Points', 'Per card', (
              <input type="number" min={0} step="0.1" value={pts} onChange={e => setPts(e.target.value)}
                placeholder={uniformPoints !== null ? String(uniformPoints) : 'Mixed'}
                className={`${input} w-28 text-center font-bold`} />
            ))}

            {row('Bonus timer', 'Rewards teams that finish a card quickly', (
              <div>
                {/* One-click starting points, so nobody has to guess a sensible window. */}
                <div className={`flex flex-wrap gap-1.5 mb-3 ${bReset ? 'opacity-40 pointer-events-none' : ''}`}>
                  {BONUS_PRESETS.map(({ label, full: f, timer: t, hint }) => (
                    <button key={label} type="button" title={hint}
                      onClick={() => { setBFull(String(f)); setBTimer(String(t)); setBReset(false); setReplay(r => r + 1) }}
                      className={`px-2.5 py-1 rounded-full border text-[11px] font-bold transition-colors ${
                        Number(bFull) === f && Number(bTimer) === t
                          ? 'bg-teal-600 border-teal-600 text-white' : 'a-border a-surface-2 a-text-2 hover:border-teal-500'}`}>
                      {label} <span className="font-normal opacity-80">{f}→{t} min</span>
                    </button>
                  ))}
                </div>

                <div className={`flex items-end gap-2 flex-wrap ${bReset ? 'opacity-40' : ''}`}>
                  <label className="block">
                    <span className="block text-[10px] font-black uppercase tracking-wider a-text-3 mb-1">Full bonus until</span>
                    <input type="number" min={1} max={600} step={0.5} value={bFull} disabled={bReset}
                      onChange={e => setBFull(e.target.value)}
                      placeholder={uniformFull === undefined ? 'Mixed' : 'default'}
                      className={`${input} w-24 text-center font-bold`} />
                  </label>
                  <label className="block">
                    <span className="block text-[10px] font-black uppercase tracking-wider a-text-3 mb-1">Bonus ends at</span>
                    <input type="number" min={1} max={600} step={0.5} value={bTimer} disabled={bReset}
                      onChange={e => setBTimer(e.target.value)}
                      placeholder={uniformTimer === undefined ? 'Mixed' : 'default'}
                      className={`${input} w-24 text-center font-bold`} />
                  </label>
                  <span className="text-sm a-text-3 pb-2">min</span>
                </div>

                <label className="flex items-center gap-2 mt-2 text-xs a-text-2 cursor-pointer">
                  <input type="checkbox" checked={bReset} onChange={e => setBReset(e.target.checked)} />
                  Use the board default instead
                </label>

                {bReset ? (
                  <p className="text-xs a-text-3 mt-3">These cards will follow the timer set in Board settings.</p>
                ) : (() => {
                  const { full, timer } = previewWindow(bFull, bTimer, uniformFull, uniformTimer)
                  return (
                    <>
                      <BonusTimerPreview key={replay} full={full} timer={timer} base={ptsNum ?? uniformPoints ?? 100} />
                      {mins(bTimer) !== undefined && mins(bFull) !== undefined && mins(bTimer)! < mins(bFull)! && (
                        <p className="text-xs text-amber-600 font-bold mt-2">"Bonus ends at" must be later than "Full bonus until".</p>
                      )}
                    </>
                  )
                })()}
              </div>
            ))}

            {(canIcon || (scope === 'board' && group.key !== '__none__')) && row('Icon',
              scope === 'board' ? 'Set on every card' : 'Fallback for cards with no icon of their own', (
              <div>
                <button type="button" onClick={() => setShowIcons(v => !v)} aria-expanded={showIcons}
                  className="w-full flex items-center gap-3 px-3 py-2 rounded-lg border a-border hover:border-teal-500 transition-colors text-left">
                  <span className="w-9 h-9 rounded-lg flex items-center justify-center text-white flex-shrink-0" style={{ backgroundColor: hex }}>
                    <CategoryIcon category={group.label} iconKey={icon} className="w-5 h-5" />
                  </span>
                  <span className="flex-1 text-sm a-text-3">
                    {icon && (scope !== 'board' || iconChanged) ? 'Custom icon' : scope === 'board' ? 'Keep each card as it is' : 'Auto (from the category name)'}
                  </span>
                  <span className="text-xs font-bold text-teal-600">{showIcons ? 'Hide' : 'Change'}</span>
                </button>
                {showIcons && (
                  <div className="mt-3">
                    <TileIconPicker compact value={icon} category={group.label} color={hex}
                      onChange={key => { setIcon(key); setIconChanged(true); setShowIcons(false) }} />
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className="px-6 py-4 border-t a-border flex gap-3">
            <button onClick={() => void apply()} disabled={busy || !/^#[0-9a-fA-F]{6}$/.test(hex)}
              className="flex-1 py-2.5 bg-teal-600 text-white rounded-xl font-bold hover:bg-teal-700 disabled:opacity-50 transition-colors">
              {busy ? 'Applying…' : `Apply to ${n} card${n === 1 ? '' : 's'}`}
            </button>
            <button onClick={close} disabled={busy}
              className="px-5 py-2.5 a-surface-2 a-text-3 rounded-xl font-bold hover:a-surface transition-colors">
              Cancel
            </button>
          </div>
        </div>
      </div>
    </>
  )
}

function CategoryGroupBlock({
  group,
  editingCategoryId, setEditingCategoryId,
  categoryNamesFor, scanStatsByTask, copiedId,
  boardCountByTask,
  navigate,
  saveCategoryInline, applyBulkToCategory, setTaskPoints,
  categoryIconFor, onCategoryIcon, boardBulk, canEditLibrary, canEditTask,
  renameCategoryByLabel,
  setQrTask, copyLink, duplicateTask, openTileEdit, deleteTask,
}: {
  group: { label: string; key: string; tasks: BingoTask[] }
  editingCategoryId: string | null
  setEditingCategoryId: (id: string | null) => void
  categoryNamesFor: (sectionId: string | null | undefined) => string[]
  /** Precomputed per-card counts. Filtering `scans` per card inside the render
   *  loop was O(cards x scans) and ran twice for every card, on every render. */
  scanStatsByTask: Map<string, { scanned: number; completed: number }>
  copiedId: string | null
  boardCountByTask: Map<string, number>
  navigate: (path: string) => void
  saveCategoryInline: (taskId: string, cat: string) => void
  applyBulkToCategory: (tasks: BingoTask[], patch: BulkPatch) => void | Promise<void>
  categoryIconFor: (tasks: BingoTask[]) => string | null
  onCategoryIcon: (tasks: BingoTask[], label: string, key: string | null) => void
  /** Board tab: Apply to all acts on the cards placed on this board (each gets its own copy). */
  boardBulk?: { tasks: BingoTask[]; apply: (tasks: BingoTask[], patch: BulkPatch) => void | Promise<void> }
  /** Only the platform owner changes shared library cards. */
  canEditLibrary: boolean
  canEditTask: (t: BingoTask) => boolean
  setTaskPoints: (id: string, pts: number) => void
  renameCategoryByLabel: (label: string, newName: string) => void
  setQrTask: (t: BingoTask) => void
  copyLink: (id: string) => void
  duplicateTask: (t: BingoTask) => void
  openTileEdit: (t: BingoTask) => void
  deleteTask: (id: string, title: string) => void
}) {
  const [renaming, setRenaming] = useState(false)
  return (
    <div>
      {/* Category header */}
      <div className="flex items-center gap-3 mb-3 flex-wrap">
        {renaming ? (
          <input
            type="text"
            autoFocus
            defaultValue={group.label}
            onBlur={e => { renameCategoryByLabel(group.label, e.target.value); setRenaming(false) }}
            onKeyDown={e => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
              if (e.key === 'Escape') { (e.target as HTMLInputElement).value = group.label; (e.target as HTMLInputElement).blur() }
            }}
            className="text-xs font-black uppercase tracking-widest a-surface-2 a-text border border-teal-500 rounded px-2 py-1 focus:outline-none focus:ring-1 focus:ring-teal-500"
          />
        ) : (
          <h3 className="text-xs font-black a-text-2 uppercase tracking-widest">{group.label}</h3>
        )}
        {group.key !== '__none__' && !renaming && (
          <button
            onClick={() => setRenaming(true)}
            className="text-xs a-text-3 hover:text-teal-500 transition-colors flex-shrink-0"
            title={`Rename "${group.label}"`}
          >
            ✏️
          </button>
        )}
        <span className="text-xs a-text-3 font-medium">{group.tasks.length}</span>
        <div className="flex-1 h-px a-surface/10" />
        {boardBulk
          ? (boardBulk.tasks.length > 0 && (
              <BulkApplyPanel scope="board" group={{ ...group, tasks: boardBulk.tasks }} onApply={boardBulk.apply}
                iconKey={null} onIcon={() => undefined} />
            ))
          : (canEditLibrary && (
              <BulkApplyPanel group={group} onApply={applyBulkToCategory}
                iconKey={categoryIconFor(group.tasks)} onIcon={k => onCategoryIcon(group.tasks, group.label, k)} />
            ))}
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
        {group.tasks.map(task => (
          <div key={task.id} className="rounded-2xl overflow-hidden flex flex-col"
            // Neutral card, colour as an accent (same as the library view) —
            // dark text on a solid hex block was hard to read.
            style={{
              background: 'var(--a-surface)',
              border: '1px solid var(--a-border)',
              borderTop: `6px solid ${task.hex_code}`,
              boxShadow: 'var(--a-shadow-1)',
            }}>
            <div className="px-4 pt-4 pb-3 flex-1">
              <h3 className="a-text font-black text-lg leading-tight">{task.title}</h3>
              {editingCategoryId === task.id ? (
                <select
                  autoFocus
                  defaultValue={task.category || ''}
                  disabled={!canEditTask(task)}
                  onChange={e => saveCategoryInline(task.id, e.target.value)}
                  onBlur={() => setEditingCategoryId(null)}
                  className="w-full a-surface-2 a-text text-xs px-2 py-1 rounded border a-border focus:outline-none mt-2"
                >
                  <option value="">— Uncategorized —</option>
                  {categoryNamesFor(task.section_id).map(name => (
                    <option key={name} value={name}>{name}</option>
                  ))}
                  <option value="__new__">+ New category…</option>
                </select>
              ) : (
                <button
                  onClick={() => setEditingCategoryId(task.id)}
                  className="mt-1.5 a-text-3 text-xs hover:a-text transition-colors text-left block"
                >
                  {task.category ? `📂 ${task.category}` : '+ category'}
                </button>
              )}
              <div className="flex items-center gap-2 mt-2 flex-wrap">
                <p className="a-text-3 text-xs">
                  {scanStatsByTask.get(task.id)?.completed ?? 0} completed ·{' '}
                  {scanStatsByTask.get(task.id)?.scanned ?? 0} scanned
                </p>
                <div className="flex items-center gap-1 bg-black/50 rounded px-1.5 py-0.5 shadow shadow-black/30 ring-1 ring-white/20">
                  <input
                    type="number" min={0}
                    defaultValue={task.points ?? 0}
                    key={task.id + '-pts-' + (task.points ?? 0)}
                    className="w-10 bg-transparent text-white text-[10px] font-black text-center focus:outline-none"
                    disabled={!canEditTask(task)}
                    onBlur={e => setTaskPoints(task.id, Math.max(0, parseFloat(e.target.value) || 0))}
                    onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
                    title="Edit points for this card"
                  />
                  <span className="text-white/70 text-[10px] font-black">pts</span>
                </div>
              </div>
              <p className="a-text-3 text-xs mt-0.5">
                {(() => {
                  const n = boardCountByTask.get(task.id) ?? 0
                  return n > 0 ? `✓ On ${n} board${n > 1 ? 's' : ''}` : 'Not on any board'
                })()}
              </p>
            </div>
            <div className="px-3 pb-3 flex flex-wrap gap-1.5">
              <button onClick={() => navigate(`/bingo-dash/admin/task/${task.id}?from=board`)}
                className="px-3 py-1.5 a-surface-2 border a-border rounded-lg a-text text-xs font-bold hover:a-surface transition-colors">
                Edit
              </button>
              <button onClick={() => setQrTask(task)}
                className="px-3 py-1.5 a-surface-2 border a-border rounded-lg a-text text-xs font-bold hover:a-surface transition-colors">
                QR
              </button>
              <button onClick={() => copyLink(task.id)}
                className="px-3 py-1.5 a-surface-2 border a-border rounded-lg a-text text-xs font-bold hover:a-surface transition-colors">
                {copiedId === task.id ? '✓' : '🔗'}
              </button>
              <button onClick={() => duplicateTask(task)}
                className="px-3 py-1.5 a-surface-2 border a-border rounded-lg a-text text-xs font-bold hover:a-surface transition-colors"
                title="Duplicate this card in this section">
                ⎘ Copy
              </button>
              <button hidden={!canEditTask(task)} onClick={() => openTileEdit(task)}
                className="px-3 py-1.5 a-surface-2 border a-border rounded-lg a-text text-xs font-bold hover:a-surface transition-colors"
                title="Quick edit — title, category and points">
                Quick edit
              </button>
              <button hidden={!canEditTask(task)} onClick={() => deleteTask(task.id, task.title)}
                className="px-3 py-1.5 bg-red-500/10 border border-red-500/30 rounded-lg text-red-600 text-xs font-bold hover:bg-red-500/20 transition-colors">
                Delete
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

// Remember which board the admin was editing across navigations (e.g. Preview → back)
const ADMIN_SECTION_KEY = 'bingo-dash-admin-section-id'

/**
 * Explain a board write that didn't stick.
 *
 * The "tenant update" policy on bingo_sections requires BOTH
 * can_use_game('bingo') AND bingo_can_write(owner_id). When either fails the
 * UPDATE matches zero rows rather than raising, so Start game / Set live /
 * timer changes used to fail completely silently and read as a dead button.
 */
function boardWriteFailureMessage(dbMessage?: string): string {
  return [
    "Couldn't save that change to the board.",
    '',
    'This usually means the account is not enabled for Bingo Dash — ask the',
    'main account holder to open Accounts and check that it is Approved, that',
    'the "Bingo Dash" toggle is ON, and that any temporary access has not expired.',
    dbMessage ? `\nDatabase said: ${dbMessage}` : '',
  ].join('\n')
}

// ── Main component ─────────────────────────────────────────────────────────────

/** Readable ink for a given card colour. A challenge can be any hex the
 *  trainer picked, so neither theme token works — dark cards need light text
 *  and pale cards need dark text, in either theme. */
// Card lights. Fixed palette so the value is safe to store and render
// identically on the phone and the projector.


// Cards are neutral now, so text follows the theme rather than the swatch.
// Stroke icons for the Teams tab buttons (16×16 grid, currentColor).
const ICONS = {
  plus: 'M8 3v10M3 8h10',
  minus: 'M3 8h10',
  stack: 'M2.5 5.5 8 3l5.5 2.5L8 8zM2.5 8.5 8 11l5.5-2.5M2.5 11 8 13.5l5.5-2.5',
  star: 'm8 2 1.8 3.8 4.2.5-3.1 2.9.8 4.1L8 11.3 4.3 13.3l.8-4.1L2 6.3l4.2-.5z',
  link: 'M6.5 9.5 9.5 6.5M7 4.5 8.3 3.2a2.5 2.5 0 0 1 3.5 3.5L10.5 8M9 11.5l-1.3 1.3a2.5 2.5 0 0 1-3.5-3.5L5.5 8',
  reset: 'M3 8a5 5 0 1 0 1.5-3.6M3 3v3h3',
  grid: 'M3 3h4v4H3zM9 3h4v4H9zM3 9h4v4H3zM9 9h4v4H9z',
  qr: 'M2.5 2.5h4v4h-4zM9.5 2.5h4v4h-4zM2.5 9.5h4v4h-4zM9.5 9.5h1.5v1.5M13.5 9.5v4h-4',
  dots: 'M8 3.5v.01M8 8v.01M8 12.5v.01',
  move: 'M3 8h10M10 5l3 3-3 3',
  board: 'M2.5 3h11v10h-11zM2.5 6.5h11',
  trash: 'M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5',
  chev: 'M6 3.5 10.5 8 6 12.5',
}
const closeMenu = (e: { currentTarget: Element }) => e.currentTarget.closest('details')?.removeAttribute('open')
function Ico({ d, className }: { d: keyof typeof ICONS; className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={d === 'dots' ? 2.4 : 1.6} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d={ICONS[d]} />
    </svg>
  )
}

const CARD_INK = { strong: 'var(--a-text)', mid: 'var(--a-text-2)', faint: 'var(--a-text-3)' }

// A card as it sits on a board. placementId identifies the bingo_board_cards
// row, which is the only stable identity here: the same task can hold several
// slots, and two rows can even share a slot number, so neither task id nor slot
// index can address one tile on its own.
type PlacedCard = BingoTask & { placementId: string }

// Synthetic compartment id for the flat Complete Library group.
const LIBRARY_ALL_ID = '__all__'
// Cards this account created, split out of the flat Complete Library and shown
// first. A sub-account's own cards were otherwise scattered through a catalogue
// dominated by the main account's, with nothing to tell them apart — and theirs
// are the only ones they can edit.
const LIBRARY_OWN_ID = '__own__'
// This account's cards whose board was deleted. The live database does not
// always cascade a board delete to its cards, and every other group is built
// from a board that exists, so these used to drop out of the library entirely.
const LIBRARY_ORPHAN_ID = '__orphan__'

const emptySlots = new Set<number>()

export function BingoDashAdmin() {
  const navigate = useNavigate()
  const { account, isOwner, workingOwnerValue, supportFor, signOut } = useBingoAuth()
  const uid = account?.id ?? null
  // Tenancy convention: owner_id NULL = main-account (house) data. The hook
  // resolves the working tenant: owner -> null, facilitator -> host tenant,
  // sub -> own uid.
  const myOwnerValue = workingOwnerValue
  // Stable identity: this is a dependency of the library memos below, and a
  // fresh function each render would invalidate all of them.
  const isMineRow = useCallback(
    (ownerId: string | null | undefined) => (ownerId ?? null) === myOwnerValue,
    [myOwnerValue],
  )
  const [tasks, setTasks] = useState<BingoTask[]>([])
  const [boardCards, setBoardCards] = useState<BingoBoardCard[]>([])
  const [teams, setTeams] = useState<BingoTeam[]>([])
  const [scans, setScans] = useState<BingoScan[]>([])
  const [sections, setSections] = useState<BingoSection[]>([])
  const [categories, setCategories] = useState<BingoCategory[]>([])
  // Every category name a board actually uses: its bingo_categories rows plus
  // whatever text its cards carry. A card copied from another board arrives
  // with a category that has no row here, and it still has to be pickable.
  const categoryNamesFor = (sectionId: string | null | undefined): string[] => {
    const names = new Set<string>()
    categories.filter(c => c.section_id === sectionId).forEach(c => names.add(c.name))
    tasks.filter(t => t.section_id === sectionId && t.category?.trim()).forEach(t => names.add(t.category.trim()))
    return [...names].sort((a, b) => a.localeCompare(b))
  }
  // Every category name across all boards: the Move modal and card editor
  // offer the full list regardless of which board is currently selected.
  const allCategoryNames = (): string[] => {
    const names = new Set<string>()
    categories.forEach(c => names.add(c.name))
    tasks.forEach(t => { if (t.category?.trim()) names.add(t.category.trim()) })
    return [...names].sort((a, b) => a.localeCompare(b))
  }
  const [challengeSections, setChallengeSections] = useState<BingoChallengeSection[]>([])
  const [duels, setDuels] = useState<BingoDuel[]>([])
  
  // Remembered board is namespaced per signed-in account so switching accounts
  // on the same browser never inherits someone else's stale board id.
  const sectionStorageKey = `${ADMIN_SECTION_KEY}:${uid ?? 'anon'}`
  const [currentSectionId, setCurrentSectionId] = useState<string | null>(() => localStorage.getItem(sectionStorageKey))
  // Per-account "live board" pointer (subs); the owner's pointer stays in the
  // global bingo_settings row so the anonymous front-door pages keep working.
  const [myActiveBoard, setMyActiveBoard] = useState<string | null>(account?.active_section_id ?? null)
  // Owner-only: sub-account emails for the "Sub-account cards" library group.
  const [accountEmails, setAccountEmails] = useState<Map<string, string>>(new Map())
  // A title alone does not tell another admin what the game actually IS, so
  // each library card carries its hero photo and the first line of its
  // instructions. Both are one query for the whole library, keyed by task id.
  const [heroByTask, setHeroByTask] = useState<Map<string, { url: string; x: number | null; y: number | null; order: number }>>(new Map())
  const [blurbByTask, setBlurbByTask] = useState<Map<string, string>>(new Map())
  const [showSectionManager, setShowSectionManager] = useState(false)
  const [newSectionName, setNewSectionName] = useState('')
  const [showInlineBoardCreate, setShowInlineBoardCreate] = useState(false)
  const [inlineBoardName, setInlineBoardName] = useState('')
  // Category management
  const [showCategoryManager, setShowCategoryManager] = useState<string | null>(null) // section id or null
  const [newCategoryName, setNewCategoryName] = useState('')
  // Card Library header: inline "+ New Category" creator for the current compartment
  const [showLibNewCategory, setShowLibNewCategory] = useState(false)
  const [libNewCategoryName, setLibNewCategoryName] = useState('')
  // Challenge section management (grouping above categories in the Board tab)
  const [showChallengeSectionManager, setShowChallengeSectionManager] = useState(false)
  const [newChallengeSectionName, setNewChallengeSectionName] = useState('')
  const [renamingCSId, setRenamingCSId] = useState<string | null>(null)
  const [renamingCSName, setRenamingCSName] = useState('')
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [qrTask, setQrTask] = useState<BingoTask | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  // One transient message for outcomes the user would otherwise have to infer.
  // Several actions here used to fail by doing nothing at all — adding a card
  // to a full board being the worst, since the click looked accepted.
  const [toast, setToast] = useState<
    { msg: string; tone: 'ok' | 'warn' | 'error'; action?: { label: string; run: () => void | Promise<void> } } | null
  >(null)
  // How many same-title cards Complete Library's dedupe suppressed, keyed by
  // the card shown in their place. Held in a ref because it is a by-product of
  // the grouping memo — setting state from inside that memo would loop.
  const dupeHiddenRef = useRef<Map<string, number>>(new Map())
  // Editing a card is a full route change, so coming back re-rendered the list
  // scrolled to the top — in a few hundred cards, a real hunt to find your
  // place again. Remember which card we left for and return to it.
  const openCardForEdit = useCallback((taskId: string, from: string) => {
    try { sessionStorage.setItem('bingo-admin-lib-return', taskId) } catch { /* private mode */ }
    navigate(`/bingo-dash/admin/task/${taskId}?from=${from}`)
  }, [navigate])
  const returnScrollDone = useRef(false)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const notify = useCallback((
    msg: string,
    tone: 'ok' | 'warn' | 'error' = 'ok',
    action?: { label: string; run: () => void | Promise<void> },
  ) => {
    if (toastTimer.current) clearTimeout(toastTimer.current)
    setToast({ msg, tone, action })
    // An offer to undo needs long enough to read the message and reach for it.
    toastTimer.current = setTimeout(() => setToast(null), action ? 8000 : 4000)
  }, [])
  const [showJoinLink, setShowJoinLink] = useState(false)
  const [joinLinkCopied, setJoinLinkCopied] = useState(false)
  const [joinLinkTab, setJoinLinkTab] = useState<'player' | 'observer'>('player')

  // Add challenge form
  const [formTitle, setFormTitle] = useState('')
  const [formCategory, setFormCategory] = useState('')
  const [formPoints, setFormPoints] = useState(0)
  // Submission inputs (photo, text, marshal password, ...) are set in the
  // card editor after creation; the form only picks the mechanism.
  const [formTaskType, setFormTaskType] = useState<'standard' | 'sign_splice' | 'breakout_hunt'>('standard')
  const [formSaving, setFormSaving] = useState(false)

  // Timer
  const [settings, setSettings] = useState<BingoSettings | null>(null)
  const [timerDisplay, setTimerDisplay] = useState('00:00')
  const [timerMinutesInput, setTimerMinutesInput] = useState('')
  const [timerSaving, setTimerSaving] = useState(false)

  // Tile editor modal
  const [editingTile, setEditingTile] = useState<BingoTask | null>(null)
  // Quick-edit icon: the card's own board icon (null = follow the category), picker hidden until asked for.
  const [tileIcon, setTileIcon] = useState<string | null>(null)
  const [showIconPicker, setShowIconPicker] = useState(false)
  const [tileTitle, setTileTitle] = useState('')
  const [tileHex, setTileHex] = useState('#3B82F6')
  const [tileCategory, setTileCategory] = useState('')
  const [tilePoints, setTilePoints] = useState('0')
  const [tileSaving, setTileSaving] = useState(false)

  // Inline category picker on gallery cards (shows a <select> dropdown)
  // Collapsed card grids, keyed section+group.
  //
  // This is a live-event control, not a preference: with the grid open a
  // facilitator briefing a room is also showing them every card they are
  // about to hunt for. Collapse it, talk, reveal on cue.
  //
  // Persisted because a mid-event refresh should not silently reveal a board
  // that was deliberately hidden.
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => {
    try {
      const raw = localStorage.getItem('bingo-admin-collapsed')
      return new Set<string>(raw ? JSON.parse(raw) : [])
    } catch { return new Set<string>() }
  })

  const [ledMenuId, setLedMenuId] = useState<string | null>(null)

  // Breakout cards show a one-line puzzle summary on their library tile; the
  // editor itself lives on the card's edit page.
  const [breakoutCounts, setBreakoutCounts] = useState<Record<string, { total: number; withImage: number }>>({})
  const breakoutTaskIds = tasks.filter(t => t.task_type === 'breakout_hunt').map(t => t.id).sort().join(',')
  useEffect(() => {
    const ids = breakoutTaskIds ? breakoutTaskIds.split(',') : []
    if (ids.length === 0) { setBreakoutCounts({}); return }
    let cancelled = false
    void supabase.from('bingo_breakout_puzzles').select('task_id, image_url').in('task_id', ids)
      .then(({ data }) => {
        if (cancelled) return
        const map: Record<string, { total: number; withImage: number }> = {}
        for (const id of ids) map[id] = { total: 0, withImage: 0 }
        for (const row of data ?? []) {
          const m = map[row.task_id as string]
          if (!m) continue
          m.total++
          if (row.image_url) m.withImage++
        }
        setBreakoutCounts(map)
      })
    return () => { cancelled = true }
  }, [breakoutTaskIds])

  const setLed = async (taskId: string, led: string | null) => {
    setTasks(prev => prev.map(t => t.id === taskId ? { ...t, led } : t))
    setLedMenuId(null)
    await supabase.from('bingo_tasks').update({ led }).eq('id', taskId)
  }

  const toggleGroup = (key: string) => {
    setCollapsedGroups(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key); else next.add(key)
      try { localStorage.setItem('bingo-admin-collapsed', JSON.stringify([...next])) } catch { /* private mode */ }
      return next
    })
  }

  const [editingCategoryId, setEditingCategoryId] = useState<string | null>(null)

  // Category filter for challenges gallery
  const [categoryFilter, setCategoryFilter] = useState('all')

  // Category filter for off-grid list
  const [offGridCategoryFilter, setOffGridCategoryFilter] = useState('all')

  // Cross-section card library filters (Add to Grid panel)
  // 'current' = only this section's off-grid cards; 'all' = every section.
  const [addListSectionFilter, setAddListSectionFilter] = useState<'current' | 'all' | string>('current')
  const [addListSearch, setAddListSearch] = useState('')

  // Drag state
  // A grid drag identifies a SLOT (a card may sit in several), a list drag a task.
  const [dragState, setDragState] = useState<
    { type: 'grid'; slot: number } | { type: 'list'; id: string } | null>(null)
  const [dragOverSlot, setDragOverSlot] = useState<number | null>(null)

  // Slot picker: which empty grid slot is being filled via click
  const [slotPickerIndex, setSlotPickerIndex] = useState<number | null>(null)
  const [slotPickerFilter, setSlotPickerFilter] = useState('all')

  // Tab navigation
  // Sidebar views. 'run' is the guided landing screen; 'settings' collects the
  // board options that used to sit stacked under the board editor.
  // The open tab lives in the URL (?tab=…) so returning here from a card's
  // edit page lands back on the tab you left, instead of always on Run Event.
  const [searchParams, setSearchParams] = useSearchParams()
  const ADMIN_VIEWS: AdminView[] = ['run', 'board', 'library', 'teams', 'submissions', 'settings']
  const tabParam = searchParams.get('tab') as AdminView | null
  // Phone only: whether the navigation drawer is open.
  const [navOpen, setNavOpen] = useState(false)
  // Phone: the board tile picked for moving, editing or removing.
  const [pickedSlot, setPickedSlot] = useState<number | null>(null)
  // Which boards the trainer has opened the card walkthrough for (step 4 turns green). Per browser.
  const [checkedBoards, setCheckedBoards] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem('bingo-cards-checked') ?? '[]') } catch { return [] }
  })
  const markChecked = (id: string) => setCheckedBoards(prev => {
    if (prev.includes(id)) return prev
    const next = [...prev, id]
    try { localStorage.setItem('bingo-cards-checked', JSON.stringify(next)) } catch { /* private mode */ }
    return next
  })
  const [activeTab, setActiveTabState] = useState<AdminView>(
    // account is not loaded yet on first render, so the pin in setActiveTab
    // cannot help here — an editor landing on ?tab=board would see it flash.
    account?.download_only ? 'submissions'
      : tabParam && ADMIN_VIEWS.includes(tabParam) ? tabParam : 'run'
  )
  // An editor has one tab. Pinning it here rather than only hiding the nav
  // means a bookmarked ?tab=board cannot get them anywhere else.
  const downloadOnly = !!account?.download_only

  const setActiveTab = (v: AdminView) => {
    if (downloadOnly) v = 'submissions'
    setActiveTabState(v)
    setSearchParams(prev => {
      const next = new URLSearchParams(prev)
      if (v === 'run') next.delete('tab'); else next.set('tab', v)
      return next
    }, { replace: true })
  }
  // Which cube face the grid editor is showing. Faces beyond the board's
  // face_count are not offered, so a 1-face board behaves exactly as before.
  const [editFace, setEditFace] = useState(0)
  // Flat stays the default: dropping a card onto a rotating face is harder
  // than dropping it on a grid. Cube view is for reading the shape of a
  // multi-face board, not for building it.
  const [editView, setEditView] = useState<'flat' | 'cube'>('flat')
  const [submissionStatusFilter, setSubmissionStatusFilter] = useState<'pending' | 'approved' | 'rejected' | 'all'>('pending')
  const [submissionBoardFilter, setSubmissionBoardFilter] = useState<'current' | 'all'>('all')
  // Approvals: narrow to one group (team) and/or one card. '' = everyone / every card.
  const [submissionTeamFilter, setSubmissionTeamFilter] = useState('')
  const [submissionTaskFilter, setSubmissionTaskFilter] = useState('')

  // Team grid viewer modal
  // Per-team "live members link" share modal
  const [membersLinkTeam, setMembersLinkTeam] = useState<BingoTeam | null>(null)
  const [membersLinkCopied, setMembersLinkCopied] = useState(false)
  // Per-team bonus-points breakdown popup: which team is open + its editable draft
  const [bonusTeam, setBonusTeam] = useState<BingoTeam | null>(null)
  // Draft rows carry a sign: a deduction is typed as a positive number and
  // stored negative, so the marshal never has to think about minus signs.
  type BonusDraftRow = BonusItem & { deduct?: boolean }
  const [bonusDraft, setBonusDraft] = useState<BonusDraftRow[]>([])
  const [bonusSaving, setBonusSaving] = useState(false)
  // Bulk bonus popup: one activity title for every group, each group's own
  // amount. Amounts are typed unsigned; `deduct` flips a group's to minus.
  const [bulkBonusOpen, setBulkBonusOpen] = useState(false)
  const [bulkBonusTitle, setBulkBonusTitle] = useState('')
  const [bulkBonusDraft, setBulkBonusDraft] = useState<Record<string, { points: number; deduct: boolean }>>({})
  const [bulkBonusSaving, setBulkBonusSaving] = useState(false)
  // Section-wide "live teams link" share modal
  const [showAllTeamsLink, setShowAllTeamsLink] = useState(false)
  const [showPasswords, setShowPasswords] = useState(false)
  const [passwordsCopied, setPasswordsCopied] = useState(false)
  const [teamSizeSaved, setTeamSizeSaved] = useState(false)
  const [allTeamsLinkCopied, setAllTeamsLinkCopied] = useState(false)
  const [members, setMembers] = useState<BingoMember[]>([])
  const [photoSubmissions, setPhotoSubmissions] = useState<BingoPhotoSubmission[]>([])
  // What teams entered on system-checked answers, shown beside their photos on Approvals.
  const attemptScanIds = useMemo(() => {
    const checked = new Set(tasks.filter(t => t.answer_min != null || parseAnswerBlocks(t.answer_blocks).length > 0).map(t => t.id))
    return photoSubmissions.filter(x => x.scan_id && checked.has(x.task_id)).map(x => x.scan_id as string)
  }, [photoSubmissions, tasks])
  const attemptsByScan = useAnswerAttempts(attemptScanIds)
  const [selectedSubmissionIds, setSelectedSubmissionIds] = useState<Set<string>>(new Set())
  const [bulkActioning, setBulkActioning] = useState(false)
  const [newGroupName, setNewGroupName] = useState('')
  const [newGroupPassword, setNewGroupPassword] = useState('')
  const [uploadingTeamPhoto, setUploadingTeamPhoto] = useState<string | null>(null)
  const [resettingGame, setResettingGame] = useState(false)
  const [resettingTeams, setResettingTeams] = useState(false)

  // Library: compartment filter
  // Persisted, same pattern as collapsedGroups above: editing a card is a full
  // route change, so both filters were lost every time you opened one and came
  // back — the single most repeated annoyance in this tab.
  const [libraryCompartmentFilter, setLibraryCompartmentFilter] = useState<'all' | string>(
    () => { try { return localStorage.getItem('bingo-admin-lib-compartment') ?? 'all' } catch { return 'all' } },
  )
  // Library: category filter, only meaningful on the "All Compartments" view
  // Kept per board: each board's library has its own filter, so filtering on
  // one board never changes what another board's library shows.
  const [libraryCategoryByBoard, setLibraryCategoryByBoard] = useState<Record<string, string>>(() => {
    try {
      const raw = localStorage.getItem('bingo-admin-lib-category-by-board')
      const parsed = raw ? JSON.parse(raw) : {}
      return parsed && typeof parsed === 'object' ? parsed : {}
    } catch { return {} }
  })
  const libraryFilterKey = currentSectionId ?? '_none'
  const libraryCategoryFilter: 'all' | string = libraryCategoryByBoard[libraryFilterKey] ?? 'all'
  const setLibraryCategoryFilter = (v: string) =>
    setLibraryCategoryByBoard(m => ({ ...m, [libraryFilterKey]: v }))
  // Library: free-text search across card title / category / colour label.
  // Deliberately NOT persisted — a stale term silently hiding most of the
  // library on your next visit is worse than retyping it. Per board, too.
  const [librarySearchByBoard, setLibrarySearchByBoard] = useState<Record<string, string>>({})
  const librarySearch = librarySearchByBoard[libraryFilterKey] ?? ''
  const setLibrarySearch = (v: string) =>
    setLibrarySearchByBoard(m => ({ ...m, [libraryFilterKey]: v }))
  // Which card's three-dot action menu is open (library cards)
  const [cardMenuId, setCardMenuId] = useState<string | null>(null)
  const [cardMenuPos, setCardMenuPos] = useState<{ top: number; right: number } | null>(null)
  // The ⋯ button the open menu belongs to, so the panel can follow it.
  const cardMenuBtnRef = useRef<HTMLElement | null>(null)
  // The menu is positioned against the button's viewport rect, because the card
  // clips its own overflow and an absolutely-placed panel would be cut off.
  // It used to simply CLOSE on any scroll, so nudging the wheel while reaching
  // for an item silently dismissed it. Follow the button instead, and close
  // only once the button has actually left the viewport.
  useEffect(() => {
    if (!cardMenuId) return
    const reposition = () => {
      const btn = cardMenuBtnRef.current
      if (!btn) return
      const r = btn.getBoundingClientRect()
      if (r.bottom < 0 || r.top > window.innerHeight) { setCardMenuId(null); return }
      const openUp = r.bottom + 280 > window.innerHeight
      setCardMenuPos({
        top: openUp ? Math.max(8, r.top - 280) : r.bottom + 6,
        right: Math.max(8, window.innerWidth - r.right),
      })
    }
    window.addEventListener('scroll', reposition, true)
    window.addEventListener('resize', reposition)
    return () => {
      window.removeEventListener('scroll', reposition, true)
      window.removeEventListener('resize', reposition)
    }
  }, [cardMenuId])

  // ── Derived ────────────────────────────────────────────────────────────────
  // Boards this account actually manages: house boards for the owner, own
  // boards for subs. (For subs, `sections` also holds the owner's boards for
  // library labels — those must never appear as manageable boards.)
  // Memoised deliberately, and before everything below: this is a fresh array
  // on every render otherwise, which would defeat groupedLibraryAll's memo and
  // buy nothing. Depends on the scalar myOwnerValue rather than isMineRow,
  // which is itself re-created each render.
  const myBoards = useMemo(
    () => sections.filter(s => isMineRow(s.owner_id)),
    [sections, isMineRow],
  )
  // Which board is "live for players" from this account's point of view.
  const activeBoardPointer = isOwner ? (settings?.active_section_id ?? null) : myActiveBoard
  // The shared library is edited by the owner on the board named "Default" - nowhere else.
  // On any other board, a card's edits go to that board's own copy.
  const onDefaultBoard = (sections.find(s => s.id === currentSectionId)?.name ?? '').trim().toLowerCase() === 'default'
  const canEditLibrary = isOwner && onDefaultBoard
  // A board's own copies of cards (is_board_copy) live in `tasks` so its grid can read them,
  // but they are never part of the Card Library. Outside the Default board a library card
  // shows this board's copy of it when there is one, so the list matches what the board uses.
  const libraryTasks = useMemo(() => {
    const copies = new Map<string, BingoTask>()
    if (!canEditLibrary) {
      for (const t of tasks) if (t.is_board_copy && t.cloned_from && t.section_id === currentSectionId) copies.set(t.cloned_from, t)
    }
    return tasks.filter(t => !t.is_board_copy).map(t => {
      const c = copies.get(t.id)
      return c ? { ...t, title: c.title, color: c.color, hex_code: c.hex_code, hex_custom: c.hex_custom, points: c.points, category: c.category,
        tile_icon: c.tile_icon, bonus_full_minutes: c.bonus_full_minutes, bonus_timer_minutes: c.bonus_timer_minutes } : t
    })
  }, [tasks, currentSectionId, canEditLibrary])
  const scopedTasks = currentSectionId ? libraryTasks.filter(t => t.section_id === currentSectionId) : []
  const scopedTeams = currentSectionId
    ? teams.filter(t => t.section_id === currentSectionId).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
    : []
  // Cards are universal: grid membership lives in bingo_board_cards, one
  // placement row per slot the card occupies, not on the task itself.
  //
  // A card may be reused — the same task can hold several slots on one board,
  // and each placement row is an independent tile. Everything downstream is
  // therefore keyed by SLOT, not task id: removeTileAt deletes the clicked
  // slot alone, and a grid drag carries its slot so dragging one instance
  // never moves its twin.
  const taskById = useMemo(() => new Map(tasks.map(t => [t.id, t])), [tasks])
  // includePrize: the Card Library's board tab also lists the board's prize cards
  // (slot 200+). They are never tiles, so every grid caller leaves it off.
  const boardTasksForSection = useCallback((sectionId: string, includePrize = false): PlacedCard[] =>
    boardCards
      .filter(bc => bc.section_id === sectionId && (includePrize || isGridSlot(bc.slot)))
      .sort((a, b) => a.slot - b.slot)
      .map(bc => {
        const t = taskById.get(bc.task_id)
        return t ? { ...t, sort_order: bc.slot, in_grid: true, placementId: bc.id } : null
      })
      .filter((t): t is PlacedCard => t !== null)
      .sort((a, b) => a.sort_order - b.sort_order),
    [boardCards, taskById])
  const gridTasks = useMemo(
    () => currentSectionId ? boardTasksForSection(currentSectionId) : [],
    [currentSectionId, boardTasksForSection],
  )
  // Contest bonuses won in duels, folded into each team's earned points.
  const duelBonuses = duelBonusByTeam(duels)
  // How many boards each card sits on (for the "On N boards" labels). Counts
  // distinct boards, not placements — a card reused in three slots of one board
  // is still on one board.
  // One pass over scans instead of two filters per card in the render loop.
  const scanStatsByTask = useMemo(() => {
    const m = new Map<string, { scanned: number; completed: number }>()
    for (const sc of scans) {
      const e = m.get(sc.task_id) ?? { scanned: 0, completed: 0 }
      e.scanned++
      if (sc.completed) e.completed++
      m.set(sc.task_id, e)
    }
    return m
  }, [scans])

  const boardCountByTask = useMemo(() => {
    const bySection = new Map<string, Set<string>>()
    for (const bc of boardCards) {
      const set = bySection.get(bc.task_id) ?? new Set<string>()
      set.add(bc.section_id)
      bySection.set(bc.task_id, set)
    }
    const m = new Map<string, number>()
    for (const [taskId, set] of bySection) m.set(taskId, set.size)
    return m
  }, [boardCards])

  // The board's own placement of a card (its copy once forked), or the placement it was listed under.
  const placementOf = (t: BingoTask): PlacedCard | undefined =>
    (t as Partial<PlacedCard>).placementId ? (t as PlacedCard) : gridTasks.find(p => p.id === t.id || p.cloned_from === t.id)
  // Shared (library) cards: only the owner on the Default board. Anyone else can still build a card
  // nobody has placed yet. A card listed from a board (it has a placement) is that board's, not the library's.
  const canChangeShared = (t: BingoTask) =>
    !(t as Partial<PlacedCard>).placementId && (
      canEditLibrary || (!isOwner && isMineRow(t.owner_id) && !t.is_board_copy && (boardCountByTask.get(t.id) ?? 0) === 0))
  // A card on a board can always be edited: the edit goes to that board's own copy.
  const canEditTask = (t: BingoTask) => canChangeShared(t) || !!placementOf(t)
  const canEditTaskOnBoard = canEditTask

  // Sparse 25-slot layout: each placed task sits at slot = sort_order (0-24).
  // Any legacy placement whose slot is out of range or colliding is placed in
  // the next available slot so existing data migrates gracefully.
  const gridSlots: (PlacedCard | null)[] = useMemo(() => {
    const slots: (PlacedCard | null)[] = Array(25).fill(null)
    const overflow: PlacedCard[] = []
    for (const t of gridTasks) {
      const s = t.sort_order
      if (Number.isInteger(s) && s >= 0 && s < 25 && slots[s] === null) slots[s] = t
      else overflow.push(t)
    }
    for (const t of overflow) {
      const i = slots.findIndex(x => x === null)
      if (i !== -1) slots[i] = t
    }
    return slots
  }, [gridTasks])
  const allCategories = [...new Set(scopedTasks.map(t => t.category).filter(Boolean))].sort() as string[]
  // Timer + alarm + marshal password + photo toggle are per board (bingo_sections).
  const currentBoard = useMemo(
    () => sections.find(s => s.id === currentSectionId) ?? null,
    [sections, currentSectionId],
  )
  // Where a new card or category created from the Library tab lands: the
  // compartment being viewed, falling back to the active board in Complete
  // Library (which is a catalogue, not a board).
  // Persist the two filters. Written from an effect rather than at each of the
  // many setter call sites, so no future caller can forget.
  useEffect(() => {
    try { localStorage.setItem('bingo-admin-lib-compartment', libraryCompartmentFilter) } catch { /* private mode */ }
  }, [libraryCompartmentFilter])
  useEffect(() => {
    try { localStorage.setItem('bingo-admin-lib-category-by-board', JSON.stringify(libraryCategoryByBoard)) } catch { /* private mode */ }
  }, [libraryCategoryByBoard])

  // A restored compartment can point at a board that has since been deleted,
  // or one belonging to another tenant — which would leave the library stuck
  // showing nothing with no way to tell why. Fall back to the catalogue.
  useEffect(() => {
    if (libraryCompartmentFilter === 'all') return
    if (myBoards.length === 0) return              // still loading
    if (!myBoards.some(b => b.id === libraryCompartmentFilter)) {
      setLibraryCompartmentFilter('all')
    } else if (currentSectionId && libraryCompartmentFilter !== currentSectionId) {
      // The library only offers the shared library and the board you are on.
      setLibraryCompartmentFilter(currentSectionId)
    }
  }, [libraryCompartmentFilter, myBoards, currentSectionId])

  const libraryWriteSectionId = libraryCompartmentFilter !== 'all'
    ? libraryCompartmentFilter
    : currentSectionId
  const libraryWriteBoardName = sections.find(s => s.id === libraryWriteSectionId)?.name ?? null
  // Where THIS account's players actually land. /bingo-dash resolves its board
  // from the single global bingo_settings pointer, which set_active_board only
  // moves for the owner — so it always serves the house board. Sub accounts must
  // use their own slug or they (and their players) get someone else's game.
  const playerViewPath = myOwnerValue === null
    ? '/bingo-dash'
    : currentBoard ? `/bingo-dash/play/${currentBoard.slug}` : '/bingo-dash'
  const isTimerRunning = !!currentBoard?.timer_end_at && new Date(currentBoard.timer_end_at) > new Date()

  // Library view: candidates for "Add to Grid" across sections.
  // Cards are universal — adding places the existing card on this board, no
  // copying. A card may be placed in as many slots as needed, so already-placed
  // cards stay in the list (placedTaskIds is only used for the "on board" badge).
  // In the "All sections" view, legacy duplicates from the old copy-per-board
  // flow (same title) are collapsed to one entry: prefer this section's copy,
  // otherwise the oldest (the original).
  const addListTasks = (() => {
    const search = addListSearch.trim().toLowerCase()
    let list = libraryTasks.slice()
    if (addListSectionFilter === 'current') list = list.filter(t => t.section_id === currentSectionId)
    else if (addListSectionFilter !== 'all') list = list.filter(t => t.section_id === addListSectionFilter)
    else {
      const byTitle = new Map<string, BingoTask>()
      for (const t of list) {
        const key = t.title.trim().toLowerCase()
        const kept = byTitle.get(key)
        if (!kept) { byTitle.set(key, t); continue }
        const tCurrent = t.section_id === currentSectionId
        const keptCurrent = kept.section_id === currentSectionId
        if ((tCurrent && !keptCurrent) || (tCurrent === keptCurrent && t.created_at < kept.created_at)) {
          byTitle.set(key, t)
        }
      }
      list = [...byTitle.values()]
    }
    if (offGridCategoryFilter !== 'all') list = list.filter(t => t.category === offGridCategoryFilter)
    if (search) list = list.filter(t =>
      t.title.toLowerCase().includes(search) ||
      (t.category ?? '').toLowerCase().includes(search) ||
      (t.color ?? '').toLowerCase().includes(search)
    )
    return list.sort((a, b) => a.title.localeCompare(b.title))
  })()

  const addListCategories = (() => {
    let base = libraryTasks.slice()
    if (addListSectionFilter === 'current') base = base.filter(t => t.section_id === currentSectionId)
    else if (addListSectionFilter !== 'all') base = base.filter(t => t.section_id === addListSectionFilter)
    return [...new Set(base.map(t => t.category).filter(Boolean))].sort() as string[]
  })()

  const filteredTasks = categoryFilter === 'all'
    ? scopedTasks
    : categoryFilter === '__none__'
      ? scopedTasks.filter(t => !t.category)
      : scopedTasks.filter(t => t.category === categoryFilter)

  // Group filtered tasks by category for the gallery
  const groupedTasks = (() => {
    if (categoryFilter !== 'all') {
      const label = categoryFilter === '__none__' ? 'Uncategorized' : categoryFilter
      return [{ label, key: categoryFilter, tasks: filteredTasks }]
    }
    const byCategory = new Map<string, BingoTask[]>()
    const uncategorized: BingoTask[] = []
    for (const task of scopedTasks) {
      if (!task.category) { uncategorized.push(task); continue }
      if (!byCategory.has(task.category)) byCategory.set(task.category, [])
      byCategory.get(task.category)!.push(task)
    }
    const groups = [...byCategory.keys()].sort().map(cat => ({ label: cat, key: cat, tasks: byCategory.get(cat)! }))
    if (uncategorized.length > 0) groups.push({ label: 'Uncategorized', key: '__none__', tasks: uncategorized })
    return groups
  })()

  // Group tasks by challenge section → category (for the Board tab gallery)
  const groupedByChallengeSections = (() => {
    const scopedCS = challengeSections
      .filter(cs => cs.game_section_id === currentSectionId)
      .sort((a, b) => a.sort_order - b.sort_order)
    const scopedCats = categories.filter(c => c.section_id === currentSectionId)

    const catTaskGroups = (catName: string) => scopedTasks.filter(t => t.category === catName)

    type CatGroup = { label: string; key: string; tasks: BingoTask[] }
    type CSGroup = { cs: BingoChallengeSection | null; groups: CatGroup[] }
    const result: CSGroup[] = []

    for (const cs of scopedCS) {
      const csCats = scopedCats.filter(c => c.challenge_section_id === cs.id)
      const groups = csCats
        .map(cat => ({ label: cat.name, key: cat.name, tasks: catTaskGroups(cat.name) }))
        .sort((a, b) => a.label.localeCompare(b.label))
      result.push({ cs, groups })
    }

    // Unassigned: categories not linked to any challenge section + tasks with no category
    const unassignedCats = scopedCats.filter(c => !c.challenge_section_id)
    const unassignedGroups: CatGroup[] = unassignedCats
      .map(cat => ({ label: cat.name, key: cat.name, tasks: catTaskGroups(cat.name) }))
      .sort((a, b) => a.label.localeCompare(b.label))
    const noCategory = scopedTasks.filter(t => !t.category)
    if (noCategory.length > 0) unassignedGroups.push({ label: 'Uncategorized', key: '__none__', tasks: noCategory })
    if (unassignedGroups.length > 0 || scopedCS.length === 0) {
      result.push({ cs: null, groups: unassignedGroups })
    }

    return result
  })()

  // Library: Compartment > Category > Cards.
  // "Mine" groups are this account's own compartments (editable). Foreign
  // groups follow: subs see the main account's shared cards; the owner sees a
  // "Sub-account cards" group per sub account. Foreign cards are read-only —
  // placing one on a board creates an independent copy (copy-on-use).
  const groupedLibraryAll = useMemo(() => {
    const byCategory = (list: BingoTask[]) => {
      const map = new Map<string, BingoTask[]>()
      const uncategorized: BingoTask[] = []
      for (const task of list) {
        if (!task.category) { uncategorized.push(task); continue }
        if (!map.has(task.category)) map.set(task.category, [])
        map.get(task.category)!.push(task)
      }
      const cats = [...map.keys()].sort().map(cat => ({
        label: cat, key: cat, tasks: map.get(cat)!.sort((a, b) => a.title.localeCompare(b.title)),
      }))
      if (uncategorized.length > 0) cats.push({ label: 'Uncategorized', key: '__none__', tasks: uncategorized })
      return cats
    }

    // "Complete Library" is every card this account can use: its own
    // compartments first, then the shared / sub-account cards it can copy in.
    // It used to list only the foreign groups, which left the view completely
    // empty for a facilitator working on house data.
    const mineSections = libraryCompartmentFilter === 'all'
      ? myBoards
      : myBoards.filter(s => s.id === libraryCompartmentFilter)
    // A compartment shows what is ON that board — boards take their cards from
    // the shared Complete Library, so a card sitting in the section but never
    // placed is catalogue content, not board content. Complete Library itself
    // still reads every card, since that is the catalogue.
    const groups = mineSections.map(section => {
      const sectionTasks = libraryCompartmentFilter === 'all'
        ? libraryTasks.filter(t => t.section_id === section.id && isMineRow(t.owner_id))
        : boardTasksForSection(section.id, true)
      return { section: { id: section.id, name: section.name, foreign: false }, categories: byCategory(sectionTasks), totalTasks: sectionTasks.length }
    })

    if (libraryCompartmentFilter !== 'all') return groups

    if (isOwner) {
      const byAccount = new Map<string, BingoTask[]>()
      for (const t of libraryTasks) {
        if (!t.owner_id) continue
        if (!byAccount.has(t.owner_id)) byAccount.set(t.owner_id, [])
        byAccount.get(t.owner_id)!.push(t)
      }
      for (const [ownerId, list] of byAccount) {
        groups.push({
          section: { id: `sub:${ownerId}`, name: `Sub-account cards — ${accountEmails.get(ownerId) ?? ownerId.slice(0, 8)}`, foreign: true },
          categories: byCategory(list),
          totalTasks: list.length,
        })
      }
    } else if (myOwnerValue !== null) {
      // House shared library — skipped for a facilitator working on house
      // data (myOwnerValue null): those sections already ARE their boards.
      for (const section of sections.filter(s => s.owner_id === null)) {
        // Library cards only — the owner's per-board copies are not part of the catalogue.
        const list = tasks.filter(t => t.section_id === section.id && t.owner_id === null && !t.is_board_copy)
        if (list.length === 0) continue
        groups.push({
          section: { id: `house:${section.id}`, name: `Main library — ${section.name}`, foreign: true },
          categories: byCategory(list),
          totalTasks: list.length,
        })
      }
    }
    // Complete Library is one flat catalogue grouped by category alone — which
    // board a card lives on is not a heading here.
    //
    // Copies of the same challenge on other boards collapse to one entry, but
    // only ACROSS boards: a board that legitimately holds four cards all called
    // "Paper Scissors Rock!" keeps all four, so the catalogue can never come out
    // smaller than a single board. Dedupe is therefore applied per group against
    // titles claimed by earlier groups, never within a group.
    if (libraryCompartmentFilter === 'all') {
      const claimed = new Set<string>()
      const keyOf = (t: BingoTask) =>
        `${t.title.trim().toLowerCase()}\u0000${(t.category ?? '').trim().toLowerCase()}`
      const flat: BingoTask[] = []
      // Cards suppressed by the dedupe above, attributed to the card that was
      // kept in their place. Without this the catalogue quietly showed one
      // card where several exist and gave the user no way to tell. Keyed by
      // the kept card's id so the render side needs no key logic of its own.
      const hiddenByTaskId = new Map<string, number>()
      const keptIdByKey = new Map<string, string>()
      for (const g of groups) {
        const mine: BingoTask[] = []
        // A tenant's own cards must not swallow same-titled house cards: their
        // Main Library has to match the owner's house library exactly.
        const ownShelf = !isOwner && !g.section.foreign
        for (const c of g.categories) {
          for (const t of c.tasks) {
            if (!ownShelf && claimed.has(keyOf(t))) {
              const keptId = keptIdByKey.get(keyOf(t))
              if (keptId) hiddenByTaskId.set(keptId, (hiddenByTaskId.get(keptId) ?? 0) + 1)
              continue
            }
            mine.push(t)
          }
        }
        // Claim after the whole group, so duplicates inside one board survive.
        for (const t of (ownShelf ? [] : mine)) {
          claimed.add(keyOf(t))
          if (!keptIdByKey.has(keyOf(t))) keptIdByKey.set(keyOf(t), t.id)
        }
        flat.push(...mine)
      }
      dupeHiddenRef.current = hiddenByTaskId

      // Not deduped: a stranded card is often the only copy left, and hiding
      // it behind a same-titled card elsewhere is how it went missing.
      // Sub-account cards need no check — the owner already gets them from
      // byAccount whatever board they were on.
      const sectionIds = new Set(sections.map(s => s.id))
      // The library is the catalogue: a deleted board must not change where
      // its cards live. They join the normal catalogue under their category.
      const orphans = libraryTasks.filter(t => !sectionIds.has(t.section_id) && isMineRow(t.owner_id))
      flat.push(...orphans)
      const orphanGroup: typeof groups = []

      if (flat.length === 0) return orphanGroup

      // The owner writes everything, so a "mine vs theirs" split tells them
      // nothing — they keep the single flat catalogue.
      if (isOwner) {
        return [{
          section: { id: LIBRARY_ALL_ID, name: 'Shared Library (Full)', foreign: false },
          categories: byCategory(flat),
          totalTasks: flat.length,
        }, ...orphanGroup]
      }

      // Main Library is exactly the owner's house catalogue. Own Library is
      // a shortcut to cards this account made itself.
      // Own Library lists only cards this account made itself: a card that
      // repeats a house card (left over from the old Give board) adds nothing.
      const houseKeys = new Set(flat.filter(t => !isMineRow(t.owner_id)).map(keyOf))
      const ownSeen = new Set<string>()
      const own = flat.filter(t => {
        if (!isMineRow(t.owner_id)) return false
        const k = keyOf(t)
        if (houseKeys.has(k) || ownSeen.has(k)) return false
        ownSeen.add(k)
        return true
      })
      // Exactly the owner's house library: none of this account's own cards.
      const shared = flat.filter(t => !isMineRow(t.owner_id))
      const out: typeof groups = []
      if (own.length > 0) {
        out.push({
          section: { id: LIBRARY_OWN_ID, name: 'Own Library', foreign: false },
          categories: byCategory(own),
          totalTasks: own.length,
        })
      }
      if (shared.length > 0) {
        out.push({
          section: { id: LIBRARY_ALL_ID, name: 'Main Library', foreign: true },
          categories: byCategory(shared),
          totalTasks: shared.length,
        })
      }
      return [...out, ...orphanGroup]
    }

    return groups
  }, [libraryTasks, myBoards, libraryCompartmentFilter, boardTasksForSection, isOwner, isMineRow, myOwnerValue, sections, accountEmails])

  // Every category present in the current library view, for the filter dropdown.
  // Declared-but-empty categories are included too: a category created via
  // "+ New Category" has no cards yet, and leaving it out made it look as
  // though the create had silently failed.
  const libraryCategoryOptions = useMemo(() => {
    const seen = new Map<string, string>()
    for (const g of groupedLibraryAll) for (const c of g.categories) if (!seen.has(c.key)) seen.set(c.key, c.label)
    const visibleSectionIds = new Set(
      libraryCompartmentFilter === 'all'
        ? myBoards.map(s => s.id)
        : [libraryCompartmentFilter]
    )
    for (const c of categories) {
      if (!visibleSectionIds.has(c.section_id)) continue
      if (!seen.has(c.name)) seen.set(c.name, c.name)
    }
    // Keep the picked category selectable even if it has since been removed.
    if (libraryCategoryFilter !== 'all' && !seen.has(libraryCategoryFilter)) {
      seen.set(libraryCategoryFilter, libraryCategoryFilter === '__none__' ? 'Uncategorized' : libraryCategoryFilter)
    }
    return [...seen.entries()].map(([key, label]) => ({ key, label })).sort((a, b) => a.label.localeCompare(b.label))
  }, [groupedLibraryAll, categories, libraryCompartmentFilter, myBoards, libraryCategoryFilter])

  // True when the picked category exists but holds no cards yet — drives an
  // explanatory empty state instead of a blank library.
  const libraryFilterIsEmptyCategory =
    libraryCategoryFilter !== 'all' &&
    !groupedLibraryAll.some(g => g.categories.some(c => c.key === libraryCategoryFilter))

  // Category dropdown narrows every group to one category
  // (hunt challenge, physical challenge, …).
  const groupedLibrary = useMemo(() => {
    const q = librarySearch.trim().toLowerCase()
    if (libraryCategoryFilter === 'all' && !q) return groupedLibraryAll
    const matches = (t: BingoTask) =>
      !q ||
      t.title.toLowerCase().includes(q) ||
      (t.category ?? '').toLowerCase().includes(q) ||
      (t.color ?? '').toLowerCase().includes(q)
    return groupedLibraryAll
      .map(g => {
        const categories = g.categories
          .filter(c => libraryCategoryFilter === 'all' || c.key === libraryCategoryFilter)
          .map(c => ({ ...c, tasks: c.tasks.filter(matches) }))
          .filter(c => c.tasks.length > 0)
        return { ...g, categories, totalTasks: categories.reduce((n, c) => n + c.tasks.length, 0) }
      })
      .filter(g => g.categories.length > 0)
  }, [groupedLibraryAll, libraryCategoryFilter, librarySearch])

  useEffect(() => {
    if (returnScrollDone.current) return
    if (activeTab !== 'library' || loading || groupedLibrary.length === 0) return
    let id: string | null = null
    try { id = sessionStorage.getItem('bingo-admin-lib-return') } catch { /* private mode */ }
    if (!id) { returnScrollDone.current = true; return }
    // One shot: a later re-render must not yank the page back.
    returnScrollDone.current = true
    try { sessionStorage.removeItem('bingo-admin-lib-return') } catch { /* private mode */ }
    // Scroll to the card by id rather than a saved pixel offset — the list
    // length changes as cards are added, removed and filtered.
    requestAnimationFrame(() => {
      document.getElementById(`libcard-${id}`)
        ?.scrollIntoView({ block: 'center', behavior: 'auto' })
    })
  }, [activeTab, loading, groupedLibrary])


  // How many cards the shared ("Complete Library") view covers, independent of
  // the current chip so the chip label never lies.
  // What Complete Library will list: every card, minus copies of a challenge
  // already claimed by an earlier board. Computed from the same board order the
  // grouping uses rather than read off the current view, so the chip stays
  // truthful while another compartment is selected.
  const sharedLibraryCount = useMemo(() => {
    const key = (t: BingoTask) =>
      `${t.title.trim().toLowerCase()}\u0000${(t.category ?? '').trim().toLowerCase()}`
    const claimed = new Set<string>()
    let total = 0
    const countBucket = (list: BingoTask[]) => {
      const fresh = list.filter(t => !claimed.has(key(t)))
      for (const t of fresh) claimed.add(key(t))
      total += fresh.length
    }
    // A tenant's Main Library is the house library only (own cards are listed
    // separately under Own Library), so the chip counts just that.
    if (isOwner) for (const section of myBoards) {
      countBucket(tasks.filter(t => t.section_id === section.id && isMineRow(t.owner_id)))
    }
    if (isOwner) {
      const byAccount = new Map<string, BingoTask[]>()
      for (const t of tasks) {
        if (!t.owner_id) continue
        if (!byAccount.has(t.owner_id)) byAccount.set(t.owner_id, [])
        byAccount.get(t.owner_id)!.push(t)
      }
      for (const list of byAccount.values()) countBucket(list)
    } else if (myOwnerValue !== null) {
      for (const section of sections.filter(x => x.owner_id === null)) {
        countBucket(tasks.filter(t => t.section_id === section.id && t.owner_id === null && !t.is_board_copy))
      }
    }
    // The Unassigned group, counted in full like it is listed (no dedupe).
    const sectionIds = new Set(sections.map(s => s.id))
    if (isOwner) total += tasks.filter(t => !t.is_board_copy && !sectionIds.has(t.section_id) && isMineRow(t.owner_id)).length
    return total
  }, [tasks, myBoards, isOwner, isMineRow, myOwnerValue, sections])

  // ── Data fetching ──────────────────────────────────────────────────────────
  // Two-stage, tenancy-scoped fetch (hub model):
  //  - owner: all sections + tasks (needs sub content for the shared library),
  //    but gameplay data only for house boards
  //  - sub: own sections + own tasks + the owner's shared (house) tasks;
  //    gameplay data only for their own boards
  const fetchAll = useCallback(async () => {
    // Stage 1: boards + cards + per-board config.
    // Non-owner scope is the WORKING tenant: a sub (or facilitator of a sub)
    // fetches that tenant's rows plus the house shared library; a facilitator
    // of the owner works on house data directly, so house rows only.
    const orMine = `owner_id.eq.${myOwnerValue},owner_id.is.null`
    const [sectionsRes, tasksRes] = await Promise.all([
      isOwner
        ? supabase.from('bingo_sections').select('*').order('sort_order')
        : myOwnerValue === null
          ? supabase.from('bingo_sections').select('*').is('owner_id', null).order('sort_order')
          : supabase.from('bingo_sections').select('*').or(orMine).order('sort_order'),
      isOwner
        ? supabase.from('bingo_tasks').select('*').order('sort_order')
        : myOwnerValue === null
          ? supabase.from('bingo_tasks').select('*').is('owner_id', null).order('sort_order')
          : supabase.from('bingo_tasks').select('*').or(orMine).order('sort_order'),
    ])
    const allSections = (sectionsRes.data ?? []) as BingoSection[]
    const mineSections = allSections.filter(s => isMineRow(s.owner_id))
    const mySectionIds = mineSections.map(s => s.id)

    // Stage 2: everything keyed to my boards (teams first — scans/photo
    // submissions have no section_id and hang off the team).
    const [boardCardsData, teamsData, categoriesData, challengeSectionsData, accountsData] = await Promise.all([
      isOwner
        ? supabase.from('bingo_board_cards').select('*').order('slot').then(r => r.data ?? [])
        : fetchInChunks<BingoBoardCard>('bingo_board_cards', 'section_id', mySectionIds),
      fetchInChunks<BingoTeam>('bingo_teams', 'section_id', mySectionIds),
      isOwner
        ? supabase.from('bingo_categories').select('*').order('sort_order').then(r => r.data ?? [])
        : fetchInChunks<BingoCategory>('bingo_categories', 'section_id', mySectionIds),
      isOwner
        ? supabase.from('bingo_challenge_sections').select('*').order('sort_order').then(r => r.data ?? [])
        : fetchInChunks<BingoChallengeSection>('bingo_challenge_sections', 'game_section_id', mySectionIds),
      isOwner
        ? supabase.from('bingo_accounts').select('id, email').then(r => r.data ?? [])
        : Promise.resolve([] as { id: string; email: string | null }[]),
    ])
    // Hero photo (photo_order 0) and the first instruction bullet of the first
    // page — everything a card needs to be identifiable without opening it.
    const loadedTaskIds = ((tasksRes.data ?? []) as BingoTask[]).map(t => t.id)
    //
    // The hero is the LOWEST photo_order, not necessarily order 0: photos are
    // inserted with photo_order = current count, so deleting earlier ones
    // leaves the survivor sitting at 1, 2, 3… Filtering on `= 0` silently
    // dropped the hero for every card whose first photos had been removed.
    // The same applies to instruction pages. So: fetch ordered, first wins.
    const [photoRows, pageRows] = await Promise.all([
      fetchSliceInChunks<{ task_id: string; photo_url: string; photo_order: number; position_x: number | null; position_y: number | null }>(
        'bingo_task_photos', 'task_id', loadedTaskIds,
        'task_id, photo_url, photo_order, position_x, position_y',
      ),
      fetchSliceInChunks<{ task_id: string; page_order: number; pointer_1: string | null; pointer_2: string | null }>(
        'bingo_task_pages', 'task_id', loadedTaskIds,
        'task_id, page_order, pointer_1, pointer_2',
      ),
    ])
    const heroMap = new Map<string, { url: string; x: number | null; y: number | null; order: number }>()
    for (const r of photoRows) {
      if (!r.photo_url) continue
      const seen = heroMap.get(r.task_id)
      if (seen && seen.order <= r.photo_order) continue
      heroMap.set(r.task_id, { url: r.photo_url, x: r.position_x, y: r.position_y, order: r.photo_order })
    }
    setHeroByTask(heroMap)

    const bestPage = new Map<string, { order: number; line: string }>()
    for (const r of pageRows) {
      // pointer_1 is the headline instruction; fall back to the second if the
      // first is blank, which happens on pages that lead with an example.
      const line = (r.pointer_1 ?? '').trim() || (r.pointer_2 ?? '').trim()
      if (!line) continue
      const seen = bestPage.get(r.task_id)
      if (seen && seen.order <= r.page_order) continue
      bestPage.set(r.task_id, { order: r.page_order, line })
    }
    const blurbMap = new Map<string, string>()
    for (const [taskId, v] of bestPage) blurbMap.set(taskId, v.line)
    setBlurbByTask(blurbMap)

    const myTeamIds = teamsData.map(t => t.id)
    const [scansData, membersData, photoSubsData, duelsData] = await Promise.all([
      fetchInChunks<BingoScan>('bingo_scans', 'team_id', myTeamIds),
      fetchInChunks<BingoMember>('bingo_members', 'section_id', mySectionIds),
      fetchInChunks<BingoPhotoSubmission>('bingo_photo_submissions', 'team_id', myTeamIds),
      fetchInChunks<BingoDuel>('bingo_duels', 'section_id', mySectionIds),
    ])

    setSections(allSections)
    setTasks((tasksRes.data ?? []) as BingoTask[])
    const sortedBoardCards = boardCardsData.sort((a, b) => a.slot - b.slot)
    setBoardCards(sortedBoardCards)

    // A card may deliberately occupy several slots on the same board, so
    // repeat (section, task) placements are kept. Each placement row is its own
    // tile: removeTileAt deletes the clicked slot only, never every instance.
    setTeams(teamsData.sort((a, b) => a.created_at.localeCompare(b.created_at)))
    setScans(scansData)
    setCategories(categoriesData.sort((a, b) => a.sort_order - b.sort_order))
    setChallengeSections(challengeSectionsData.sort((a, b) => a.sort_order - b.sort_order))
    setMembers(membersData.sort((a, b) => a.created_at.localeCompare(b.created_at)))
    setPhotoSubmissions(photoSubsData.sort((a, b) => b.created_at.localeCompare(a.created_at)))
    setDuels(duelsData.sort((a, b) => b.created_at.localeCompare(a.created_at)))
    if (isOwner) setAccountEmails(new Map(accountsData.map(a => [a.id, a.email ?? a.id])))
    // Keep the remembered board if it's still one of MINE; otherwise fall back
    // to my first board (never someone else's).
    setCurrentSectionId(prev =>
      prev && mineSections.some(s => s.id === prev) ? prev : mineSections[0]?.id ?? null
    )
    setLoading(false)
  }, [isOwner, uid, myOwnerValue]) // eslint-disable-line react-hooks/exhaustive-deps

  // Persist the selected board so returning from Preview / task edit restores it
  useEffect(() => {
    if (currentSectionId) localStorage.setItem(sectionStorageKey, currentSectionId)
  }, [currentSectionId, sectionStorageKey])

  // ── Section CRUD ──────────────────────────────────────────────────────────
  const slugify = (s: string) => s.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

  // Team size a new board starts with — set from the Teams tab, kept in this
  // browser only (nothing is written to the database).
  const defaultTeamSize = (): { max_team_players?: number; max_team_observers?: number } => {
    try {
      const v = JSON.parse(localStorage.getItem('bingo-default-team-size') ?? 'null')
      return v && Number.isFinite(v.players) && Number.isFinite(v.observers)
        ? { max_team_players: v.players, max_team_observers: v.observers }
        : {}
    } catch { return {} }
  }

  const createSection = async (overrideName?: string) => {
    const name = (overrideName ?? newSectionName).trim()
    if (!name) return
    const baseSlug = slugify(name) || `section-${Date.now()}`
    let slug = baseSlug
    let i = 2
    while (sections.some(s => s.slug === slug)) { slug = `${baseSlug}-${i++}` }
    const maxOrder = myBoards.reduce((m, s) => Math.max(m, s.sort_order), -1)
    let { data, error } = await supabase.from('bingo_sections')
      .insert({ name, slug, sort_order: maxOrder + 1, owner_id: myOwnerValue, ...defaultTeamSize() })
      .select().single()
    if (error) {
      // Slugs are globally unique across accounts and other accounts' boards
      // aren't visible here — retry once with a random suffix on collision.
      const retry = await supabase.from('bingo_sections')
        .insert({ name, slug: `${baseSlug}-${Math.random().toString(36).slice(2, 6)}`, sort_order: maxOrder + 1, owner_id: myOwnerValue, ...defaultTeamSize() })
        .select().single()
      data = retry.data; error = retry.error
    }
    if (error || !data) { alert('Failed to create section'); return }
    setSections(prev => [...prev, data])
    setCurrentSectionId(data.id)
    if (overrideName) setInlineBoardName('')
    else setNewSectionName('')
  }

  const renameSection = async (id: string, name: string) => {
    const trimmed = name.trim()
    if (!trimmed) return
    setSections(prev => prev.map(s => s.id === id ? { ...s, name: trimmed } : s))
    await supabase.from('bingo_sections').update({ name: trimmed }).eq('id', id)
  }

  const deleteSection = async (id: string) => {
    const section = sections.find(s => s.id === id)
    if (!section) return
    if (myBoards.length <= 1) { alert('Cannot delete the last section.'); return }
    const taskCount = tasks.filter(t => t.section_id === id).length
    const teamCount = teams.filter(t => t.section_id === id).length
    if (!confirm(`Delete the board "${section.name}"?\n\nThis also deletes its ${taskCount} cards and ${teamCount} teams. You cannot undo this.`)) return
    await supabase.from('bingo_sections').delete().eq('id', id)
    const remaining = sections.filter(s => s.id !== id)
    setSections(remaining)
    if (currentSectionId === id) setCurrentSectionId(remaining[0]?.id ?? null)
    await fetchAll()
  }

  // ── Category CRUD ─────────────────────────────────────────────────────────
  const createCategoryByName = async (sectionId: string, rawName: string): Promise<BingoCategory | null> => {
    const name = rawName.trim()
    if (!name || !sectionId) return null
    const existing = categories.find(c => c.section_id === sectionId && c.name === name)
    if (existing) return existing
    const maxOrder = categories.filter(c => c.section_id === sectionId)
      .reduce((m, c) => Math.max(m, c.sort_order), -1)
    const { data, error } = await supabase.from('bingo_categories')
      .insert({ section_id: sectionId, name, sort_order: maxOrder + 1 })
      .select().single()
    if (error || !data) { notify('Could not create the category.', 'error'); return null }
    setCategories(prev => [...prev, data])
    return data
  }

  const createCategory = async (sectionId: string) => {
    const created = await createCategoryByName(sectionId, newCategoryName)
    if (created) setNewCategoryName('')
  }

  // Handle the "+ New category…" sentinel from category <select>s.
  // Returns the chosen category name, or null if the user cancelled.
  const promptAndCreateCategory = async (sectionId: string): Promise<string | null> => {
    const raw = window.prompt('New category name:')
    if (!raw || !raw.trim()) return null
    const cat = await createCategoryByName(sectionId, raw)
    return cat?.name ?? null
  }

  const renameCategory = async (id: string, sectionId: string, newName: string) => {
    const trimmed = newName.trim()
    if (!trimmed) return
    const old = categories.find(c => c.id === id)
    if (!old || old.name === trimmed) return
    if (categories.some(c => c.section_id === sectionId && c.name === trimmed && c.id !== id)) {
      notify(`Category "${trimmed}" already exists.`, 'warn')
      return
    }
    // Update category name and cascade to all tasks in this section that reference it
    setCategories(prev => prev.map(c => c.id === id ? { ...c, name: trimmed } : c))
    setTasks(prev => prev.map(t =>
      t.section_id === sectionId && t.category === old.name ? { ...t, category: trimmed } : t
    ))
    await supabase.from('bingo_categories').update({ name: trimmed }).eq('id', id)
    await supabase.from('bingo_tasks')
      .update({ category: trimmed })
      .eq('section_id', sectionId)
      .eq('category', old.name)
  }

  // Rename a category from the Board tab gallery header (resolves name → id)
  const renameCategoryByLabel = async (label: string, newName: string) => {
    if (!currentSectionId) return
    const trimmed = newName.trim()
    if (!trimmed || trimmed === label) return
    const cat = categories.find(c => c.section_id === currentSectionId && c.name === label)
    if (!cat) return
    await renameCategory(cat.id, currentSectionId, trimmed)
    // Keep the active category filter pointing at the renamed category
    if (categoryFilter === label) setCategoryFilter(trimmed)
    if (offGridCategoryFilter === label) setOffGridCategoryFilter(trimmed)
  }

  const deleteCategory = async (id: string, sectionId: string) => {
    const cat = categories.find(c => c.id === id)
    if (!cat) return
    const affected = tasks.filter(t => t.section_id === sectionId && t.category === cat.name).length
    if (!confirm(`Delete the category "${cat.name}"?${affected > 0 ? `\n\n${affected} card${affected !== 1 ? 's' : ''} will stay, but will have no category.` : ''}`)) return
    setCategories(prev => prev.filter(c => c.id !== id))
    setTasks(prev => prev.map(t =>
      t.section_id === sectionId && t.category === cat.name ? { ...t, category: '' } : t
    ))
    await supabase.from('bingo_categories').delete().eq('id', id)
    if (affected > 0) {
      await supabase.from('bingo_tasks')
        .update({ category: '' })
        .eq('section_id', sectionId)
        .eq('category', cat.name)
    }
  }

  // Pull the 10 AI Team Building activities into this board's library as a
  // "Special" section. Idempotent — safe to press twice.


  // ── Challenge section CRUD (groupings above categories in Board tab) ──────────
  const createChallengeSection = async () => {
    const name = newChallengeSectionName.trim()
    if (!name || !currentSectionId) return
    const maxOrder = challengeSections.filter(cs => cs.game_section_id === currentSectionId)
      .reduce((m, cs) => Math.max(m, cs.sort_order), -1)
    const { data, error } = await supabase.from('bingo_challenge_sections')
      .insert({ game_section_id: currentSectionId, name, sort_order: maxOrder + 1 })
      .select().single()
    if (error || !data) { alert('Failed to create section'); return }
    setChallengeSections(prev => [...prev, data])
    setNewChallengeSectionName('')
  }

  const renameChallengeSection = async (id: string, newName: string) => {
    const trimmed = newName.trim()
    if (!trimmed) return
    setChallengeSections(prev => prev.map(cs => cs.id === id ? { ...cs, name: trimmed } : cs))
    await supabase.from('bingo_challenge_sections').update({ name: trimmed }).eq('id', id)
    setRenamingCSId(null)
  }

  const deleteChallengeSection = async (id: string) => {
    const cs = challengeSections.find(s => s.id === id)
    if (!cs) return
    const catCount = categories.filter(c => c.challenge_section_id === id).length
    if (!confirm(`Delete section "${cs.name}"?${catCount > 0 ? ` ${catCount} categor${catCount !== 1 ? 'ies' : 'y'} will become unassigned.` : ''}`)) return
    setChallengeSections(prev => prev.filter(s => s.id !== id))
    setCategories(prev => prev.map(c => c.challenge_section_id === id ? { ...c, challenge_section_id: null } : c))
    await supabase.from('bingo_challenge_sections').delete().eq('id', id)
  }

  const assignCategoryToSection = async (catId: string, challengeSectionId: string | null) => {
    setCategories(prev => prev.map(c => c.id === catId ? { ...c, challenge_section_id: challengeSectionId } : c))
    await supabase.from('bingo_categories').update({ challenge_section_id: challengeSectionId }).eq('id', catId)
  }

  // Per-account active board: the RPC validates ownership server-side and,
  // only for the owner, also moves the global bingo_settings pointer that the
  // anonymous front-door pages read. Subs never touch the global pointer.
  // set_active_board acts on the signed-in login, which in support mode is the
  // owner (it would move the owner's own front door). Point the tenant's
  // account at the board instead.
  const setLiveBoardRpc = (id: string) => supportFor
    ? supabase.rpc('owner_set_account_active_board', { p_account: supportFor.id, p_section: id })
    : supabase.rpc('set_active_board', { p_section: id })

  const setActiveSection = async (id: string) => {
    if (isOwner) setSettings(prev => prev ? { ...prev, active_section_id: id } : prev)
    setMyActiveBoard(id)
    const { error } = await setLiveBoardRpc(id)
    if (error) alert('Failed to set the live board — has the accounts migration been run in Supabase?')
  }

  // Save the per-board note shown below the bingo board on the player page
  const saveBoardNote = async () => {
    const sec = sections.find(s => s.id === currentSectionId)
    if (!sec) return
    const { error } = await supabase.from('bingo_sections')
      .update({ board_note: sec.board_note ?? '', board_note_every: sec.board_note_every ?? 2 })
      .eq('id', sec.id)
    if (error) alert('Failed to save note — has the board_note migration been run in Supabase?')
  }

  // Emergency contacts + pinned message for the help chat (this board, or every board of the tenant).
  const saveHelpInfo = async (help: HelpInfo | null, allBoards: boolean): Promise<string | null> => {
    const ids = allBoards ? myBoards.map(b => b.id) : currentSectionId ? [currentSectionId] : []
    if (ids.length === 0) return 'No board selected'
    const { data, error } = await supabase.from('bingo_sections').update({ help_info: help }).in('id', ids).select('id')
    if (error || !data?.length) return boardWriteFailureMessage(error?.message)
    setSections(prev => prev.map(s => (ids.includes(s.id) ? { ...s, help_info: help } : s)))
    return null
  }

  // Card clocks always follow the game, not just the countdown: Pause on the timer OR
  // stopping the game (players see the waiting screen) opens an entry in
  // card_pauses. Scoring and the player's bonus bar subtract it, so points are
  // never touched. It closes when the game is running again — see
  // 20261027_freeze_card_timers.sql.
  const openPauseLog = (board: BingoSection | null | undefined): PauseSpan[] | null => {
    if (!board) return null
    const log = board.card_pauses ?? []
    return log.some(p => p.end === null) ? null : [...log, { start: Date.now(), end: null }]
  }
  const closePauseLog = (board: BingoSection | null | undefined): PauseSpan[] | null => {
    const log = board?.card_pauses ?? []
    if (!log.some(p => p.end === null)) return null
    const now = Date.now()
    return log.map(p => p.end === null ? { ...p, end: now } : p)
  }
  // The patch to send alongside game_started so the pause log stays in step.
  const gameLockPauseLog = (board: BingoSection | null | undefined, started: boolean): { card_pauses?: PauseSpan[] } => {
    const log = started ? closePauseLog(board) : (board?.game_started ? openPauseLog(board) : null)
    return log ? { card_pauses: log } : {}
  }

  const toggleSectionGameStarted = async (sectionId: string, started: boolean) => {
    // Snapshot for rollback: the UI flips optimistically, so a write the
    // database rejects would otherwise show as LIVE until the next refetch.
    const prevSections = sections
    if (started) {
      // Start the countdown with the game. A board with time on the clock that
      // is not already running gets its timer_end_at set here, so the
      // facilitator does not have to remember a second button at the whistle.
      const board = sections.find(s => s.id === sectionId)
      const startPatch: Partial<BingoSection> = {
        game_started: true, ...gameLockPauseLog(board, true), ...timerPatchForGame(board ?? {}, true, Date.now()),
      }
      // Lock every other board OF THIS ACCOUNT and make this one live for its
      // players. Other accounts' boards are never touched.
      setSections(prev => prev.map(s => isMineRow(s.owner_id)
        ? (s.id === sectionId ? { ...s, ...startPatch } : { ...s, game_started: false })
        : s))
      if (isOwner) setSettings(prev => prev ? { ...prev, active_section_id: sectionId } : prev)
      setMyActiveBoard(sectionId)
      const otherIds = myBoards.filter(s => s.id !== sectionId && s.game_started).map(s => s.id)
      const [liveRes, othersRes, rpcRes] = await Promise.all([
        supabase.from('bingo_sections').update(startPatch).eq('id', sectionId).select('id'),
        otherIds.length > 0
          ? supabase.from('bingo_sections').update({ game_started: false }).in('id', otherIds).select('id')
          : Promise.resolve({ error: null, data: [] as { id: string }[] }),
        setLiveBoardRpc(sectionId),
      ])
      // Zero rows updated means RLS refused it — that is the failure to report,
      // not just a thrown error.
      const failure = liveRes.error ?? othersRes.error ?? rpcRes.error
      if (failure || liveRes.data?.length !== 1) {
        setSections(prevSections)
        alert(boardWriteFailureMessage(failure?.message))
      }
    } else {
      // Locking pauses a running countdown too, keeping the time left.
      const lockBoard = sections.find(s => s.id === sectionId)
      const lockPatch = { game_started: false, ...gameLockPauseLog(lockBoard, false), ...timerPatchForGame(lockBoard ?? {}, false, Date.now()) }
      setSections(prev => prev.map(s => s.id === sectionId ? { ...s, ...lockPatch } : s))
      const { data, error } = await supabase
        .from('bingo_sections').update(lockPatch).eq('id', sectionId).select('id')
      if (error || data?.length !== 1) {
        setSections(prevSections)
        alert(boardWriteFailureMessage(error?.message))
      }
    }
  }

  const fetchSettings = useCallback(async () => {
    const { data } = await supabase.from('bingo_settings').select('*').eq('id', 'main').maybeSingle()
    if (data) setSettings(data)
  }, [])

  useEffect(() => { fetchAll(); fetchSettings() }, [fetchAll, fetchSettings])

  // Real-time timer sync (global settings row — owner-only concern)
  useEffect(() => {
    if (!isOwner) return
    const channel = supabase
      .channel('bingo-settings-admin')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'bingo_settings' }, fetchSettings)
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [fetchSettings, isOwner])

  // Real-time section game_started sync
  useEffect(() => {
    const channel = supabase
      .channel('bingo-sections-admin')
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'bingo_sections' }, ({ new: updated }) => {
        setSections(prev => prev.map(s => s.id === updated.id ? { ...s, ...updated } as typeof s : s))
      })
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [])

  // Real-time photo submissions sync — without this, new uploads don't appear until the admin refreshes.
  // Realtime events arrive for EVERY account's submissions, so inserts are
  // filtered to teams on this account's boards (updates/deletes merge by id,
  // which is already scoped since state only ever holds this account's rows).
  const myTeamIdsRef = useRef<Set<string>>(new Set())
  useEffect(() => { myTeamIdsRef.current = new Set(teams.map(t => t.id)) }, [teams])
  const pendingIdsRef = useRef<string[]>([])
  useEffect(() => { pendingIdsRef.current = photoSubmissions.filter(s => s.status === 'pending').map(s => s.id) }, [photoSubmissions])
  // Safety net for the live push: re-read what is waiting for approval. The
  // push can silently stop (sleep, Wi-Fi blip, throttled tab) and a missed
  // submission would otherwise stay hidden until the admin refreshed.
  const resyncSubmissions = useRef(async () => {})
  resyncSubmissions.current = async () => {
    const teamIds = [...myTeamIdsRef.current]
    if (teamIds.length === 0) return
    const [pending, seen] = await Promise.all([
      fetchSliceInChunks<BingoPhotoSubmission>('bingo_photo_submissions', 'team_id', teamIds, '*', { col: 'status', val: 'pending' }),
      // rows we show as pending may have been approved or rejected elsewhere
      fetchSliceInChunks<BingoPhotoSubmission>('bingo_photo_submissions', 'id', pendingIdsRef.current, '*'),
    ])
    const fresh = new Map<string, BingoPhotoSubmission>()
    for (const r of [...seen, ...pending]) fresh.set(r.id, r)
    setPhotoSubmissions(prev => {
      const known = new Set(prev.map(s => s.id))
      const merged = prev.map(s => fresh.get(s.id) ?? s)
      const added = [...fresh.values()].filter(r => !known.has(r.id))
      if (added.length === 0 && merged.every((s, i) => s === prev[i])) return prev
      return [...added, ...merged].sort((a, b) => b.created_at.localeCompare(a.created_at))
    })
  }
  useEffect(() => {
    const channel = supabase
      .channel('bingo-submissions-admin')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'bingo_scans' }, ({ eventType, new: row, old: prev }) => {
        // A second facilitator approving on their own screen writes the scan
        // row, not our local state — without this the status flips here but the
        // score sits still until someone refreshes.
        const sc = (row ?? prev) as BingoScan
        if (!sc?.id || !myTeamIdsRef.current.has(sc.team_id)) return
        setScans(p2 =>
          eventType === 'DELETE' ? p2.filter(s => s.id !== sc.id)
          : p2.some(s => s.id === sc.id) ? p2.map(s => s.id === sc.id ? sc : s)
          : [...p2, sc])
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'bingo_photo_submissions' }, ({ new: row }) => {
        const sub = row as BingoPhotoSubmission
        if (!myTeamIdsRef.current.has(sub.team_id)) {
          // The team may have joined a moment ago and not be in our list yet.
          setTimeout(() => { void resyncSubmissions.current() }, 2000)
          return
        }
        setPhotoSubmissions(prev => prev.some(s => s.id === sub.id) ? prev : [sub, ...prev])
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'bingo_photo_submissions' }, ({ new: row }) => {
        const sub = row as BingoPhotoSubmission
        setPhotoSubmissions(prev => prev.map(s => s.id === sub.id ? sub : s))
      })
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'bingo_photo_submissions' }, ({ old: row }) => {
        const sub = row as BingoPhotoSubmission
        setPhotoSubmissions(prev => prev.filter(s => s.id !== sub.id))
      })
      .subscribe(status => { if (status === 'SUBSCRIBED') void resyncSubmissions.current() })
    const poll = setInterval(() => { if (!document.hidden) void resyncSubmissions.current() }, 10000)
    const onVisible = () => { if (!document.hidden) void resyncSubmissions.current() }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onVisible)
    return () => {
      supabase.removeChannel(channel)
      clearInterval(poll)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onVisible)
    }
  }, [])

  // Countdown tick
  useEffect(() => {
    const id = setInterval(() => {
      if (!currentBoard) { setTimerDisplay('00:00'); return }
      if (currentBoard.timer_end_at) {
        setTimerDisplay(formatTime((new Date(currentBoard.timer_end_at).getTime() - Date.now()) / 1000))
      } else {
        setTimerDisplay(formatTime(currentBoard.timer_seconds ?? 0))
      }
    }, 250)
    return () => clearInterval(id)
  }, [currentBoard?.timer_end_at, currentBoard?.timer_seconds]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Timer actions (per board — writes the selected bingo_sections row) ─────
  const updateBoardSettings = async (patch: Partial<Omit<BingoSection, 'id' | 'created_at'>>) => {
    if (!currentSectionId) return
    setTimerSaving(true)
    try {
      const { data, error } = await supabase.from('bingo_sections').update(patch).eq('id', currentSectionId).select().single()
      if (data) { setSections(prev => prev.map(s => s.id === data.id ? data : s)); return }
      // A row-level-security rejection is not an error here — the UPDATE simply
      // matches zero rows, so .single() fails and the change vanishes silently.
      // Say so out loud instead: this is what made the timer look broken.
      alert(boardWriteFailureMessage(error?.message))
    } finally { setTimerSaving(false) }
  }

  // Self-heal: a Live game with the countdown running can never be frozen, so
  // an open pause left over from an earlier stop or pause is ended here. The
  // buttons close it themselves; this catches any that slipped through.
  const staleFreeze = !!currentBoard?.game_started && isTimerRunning
    && (currentBoard.card_pauses ?? []).some(p => p.end === null)
  useEffect(() => {
    if (!staleFreeze || !currentBoard) return
    const closed = closePauseLog(currentBoard)
    if (closed) void updateBoardSettings({ card_pauses: closed })
  }, [staleFreeze]) // eslint-disable-line react-hooks/exhaustive-deps

  // +/- adjustments and Set redefine "the configured duration", so they
  // always update timer_duration_seconds alongside the live value —
  // that's what Reset hands back.
  const adjustTimer = (deltaMinutes: number) => {
    if (!currentBoard) return
    const delta = deltaMinutes * 60
    const newDuration = Math.max(0, (currentBoard.timer_duration_seconds ?? 0) + delta)
    if (isTimerRunning && currentBoard.timer_end_at) {
      updateBoardSettings({
        timer_end_at: new Date(new Date(currentBoard.timer_end_at).getTime() + delta * 1000).toISOString(),
        timer_duration_seconds: newDuration,
      })
    } else {
      updateBoardSettings({
        timer_seconds: Math.max(0, (currentBoard.timer_seconds ?? 0) + delta),
        timer_duration_seconds: newDuration,
      })
    }
  }

  const setTimerFromInput = () => {
    const mins = parseFloat(timerMinutesInput)
    if (isNaN(mins) || mins < 0) return
    const seconds = Math.round(mins * 60)
    if (isTimerRunning) {
      updateBoardSettings({ timer_end_at: new Date(Date.now() + seconds * 1000).toISOString(), timer_seconds: seconds, timer_duration_seconds: seconds })
    } else {
      updateBoardSettings({ timer_seconds: seconds, timer_duration_seconds: seconds })
    }
    setTimerMinutesInput('')
  }

  // Timer Start / Reset end a card pause only while the game is live — if the
  // game is stopped, players are still on the waiting screen and stay frozen.
  // Start timer always ends the pause; Reset leaves a stopped game frozen.
  const timerClosePauseLog = (alwaysClose = false): { card_pauses?: PauseSpan[] } => {
    if (!alwaysClose && !currentBoard?.game_started) return {}
    const closed = closePauseLog(currentBoard)
    return closed ? { card_pauses: closed } : {}
  }

  const startTimer = () => {
    if (!currentBoard) return
    const close = timerClosePauseLog(true)
    if (!currentBoard.timer_seconds) {
      if (close.card_pauses) updateBoardSettings(close)
      return
    }
    updateBoardSettings({
      timer_end_at: new Date(Date.now() + currentBoard.timer_seconds * 1000).toISOString(),
      ...close,
    })
  }

  const pauseTimer = () => {
    if (!currentBoard?.timer_end_at) return
    const remaining = Math.max(0, Math.round((new Date(currentBoard.timer_end_at).getTime() - Date.now()) / 1000))
    const open = openPauseLog(currentBoard)
    updateBoardSettings({
      timer_seconds: remaining,
      timer_end_at: null,
      ...(open ? { card_pauses: open } : {}),
    })
  }

  // Stop the countdown and hand back the length that was actually set —
  // not the paused remainder, and not zero. Also ends an open card pause.
  const resetTimer = () => {
    updateBoardSettings({
      timer_end_at: null,
      timer_seconds: currentBoard?.timer_duration_seconds ?? 0,
      ...timerClosePauseLog(),
    })
  }

  // ── Board grid actions ─────────────────────────────────────────────────────
  // Grid membership lives in bingo_board_cards: one placement row per
  // (board, card). The card itself is never copied or mutated.

  // Persist a 25-slot layout for the current board: placement.slot = slot index.
  const applySlots = async (slots: (PlacedCard | null)[]) => {
    if (!currentSectionId) return
    // Addressed by placement row, not task: moving one instance of a reused
    // card must not drag its twins along with it.
    const updates: { placementId: string; slot: number }[] = []
    slots.forEach((t, i) => { if (t) updates.push({ placementId: t.placementId, slot: i }) })
    setBoardCards(prev => prev.map(bc => {
      const u = updates.find(x => x.placementId === bc.id)
      return u ? { ...bc, slot: u.slot } : bc
    }))
    await Promise.all(updates.map(u =>
      supabase.from('bingo_board_cards').update({ slot: u.slot }).eq('id', u.placementId),
    ))
  }

  // Swap (or move-to-empty) between two slot indices. Leaves all other tiles untouched.
  const reorderGrid = async (fromSlot: number, toSlot: number) => {
    if (fromSlot === toSlot || fromSlot < 0 || toSlot < 0 || fromSlot > 24 || toSlot > 24) return
    const slots = [...gridSlots]
    ;[slots[fromSlot], slots[toSlot]] = [slots[toSlot], slots[fromSlot]]
    await applySlots(slots)
  }

  // Deep-copy a card (task + instruction pages + photos + links) into one of
  // this account's compartments. Used for copy-on-use (placing another
  // account's card) and for manual duplication.
  const copyTaskFull = async (task: BingoTask, opts: { sectionId: string; title?: string; clonedFrom?: string | null }): Promise<BingoTask> => {
    const [pagesRes, photosRes, linksRes, samplesRes] = await Promise.all([
      supabase.from('bingo_task_pages').select('*').eq('task_id', task.id).order('page_order'),
      supabase.from('bingo_task_photos').select('*').eq('task_id', task.id).order('photo_order'),
      supabase.from('bingo_task_links').select('*').eq('task_id', task.id).order('sort_order'),
      supabase.from('bingo_task_samples').select('*').eq('task_id', task.id).order('sort_order'),
    ])
    const { data: created, error } = await supabase.from('bingo_tasks').insert({
      section_id: opts.sectionId,
      owner_id: myOwnerValue,
      cloned_from: opts.clonedFrom !== undefined ? opts.clonedFrom : task.id,
      title: opts.title ?? task.title,
      color: task.color, hex_code: task.hex_code, ...('hex_custom' in task ? { hex_custom: task.hex_custom } : {}), category: task.category,
      points: task.points, in_grid: false,
      task_type: task.task_type,
      answer_question: task.answer_question, answer_text: task.answer_text,
      answer_min: task.answer_min ?? null, answer_blocks: task.answer_blocks ?? null, tile_icon: task.tile_icon ?? null,
      completion_warning: task.completion_warning, require_marshal: task.require_marshal,
      maps_url: task.maps_url, maps_label: task.maps_label,
      players_min: task.players_min ?? null, players_max: task.players_max ?? null,
      players_whole_team: task.players_whole_team ?? false, play_location: task.play_location ?? null,
      is_station: task.is_station ?? false,
      // Contending settings travel with the card — a copied contest card that
      // silently reverted to a solo task would be a nasty surprise mid-event.
      is_contest: task.is_contest, contest_game: task.contest_game,
      contest_bonus: task.contest_bonus,
      // Newer per-card settings travel too — a copy that quietly dropped its
      // inputs would show no submit UI at all.
      completion_inputs: task.completion_inputs, photo_multiple: task.photo_multiple,
      prerequisite_task_id: task.prerequisite_task_id ?? null,
      // A prize card stays a prize card in the board's copy, with its target.
      ...(task.schedule ? { schedule: task.schedule } : {}),
      is_prize: task.is_prize ?? false, prize_threshold: task.prize_threshold ?? 20,
      prize_required_task_ids: task.prize_required_task_ids ?? [], prize_stock: task.prize_stock ?? null,
      prize_per_team: task.prize_per_team ?? 1, prize_min_points: task.prize_min_points ?? null,
      prize_min_lines: task.prize_min_lines ?? null, prize_open_at: task.prize_open_at ?? null,
      prize_close_at: task.prize_close_at ?? null,
      sort_order: Math.max(25, tasks.filter(t => t.section_id === opts.sectionId).length + 25),
    }).select().single()
    if (error || !created) throw new Error(error?.message ?? 'Failed to copy card')
    const reparent = <T extends { id: string; task_id: string; created_at: string }>(rows: T[]) =>
      rows.map(({ id, task_id, created_at, ...rest }) => {
        void id; void task_id; void created_at
        return { ...rest, task_id: created.id }
      })
    await Promise.all([
      pagesRes.data?.length ? supabase.from('bingo_task_pages').insert(reparent(pagesRes.data)) : Promise.resolve(),
      photosRes.data?.length ? supabase.from('bingo_task_photos').insert(reparent(photosRes.data)) : Promise.resolve(),
      linksRes.data?.length ? supabase.from('bingo_task_links').insert(reparent(linksRes.data)) : Promise.resolve(),
      samplesRes.data?.length ? supabase.from('bingo_task_samples').insert(reparent(samplesRes.data)) : Promise.resolve(),
    ])
    // The reveal text lives in its own table keyed by card, so the copy needs its own row.
    if (task.is_prize) {
      const { data: sec } = await supabase.from('bingo_prize_secrets').select('*').eq('task_id', task.id).maybeSingle()
      if (sec) await supabase.from('bingo_prize_secrets').upsert({ ...sec, task_id: created.id, updated_at: new Date().toISOString() })
    }
    setTasks(prev => [...prev, created])
    return created as BingoTask
  }

  // Copy-on-use: placing another account's card never places the original —
  // it places (and if needed first creates) this account's own copy, so the
  // card owner editing or deleting theirs can never touch a live board here.
  const resolveOwnTaskForPlacement = async (taskId: string): Promise<string | null> => {
    const task = tasks.find(t => t.id === taskId)
    if (!task || isMineRow(task.owner_id)) return taskId
    const existing = tasks.find(t => t.cloned_from === task.id && isMineRow(t.owner_id))
    if (existing) return existing.id
    if (!currentSectionId) return null
    try {
      const copy = await copyTaskFull(task, { sectionId: currentSectionId })
      return copy.id
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not copy the card.', 'error')
      return null
    }
  }

  // Place a card at the exact slot the user chose. If that slot is taken,
  // fall back to the first empty slot so we never silently overwrite.
  const insertIntoGrid = async (taskId: string, atIndex: number) => {
    if (!currentSectionId) return
    const resolvedId = await resolveOwnTaskForPlacement(taskId)
    if (!resolvedId) return
    let target = atIndex
    if (taskById.get(taskId)?.is_prize) {
      // PRD-008: a prize card takes the first free reserved slot (200..209), never a grid box,
      // and the same prize card is placed on a board once (remove it in the card editor).
      if (!canAddPrize(boardCards, currentSectionId, [taskId, resolvedId])) { notify('This prize card is already on this board.', 'warn'); return }
      const free = nextPrizeSlot(boardCards.filter(bc => bc.section_id === currentSectionId).map(bc => bc.slot))
      if (free === null) { notify('This board already has 10 prize cards.', 'warn'); return }
      target = free
    } else if (target < 0 || target >= 25 || gridSlots[target] !== null) {
      target = gridSlots.findIndex(s => s === null)
      if (target === -1) return
    }
    const { data: created, error } = await supabase.from('bingo_board_cards')
      .insert({ section_id: currentSectionId, task_id: resolvedId, slot: target })
      .select().single()
    if (error || !created) { notify('Could not add the card to the board.', 'error'); return }
    setBoardCards(prev => [...prev, created])
  }

  // Deletes one slot, not every copy of the card — a card can sit in several
  // slots on the same board and removing one must leave the others alone.
  const removePlacement = async (placementId: string) => {
    setBoardCards(prev => prev.filter(bc => bc.id !== placementId))
    await supabase.from('bingo_board_cards').delete().eq('id', placementId)
  }

  // ── Drag handlers ──────────────────────────────────────────────────────────
  const onGridDragStart = (e: React.DragEvent, slot: number) => {
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', String(slot))
    setDragState({ type: 'grid', slot })
  }

  const onListDragStart = (e: React.DragEvent, taskId: string) => {
    e.dataTransfer.effectAllowed = 'copy'
    e.dataTransfer.setData('text/plain', taskId)
    setDragState({ type: 'list', id: taskId })
  }

  const onSlotDragOver = (e: React.DragEvent, slotIndex: number) => {
    e.preventDefault()
    e.dataTransfer.dropEffect = dragState?.type === 'grid' ? 'move' : 'copy'
    setDragOverSlot(slotIndex)
  }

  const onSlotDrop = async (e: React.DragEvent, slotIndex: number) => {
    e.preventDefault()
    setDragOverSlot(null)
    if (!dragState) return
    if (dragState.type === 'grid') {
      await reorderGrid(dragState.slot, slotIndex)
    } else {
      await insertIntoGrid(dragState.id, slotIndex)
    }
    setDragState(null)
  }

  const onDragEnd = () => { setDragState(null); setDragOverSlot(null) }

  // ── Tile editor ────────────────────────────────────────────────────────────
  const openTileEdit = (task: BingoTask) => {
    setEditingTile(task)
    setTileTitle(task.title)
    setTileHex(task.hex_code)
    setTileCategory(task.category || '')
    setTilePoints(String(task.points ?? 0))
    setTileIcon(task.tile_icon ?? null)
    setShowIconPicker(false)
  }

  // The Move modal only edits title / category / points; type, colour and
  // section live in the full card editor.
  const tilePlacementId = (editingTile as Partial<PlacedCard> | null)?.placementId ?? null
  const saveTile = async () => {
    if (!editingTile || !tileTitle.trim()) return
    if (!/^#[0-9a-f]{6}$/i.test(tileHex)) { notify('Color code must look like #1A2B3C.', 'warn'); return }
    setTileSaving(true)
    try {
      // Opened from a tile on a board: write to this board's own copy of the card.
      // Opened from the library or the card gallery: write to the shared card.
      let targetId = editingTile.id
      if (tilePlacementId) targetId = await ensureBoardCopy(tilePlacementId)
      const updates: Partial<BingoTask> = {
        title: tileTitle.trim(),
        category: tileCategory.trim(),
        points: roundPoints(Math.max(0, parseFloat(tilePoints) || 0)),
        tile_icon: tileIcon,
        hex_code: tileHex,
      }
      // A colour changed here is this card's own: it must beat the category colour.
      // (hex_custom exists once 20261115_card_hex_custom.sql has been run.)
      const colorChanged = tileHex.toLowerCase() !== (editingTile.hex_code ?? '').toLowerCase()
      if (colorChanged && 'hex_custom' in editingTile) updates.hex_custom = true
      const { error: upErr } = await supabase.from('bingo_tasks').update(updates).eq('id', targetId)
      if (upErr) throw upErr
      if (tilePlacementId) await fetchAll()
      else setTasks(prev => prev.map(t => t.id === editingTile.id ? { ...t, ...updates } : t))
      setEditingTile(null)
    } catch (err) {
      notify('Could not save: ' + (err instanceof Error ? err.message : 'Unknown error'), 'error')
    } finally { setTileSaving(false) }
  }

  // Add a card from any section onto the current board's grid. Cards are
  // universal — this just creates a placement row, never a copy.
  const addCardFromLibrary = async (task: BingoTask) => {
    // Every branch here used to return silently, so a click on a full board
    // looked like it had worked.
    if (!currentSectionId) { notify('Pick a board first, then add the card to it.', 'warn'); return }
    const firstEmpty = gridSlots.findIndex(s => s === null)
    if (!task.is_prize && (gridTasks.length >= 25 || firstEmpty === -1)) {
      notify(`${currentBoard?.name ?? 'This board'} is full — all 25 boxes are taken.`, 'warn')
      return
    }
    if (task.is_prize && !canAddPrize(boardCards, currentSectionId, [task.id])) {
      notify('This prize card is already on this board.', 'warn')
      return
    }
    await insertIntoGrid(task.id, firstEmpty)
    notify(`Added "${task.title}" to ${currentBoard?.name ?? 'the board'}.`)
  }

  // Re-home cards stranded by a deleted board (the Unassigned library group).
  const moveCardsToBoard = async (ids: string[], sectionId: string) => {
    const { error } = await supabase.from('bingo_tasks').update({ section_id: sectionId }).in('id', ids)
    if (error) { notify('Could not move the cards.', 'error'); return }
    const moved = new Set(ids)
    setTasks(prev => prev.map(t => moved.has(t.id) ? { ...t, section_id: sectionId } : t))
    notify(`Moved ${ids.length} card${ids.length === 1 ? '' : 's'}.`)
  }

  const duplicateTask = async (task: BingoTask) => {
    try {
      // A manual duplicate is a fresh card, not copy-on-use lineage
      // (clonedFrom null keeps it out of the "already copied" lookup).
      await copyTaskFull(task, { sectionId: task.section_id, title: `${task.title} (copy)`, clonedFrom: null })
    } catch {
      notify('Could not duplicate the card.', 'error')
    }
  }

  const saveCategoryInline = async (taskId: string, categoryName: string) => {
    setEditingCategoryId(null)
    let finalName = categoryName
    if (categoryName === '__new__') {
      const task = tasks.find(t => t.id === taskId)
      if (!task) return
      const created = await promptAndCreateCategory(task.section_id)
      if (!created) return
      finalName = created
    }
    await supabase.from('bingo_tasks').update({ category: finalName }).eq('id', taskId)
    setTasks(prev => prev.map(t => t.id === taskId ? { ...t, category: finalName } : t))
  }

  // Bulk edits act on the exact cards in the group on screen, not on
  // "category X in the active board": the Complete Library view lists every
  // board, and matching against currentSectionId there silently touched
  // nothing when the group belonged to another board.
  // Scores are whole numbers. Rounding here rather than on the input means a
  // pasted value or a bulk edit cannot slip a decimal through.
  const roundPoints = useCallback((n: number) => Math.round(n), [])

  // Bulk colour/points for a whole category, applied once on an explicit
  // Apply rather than on every keystroke and drag of a colour picker — the old
  // controls wrote to every card in the group on each onChange, with no count,
  // no confirmation and no way back. Snapshots each card's previous value so
  // the toast can offer a real undo.
  const applyBulkToCategory = useCallback(async (
    tasksInGroup: BingoTask[],
    patch: BulkPatch,
  ) => {
    const ids = tasksInGroup.map(t => t.id)
    if (ids.length === 0) return
    const next: BulkColumns = {}
    if (patch.hex !== undefined) {
      next.hex_code = patch.hex
      // "Color for all" brings every card back to the category colour.
      if (tasks.some(t => 'hex_custom' in t)) next.hex_custom = false
    }
    if (patch.points !== undefined) next.points = roundPoints(patch.points)
    // null = back to the board default
    if (patch.bonusFull !== undefined) next.bonus_full_minutes = patch.bonusFull
    if (patch.bonusTimer !== undefined) next.bonus_timer_minutes = patch.bonusTimer
    if (patch.tileIcon !== undefined) next.tile_icon = patch.tileIcon
    if (Object.keys(next).length === 0) return

    // Snapshot BEFORE the optimistic update, and only the fields being changed
    // - restoring a field we never touched could clobber a concurrent edit.
    const before = tasksInGroup.map(t => ({
      id: t.id,
      hex_code: t.hex_code,
      points: t.points ?? 0,
      bonus_full_minutes: t.bonus_full_minutes ?? null,
      bonus_timer_minutes: t.bonus_timer_minutes ?? null,
      tile_icon: t.tile_icon ?? null,
    }))

    const idSet = new Set(ids)
    setTasks(prev => prev.map(t => idSet.has(t.id) ? { ...t, ...next } : t))
    const { error } = await supabase.from('bingo_tasks').update(next).in('id', ids)
    if (error) { notify('Could not apply: ' + error.message, 'error'); return }

    notify(`Updated ${ids.length} card${ids.length === 1 ? '' : 's'}.`, 'ok', {
      label: 'Undo',
      run: async () => {
        // Cards in a group can have had different values, so restore by
        // distinct previous value rather than one blanket update.
        const buckets = new Map<string, { patch: BulkColumns; ids: string[] }>()
        for (const b of before) {
          const restore: BulkColumns = {}
          if (patch.hex !== undefined) restore.hex_code = b.hex_code
          if (patch.points !== undefined) restore.points = b.points
          if (patch.bonusFull !== undefined) restore.bonus_full_minutes = b.bonus_full_minutes
          if (patch.bonusTimer !== undefined) restore.bonus_timer_minutes = b.bonus_timer_minutes
          if (patch.tileIcon !== undefined) restore.tile_icon = b.tile_icon
          const key = JSON.stringify(restore)
          const bucket = buckets.get(key) ?? { patch: restore, ids: [] }
          bucket.ids.push(b.id)
          buckets.set(key, bucket)
        }
        for (const bucket of buckets.values()) {
          const bucketIds = new Set(bucket.ids)
          setTasks(prev => prev.map(t => bucketIds.has(t.id) ? { ...t, ...bucket.patch } : t))
          const { error: undoErr } = await supabase.from('bingo_tasks')
            .update(bucket.patch).in('id', bucket.ids)
          if (undoErr) { notify('Could not undo: ' + undoErr.message, 'error'); return }
        }
        notify(`Restored ${before.length} card${before.length === 1 ? '' : 's'}.`)
      },
    })
  }, [roundPoints, notify])

  // The icon a whole category falls back to when a card has none of its own.
  const categoryIconOf = (sectionId: string | null | undefined, name: string | null | undefined): string | null =>
    categories.find(c => c.section_id === sectionId && c.name === (name ?? '').trim())?.tile_icon ?? null
  const saveCategoryIcon = async (sectionId: string, name: string, key: string | null) => {
    const row = categories.find(c => c.section_id === sectionId && c.name === name)
    if (row) {
      setCategories(prev => prev.map(c => c.id === row.id ? { ...c, tile_icon: key } : c))
      const { error } = await supabase.from('bingo_categories').update({ tile_icon: key }).eq('id', row.id)
      if (error) {
        setCategories(prev => prev.map(c => c.id === row.id ? { ...c, tile_icon: row.tile_icon ?? null } : c))
        notify('Could not save the category icon: ' + error.message, 'error')
      }
      return
    }
    // A category that only exists as text on cards has no row yet: make one.
    const maxOrder = categories.filter(c => c.section_id === sectionId).reduce((m, c) => Math.max(m, c.sort_order), -1)
    const { data, error } = await supabase.from('bingo_categories')
      .insert({ section_id: sectionId, name, sort_order: maxOrder + 1, tile_icon: key }).select().single()
    if (error || !data) { notify('Could not save the category icon: ' + (error?.message ?? 'unknown'), 'error'); return }
    setCategories(prev => [...prev, data as BingoCategory])
  }

  // Board-tab versions of the edits above: for a card placed on this board they change this
  // board's own copy; anything else is a shared card and edits it directly.
  const applyBulkToBoardCards = async (placed: BingoTask[], patch: BulkPatch) => {
    try {
      const copies: BingoTask[] = []
      for (const t of placed) {
        const placementId = (t as PlacedCard).placementId
        copies.push({ ...t, id: placementId ? await ensureBoardCopy(placementId) : t.id })
      }
      await applyBulkToCategory(copies, patch)
      await fetchAll()
    } catch (err) {
      notify('Could not apply: ' + (err instanceof Error ? err.message : 'Unknown error'), 'error')
    }
  }
  const boardEditPlaced = async (pl: PlacedCard, patch: Partial<BingoTask>) => {
    try {
      const copyId = await ensureBoardCopy(pl.placementId)
      const { error } = await supabase.from('bingo_tasks').update(patch).eq('id', copyId)
      if (error) throw error
      await fetchAll()
    } catch (err) {
      notify('Could not save: ' + (err instanceof Error ? err.message : 'Unknown error'), 'error')
    }
  }
  const boardEdit = async (taskId: string, patch: Partial<BingoTask>, fallback: () => void | Promise<void>) => {
    const placement = gridTasks.find(p => p.id === taskId)
    if (!placement) { await fallback(); return }
    await boardEditPlaced(placement, patch)
  }
  const openPlacedCard = async (pl: PlacedCard, from: string) => {
    try {
      const copyId = await ensureBoardCopy(pl.placementId)
      await fetchAll()
      navigate(`/bingo-dash/admin/task/${copyId}?from=${from}&box=${pl.placementId}`)
    } catch (err) {
      notify('Could not open the card: ' + (err instanceof Error ? err.message : 'Unknown error'), 'error')
    }
  }
  const boardNavigate = async (path: string) => {
    const m = /^\/bingo-dash\/admin\/task\/([^?]+)\?from=board$/.exec(path)
    const placement = m ? gridTasks.find(p => p.id === m[1]) : undefined
    if (!placement) { navigate(path); return }
    await openPlacedCard(placement, 'board')
  }
  // Cards-tab versions: the owner on the Default board edits the shared card; everywhere else the board's own copy.
  const inBoardMode = (t: BingoTask) => !canEditLibrary || !!(t as Partial<PlacedCard>).placementId
  const libSaveCategory = (t: BingoTask, cat: string) => {
    const pl = placementOf(t)
    if (pl && inBoardMode(t)) return boardEditPlaced(pl, { category: cat.trim() })
    if (canChangeShared(t)) return saveCategoryInline(t.id, cat)
  }
  const libSetPoints = (t: BingoTask, pts: number) => {
    const pl = placementOf(t)
    if (pl && inBoardMode(t)) return boardEditPlaced(pl, { points: roundPoints(pts) })
    if (canChangeShared(t)) return setTaskPoints(t.id, pts)
  }
  const libQuickEdit = (t: BingoTask) => {
    const pl = placementOf(t)
    if (pl && inBoardMode(t)) openTileEdit(pl)
    else if (canChangeShared(t)) openTileEdit(t)
  }
  const libOpenCard = (t: BingoTask) => {
    const pl = placementOf(t)
    if (pl && (activeTab === 'board' || inBoardMode(t))) void openPlacedCard(pl, activeTab)
    else if (canChangeShared(t)) openCardForEdit(t.id, activeTab)
  }
  const boardSetTaskPoints = (taskId: string, pointsRaw: number) =>
    boardEdit(taskId, { points: roundPoints(pointsRaw) }, () => setTaskPoints(taskId, pointsRaw))
  const boardSaveCategoryInline = (taskId: string, categoryName: string) =>
    boardEdit(taskId, { category: categoryName.trim() }, () => saveCategoryInline(taskId, categoryName))

  const setTaskPoints = async (taskId: string, pointsRaw: number) => {
    const points = roundPoints(pointsRaw)
    setTasks(prev => prev.map(t => t.id === taskId ? { ...t, points } : t))
    await supabase.from('bingo_tasks').update({ points }).eq('id', taskId)
  }


  // ── Challenge actions ──────────────────────────────────────────────────────
  const createTask = async () => {
    if (!formTitle.trim() || !currentSectionId) return
    setFormSaving(true)
    try {
      // sort_order is kept high so new off-grid tasks don't collide with slot indices (0-24).
      const nextOrder = Math.max(25, scopedTasks.length + 25)
      // A new card takes its category's colour: the category header's
      // "color for all" is the one place colour is decided, so there is no
      // picker here. A category with no cards yet gets the default blue.
      const sibling = scopedTasks.find(t => t.section_id === currentSectionId && (t.category ?? '') === formCategory.trim() && t.hex_code)
      const hex = sibling?.hex_code ?? '#3B82F6'
      const colorName = sibling?.color?.trim() || formCategory.trim() || 'Blue'
      await supabase.from('bingo_tasks').insert({
        section_id: currentSectionId,
        owner_id: myOwnerValue,
        title: formTitle.trim(), color: colorName, hex_code: hex,
        category: formCategory.trim(), sort_order: nextOrder, points: formPoints,
        task_type: formTaskType,
        bonus_full_minutes: sibling?.bonus_full_minutes ?? null,
        bonus_timer_minutes: sibling?.bonus_timer_minutes ?? null,
      })
      setFormTitle(''); setFormCategory(''); setFormPoints(0)
      setFormTaskType('standard')
      setShowForm(false)
      await fetchAll()
    } catch (err) {
      notify('Could not create: ' + (err instanceof Error ? err.message : 'Unknown error'), 'error')
    } finally { setFormSaving(false) }
  }

  // Library "+ Add Challenge": insert a blank draft and open it in the full
  // card editor, so name / category / points / type / instructions are all
  // filled in on one page. The editor discards the row if it's abandoned.
  const createBlankTaskAndOpen = async () => {
    // Writes go to the compartment on screen, not the active board. Selecting
    // a compartment chip is an explicit statement of where you are working;
    // creating on a different board behind your back was indistinguishable
    // from the card never being created.
    if (!libraryWriteSectionId) { notify('Pick a board first, then add a challenge to it.', 'warn'); return }
    setFormSaving(true)
    try {
      const nextOrder = Math.max(25, scopedTasks.length + 25)
      const { data, error } = await supabase.from('bingo_tasks').insert({
        section_id: libraryWriteSectionId,
        owner_id: myOwnerValue,
        title: 'Untitled challenge', color: 'Blue', hex_code: '#3B82F6',
        category: '', sort_order: nextOrder, points: 0,
        task_type: 'standard',
      }).select('id').single()
      if (error || !data) throw error ?? new Error('No row returned')
      navigate(`/bingo-dash/admin/task/${data.id}?from=library&new=1`)
    } catch (err) {
      notify('Failed to create: ' + (err instanceof Error ? err.message : 'Unknown error'), 'error')
      setFormSaving(false)
    }
  }

  const deleteTask = async (id: string, title: string) => {
    if (!confirm(`Delete the card "${title}"?\n\nEvery team's progress on this card is deleted too. You cannot undo this.`)) return
    // Bundle membership first. bingo_bundle_items references bingo_tasks from
    // BOTH bundle_id and activity_id, and the live constraint does not cascade
    // (the schema file says it should — the database disagrees), so deleting
    // either a bundle tile or one of its activities was rejected outright.
    // Clearing the rows here is safe either way: they only record the
    // grouping, never the cards themselves.
    const { error: bundleErr } = await supabase.from('bingo_bundle_items')
      .delete().or(`bundle_id.eq.${id},activity_id.eq.${id}`)
    if (bundleErr) {
      notify(`Could not unlink "${title}" from its bundle: ${bundleErr.message}`, 'error')
      return
    }
    // .select() so we can tell a real delete from a silent no-op. Row-level
    // security rejects a forbidden DELETE by matching ZERO rows rather than
    // raising — so without this the card simply reappeared after the refetch
    // with nothing said, which is indistinguishable from a broken button.
    const { data, error } = await supabase.from('bingo_tasks').delete().eq('id', id).select('id')
    if (error) { notify(`Could not delete "${title}": ${error.message}`, 'error'); return }
    if (!data || data.length === 0) {
      notify(
        `"${title}" was not deleted — your account does not have permission to remove this card. ` +
        'Cards owned by the main account can only be deleted by it.',
        'error',
      )
      await fetchAll()
      return
    }
    notify(`Deleted "${title}".`)
    await fetchAll()
  }

  const deleteTeam = async (id: string, name: string) => {
    const teamSubs = photoSubmissions.filter(s => s.team_id === id)
    const team = teams.find(t => t.id === id)
    if (!confirm(
      `Delete team "${name}"?

Their scans${teamSubs.length > 0 ? ` and ${teamSubs.length} submitted photo${teamSubs.length === 1 ? '' : 's'}` : ''} will be removed for good.`
    )) return
    // Rows go with the team via ON DELETE CASCADE, but storage does not — the
    // image files have to be swept up here or they linger in the bucket with
    // nothing left pointing at them.
    const photoPaths = [
      ...teamSubs.map(s => extractStoragePath(s.photo_url)),
      team?.photo_url ? extractStoragePath(team.photo_url) : null,
    ].filter((p): p is string => !!p)

    setPhotoSubmissions(prev => prev.filter(s => s.team_id !== id))
    const { error } = await supabase.from('bingo_teams').delete().eq('id', id)
    if (error) { alert('Could not delete the team: ' + error.message); await fetchAll(); return }
    if (photoPaths.length > 0) await supabase.storage.from('media').remove(photoPaths)
    await fetchAll()
  }

  const resetTeamScore = async (id: string, name: string) => {
    if (!confirm(`Start "${name}" over from zero?\n\nTheir finished cards, photos and bonus points are cleared. The team, its players and password stay. You cannot undo this.`)) return
    const teamSubs = photoSubmissions.filter(s => s.team_id === id)
    const subIds = teamSubs.map(s => s.id)
    const photoPaths = teamSubs.map(s => extractStoragePath(s.photo_url)).filter((p): p is string => !!p)
    // Optimistic UI
    setScans(prev => prev.filter(s => s.team_id !== id))
    setPhotoSubmissions(prev => prev.filter(s => s.team_id !== id))
    setTeams(prev => prev.map(t => t.id === id ? { ...t, bonus_points: 0, bonus_breakdown: [] } : t))
    // Persist
    await Promise.all([
      supabase.from('bingo_scans').delete().eq('team_id', id),
      subIds.length > 0 ? supabase.from('bingo_photo_submissions').delete().in('id', subIds) : Promise.resolve({ error: null } as any),
      supabase.from('bingo_teams').update({ bonus_points: 0, bonus_breakdown: [] }).eq('id', id),
    ])
    if (photoPaths.length > 0) await supabase.storage.from('media').remove(photoPaths)
    await fetchAll()
  }

  // Cooperative games (PRD-004, AC-12): clear this team's game sessions and undo the
  // completion they gave, so the team can play again. Server-side admin check.
  const resetTeamGames = async (id: string, name: string) => {
    if (!confirm(`Let "${name}" play their team games again?\n\nGames they already finished will count as not finished.`)) return
    const { data, error } = await supabase.rpc('coop_reset_team', { p_team: id })
    if (error) { alert('Could not reset the games: ' + error.message); return }
    alert(data ? `Reset ${data} game${data === 1 ? '' : 's'}.` : 'This team has no games to reset.')
    await fetchAll()
  }

  // Delete every team on the CURRENT board, cascading their members, scans and
  // photo submissions (FK ON DELETE CASCADE) and cleaning up storage photos.
  // Strictly scoped to currentSectionId, so other boards are never touched.
  // Returns false if the delete failed. Callers handle the confirm + busy state.
  const wipeSectionTeams = async (): Promise<boolean> => {
    const sectionTeams = teams.filter(t => t.section_id === currentSectionId)
    const teamIds = sectionTeams.map(t => t.id)
    if (teamIds.length === 0) return true
    const sectionSubs = photoSubmissions.filter(s => teamIds.includes(s.team_id))
    const teamPhotoPaths = sectionTeams.map(t => t.photo_url ? extractStoragePath(t.photo_url) : null).filter((p): p is string => !!p)
    const subPhotoPaths = sectionSubs.map(s => extractStoragePath(s.photo_url)).filter((p): p is string => !!p)
    // Optimistic UI — remove the teams and everything tied to them.
    setScans(prev => prev.filter(s => !teamIds.includes(s.team_id)))
    setPhotoSubmissions(prev => prev.filter(s => !teamIds.includes(s.team_id)))
    setMembers(prev => prev.filter(m => !teamIds.includes(m.team_id)))
    setTeams(prev => prev.filter(t => !teamIds.includes(t.id)))
    // Support chat first: bingo_messages has no cascade from bingo_teams, so
    // a reset used to leave every team's conversation behind as orphans.
    // Deleted by board as well as by team to sweep up any strays.
    if (currentSectionId) {
      await supabase.from('bingo_messages').delete().or(`section_id.eq.${currentSectionId},team_id.in.(${teamIds.join(',')})`)
    }
    const { error } = await supabase.from('bingo_teams').delete().in('id', teamIds)
    if (error) { alert('Failed to remove teams: ' + error.message); await fetchAll(); return false }
    const allPhotoPaths = [...teamPhotoPaths, ...subPhotoPaths]
    if (allPhotoPaths.length > 0) await supabase.storage.from('media').remove(allPhotoPaths)
    return true
  }

  // ── Reset Game (whole board) — clears progress AND removes all teams ───────
  const resetGame = async () => {
    const section = sections.find(s => s.id === currentSectionId)
    const sectionTeams = teams.filter(t => t.section_id === currentSectionId)
    const sectionScans = scans.filter(s => sectionTeams.some(t => t.id === s.team_id))
    const sectionSubs = photoSubmissions.filter(s => sectionTeams.some(t => t.id === s.team_id))
    const sectionMembers = members.filter(m => sectionTeams.some(t => t.id === m.team_id))

    if (!confirm(
      `Reset game for "${section?.name ?? 'this board'}"?\n\n` +
      `This will permanently remove ALL ${sectionTeams.length} team${sectionTeams.length !== 1 ? 's' : ''} from this board, along with:\n` +
      `  • ${sectionMembers.length} player${sectionMembers.length !== 1 ? 's' : ''}\n` +
      `  • ${sectionScans.length} scan record${sectionScans.length !== 1 ? 's' : ''}\n` +
      `  • ${sectionSubs.length} photo submission${sectionSubs.length !== 1 ? 's' : ''}\n` +
      `  • all bonus points, photos and support-chat messages\n` +
      `  • the award slide setup (titles, colours, logo, place photos, QR codes, slide order)\n\n` +
      `Open briefing and award slides for this board go back to slide 1.\n` +
      `The board will be left with 0 teams. Other boards are NOT affected. This cannot be undone.`
    )) return

    setResettingGame(true)
    try {
      if (!(await wipeSectionTeams()) || !currentSectionId) return
      // The award slides go back to the built-in defaults for the next event.
      const { error } = await supabase.from('bingo_award_configs').delete().eq('section_id', currentSectionId)
      if (error) alert('Teams were removed, but the award slides could not be reset: ' + error.message)
      // The next game counts its schedules from its own Start press.
      await supabase.from('bingo_sections').update({ game_start_at: null }).eq('id', currentSectionId)
      await announceBoardReset(currentSectionId)
    } finally {
      setResettingGame(false)
    }
  }

  // ── Reset Teams (remove ALL groups from THIS board → "no team") ─────────────
  // Scoped strictly to currentSectionId, so other boards are never touched.
  const resetTeams = async () => {
    const section = sections.find(s => s.id === currentSectionId)
    const sectionTeams = teams.filter(t => t.section_id === currentSectionId)
    if (sectionTeams.length === 0) return
    const sectionMembers = members.filter(m => sectionTeams.some(t => t.id === m.team_id))

    if (!confirm(
      `Remove ALL ${sectionTeams.length} group${sectionTeams.length !== 1 ? 's' : ''} from "${section?.name ?? 'this board'}"?\n\n` +
      `This permanently deletes every group on this board, plus:\n` +
      `  • ${sectionMembers.length} player${sectionMembers.length !== 1 ? 's' : ''}\n` +
      `  • all their scans, photo submissions, bonus points, photos and support-chat messages\n\n` +
      `Other boards are NOT affected. This cannot be undone.`
    )) return

    setResettingTeams(true)
    try {
      await wipeSectionTeams()
    } finally {
      setResettingTeams(false)
    }
  }

  const removeMember = async (memberId: string, memberName: string, teamName: string) => {
    if (!confirm(`Take "${memberName}" out of the team "${teamName}"?\n\nTheir scans stay with the team.`)) return
    setMembers(prev => prev.filter(m => m.id !== memberId))
    const { error } = await supabase.from('bingo_members').delete().eq('id', memberId)
    if (error) { alert('Failed to remove player'); await fetchAll() }
  }

  const moveMember = async (memberId: string, newTeamId: string) => {
    setMembers(prev => prev.map(m => m.id === memberId ? { ...m, team_id: newTeamId } : m))
    const { error } = await supabase.from('bingo_members').update({ team_id: newTeamId }).eq('id', memberId)
    if (error) { alert(error.message?.includes('TEAM_FULL') ? 'That team is full for this role.' : 'Failed to move player'); await fetchAll() }
  }





  const toggleSubmissionSelected = (id: string) => {
    setSelectedSubmissionIds(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }

  const setAllSubmissionsSelected = (subs: BingoPhotoSubmission[], checked: boolean) => {
    setSelectedSubmissionIds(prev => {
      const next = new Set(prev)
      if (checked) subs.forEach(s => next.add(s.id))
      else subs.forEach(s => next.delete(s.id))
      return next
    })
  }

  const extractStoragePath = (publicUrl: string): string | null => {
    const match = publicUrl.match(/\/storage\/v1\/object\/public\/media\/(.+)$/)
    return match ? decodeURIComponent(match[1]) : null
  }



  const bulkDeleteSubmissions = async (subs: BingoPhotoSubmission[]) => {
    if (subs.length === 0) return
    if (!confirm(`Delete ${subs.length} submission${subs.length === 1 ? '' : 's'}?\n\nThe photos are deleted and those cards go back to not done for the teams. You cannot undo this.`)) return
    setBulkActioning(true)
    try {
      const ids = subs.map(s => s.id)
      setPhotoSubmissions(prev => prev.filter(s => !ids.includes(s.id)))
      const scansToUncomplete = subs.filter(s => s.status === 'approved' && s.scan_id).map(s => s.scan_id!)
      if (scansToUncomplete.length > 0) {
        await supabase.from('bingo_scans').update({ completed: false, completed_at: null }).in('id', scansToUncomplete)
        setScans(prev => prev.map(s => scansToUncomplete.includes(s.id) ? { ...s, completed: false } : s))
      }
      await supabase.from('bingo_photo_submissions').delete().in('id', ids)
      const paths = subs.map(s => extractStoragePath(s.photo_url)).filter((p): p is string => !!p)
      if (paths.length > 0) await supabase.storage.from('media').remove(paths)
    } finally {
      setBulkActioning(false)
    }
  }

  // A reviewer judges a Breakout set as one job: tick the photos that are
  // wrong, and everything else in the set is approved. Ticking nothing approves
  // the lot, which is the common case.
  const settleBundle = async (subs: BingoPhotoSubmission[]) => {
    const bad = subs.filter(x => selectedSubmissionIds.has(x.id))
    const good = subs.filter(x => !selectedSubmissionIds.has(x.id))
    if (bad.length > 0) {
      const reason = askRejectReason(bad.length)
      if (reason === undefined) return
      await bulkSetStatus(bad, 'rejected', reason)
    }
    if (good.length > 0) await bulkSetStatus(good, 'approved')
    setSelectedSubmissionIds(prev => {
      const next = new Set(prev)
      for (const x of subs) next.delete(x.id)
      return next
    })
  }

  // Rejecting asks why. The team reads the reason on their card, so a blank
  // rejection is allowed but discouraged; Cancel aborts the rejection.
  const askRejectReason = (count: number): string | null | undefined => {
    const reply = window.prompt(
      count > 1
        ? `Reason for rejecting these ${count} submissions? The teams will see it.`
        : 'Reason for rejecting? The team will see it so they can redo it right.',
      '')
    return reply === null ? undefined : reply.trim() || null
  }

  const bulkSetStatus = async (subs: BingoPhotoSubmission[], status: 'approved' | 'rejected' | 'pending', note?: string | null) => {
    if (subs.length === 0) return
    let review_note: string | null = null
    if (status === 'rejected') {
      const reason = note !== undefined ? note : askRejectReason(subs.length)
      if (reason === undefined) return // cancelled
      review_note = reason
    }
    setBulkActioning(true)
    try {
      // Optimistic UI
      const ids = subs.map(s => s.id)
      setPhotoSubmissions(prev => prev.map(s => ids.includes(s.id) ? { ...s, status, review_note } : s))
      await supabase.from('bingo_photo_submissions').update({ status, review_note }).in('id', ids)
      // Breakout Hunt rows point back at a puzzle: mirror the decision onto the
      // team's progress so the card can show "approved" or offer a retake.
      const breakout = status === 'pending' ? [] : subs.filter(s => s.puzzle_id)
      if (breakout.length > 0) {
        await Promise.all(breakout.map(s =>
          supabase.from('bingo_breakout_progress')
            .update({ review_status: status })
            .eq('team_id', s.team_id).eq('puzzle_id', s.puzzle_id!)))
      }
      // Cascade to scans:
      // - approve → mark scans completed
      // - reject  → if any of these were previously approved, un-complete the scan
      // Only once the card's compulsory inputs are all satisfied: a card
      // asking for a clip AND an answer is not finished by the clip alone.
      const scansToComplete: string[] = []
      if (status === 'approved') {
        for (const sub of subs) {
          if (!sub.scan_id) continue
          const task = tasks.find(t => t.id === sub.task_id)
          const inputs = effectiveInputs(task?.task_type, task?.completion_inputs)
          if (!usesInputs(inputs)) { scansToComplete.push(sub.scan_id); continue }
          const mine = photoSubmissions.filter(x => x.team_id === sub.team_id && x.task_id === sub.task_id)
          const approved = mine.filter(x => x.status === 'approved' || ids.includes(x.id))
          const scan = scans.find(x => x.id === sub.scan_id)
          const done = {
            photo: approved.some(x => (x.media_type ?? 'image') === 'image'),
            video: approved.some(x => x.media_type === 'video'),
            link: approved.some(x => x.media_type === 'link'),
            versus: approved.some(x => x.media_type === 'versus'),
            // Typed answer: matched on the phone, or free text approved here.
            answer: (scan?.answer_ok ?? false) || approved.some(x => x.media_type === 'text'),
          }
          if (isComplete(inputs, done)) scansToComplete.push(sub.scan_id)
        }
      }
      const scansToUncomplete = subs.filter(s => s.scan_id && status !== 'approved' && s.status === 'approved').map(s => s.scan_id!)
      // The clock stops when the group SENT the proof, not when the admin got
      // round to approving it (never before the card was opened).
      for (const id of scansToComplete) {
        const scan = scans.find(x => x.id === id)
        const sent = subs.filter(x => x.scan_id === id).map(x => x.created_at).sort().pop()
        const at = new Date(Math.max(new Date(sent ?? Date.now()).getTime(), scan ? new Date(scan.scanned_at).getTime() : 0)).toISOString()
        await supabase.from('bingo_scans').update({ completed: true, completed_at: at }).eq('id', id)
        setScans(prev => prev.map(s => s.id === id ? { ...s, completed: true, completed_at: at } : s))
      }
      if (scansToUncomplete.length > 0) {
        // Un-completing also drops any edited time: the card is open again.
        await supabase.from('bingo_scans').update({ completed: false, completed_at: null, time_override_seconds: null }).in('id', scansToUncomplete)
        setScans(prev => prev.map(s => scansToUncomplete.includes(s.id) ? { ...s, completed: false, completed_at: null, time_override_seconds: null } : s))
      }
    } finally {
      setBulkActioning(false)
    }
  }

  // Put a decided submission back to pending (the card re-opens if it had finished).
  const undoSubmission = async (sub: BingoPhotoSubmission) => {
    const was = sub.status
    await bulkSetStatus([sub], 'pending')
    const task = tasks.find(t => t.id === sub.task_id)
    const team = teams.find(t => t.id === sub.team_id)
    await logAdjustment({
      section_id: team?.section_id ?? '', team_id: sub.team_id, task_id: sub.task_id,
      kind: was === 'approved' ? 'undo_approval' : 'undo_rejection',
      detail: `${team?.name ?? 'Group'}: ${task?.title ?? 'card'} is back to pending review`, reason: null,
    })
  }

  const [downloadingZip, setDownloadingZip] = useState(false)
  const downloadSubmissionsZip = async (subs: BingoPhotoSubmission[]) => {
    if (subs.length === 0) return
    setDownloadingZip(true)
    try {
      const zip = new JSZip()
      const usedNames = new Map<string, number>()
      const results = await Promise.all(subs.map(async (sub) => {
        try {
          const res = await fetch(sub.photo_url)
          if (!res.ok) return { ok: false as const, sub }
          const blob = await res.blob()
          const team = teams.find(t => t.id === sub.team_id)
          const task = tasks.find(t => t.id === sub.task_id)
          const groupPart = sanitizeForFilename(team?.name ?? 'unknown-group')
          const stationPart = sanitizeForFilename(task?.title ?? 'unknown-station')
          const ext = extFromUrl(sub.photo_url)
          const base = `${groupPart}__${stationPart}`
          const count = (usedNames.get(base) ?? 0) + 1
          usedNames.set(base, count)
          const name = count === 1 ? `${base}.${ext}` : `${base}_${count}.${ext}`
          return { ok: true as const, name, blob, status: sub.status }
        } catch {
          return { ok: false as const, sub }
        }
      }))
      const failed: BingoPhotoSubmission[] = []
      for (const r of results) {
        if (r.ok) {
          // Group by status into subfolders for easier review.
          zip.folder(r.status)?.file(r.name, r.blob)
        } else {
          failed.push(r.sub)
        }
      }
      if (zip.files && Object.keys(zip.files).length === 0) {
        alert('Could not download any images. Check your network and try again.')
        return
      }
      const out = await zip.generateAsync({ type: 'blob' })
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
      const a = document.createElement('a')
      a.href = URL.createObjectURL(out)
      a.download = `bingo-submissions_${stamp}.zip`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(a.href)
      if (failed.length > 0) {
        alert(`Downloaded ${results.length - failed.length} image(s). ${failed.length} failed to fetch.`)
      }
    } finally {
      setDownloadingZip(false)
    }
  }

  const updateTeam = async (id: string, updates: Partial<BingoTeam>) => {
    setTeams(prev => prev.map(t => t.id === id ? { ...t, ...updates } : t))
    await supabase.from('bingo_teams').update(updates).eq('id', id)
  }

  // Open the bonus-points breakdown popup for a team. Seed the draft from its
  // saved breakdown; if the team has a legacy total with no breakdown, start it
  // as a single "Bonus" row so the number isn't silently lost.
  const openBonusModal = (team: BingoTeam, mode: 'add' | 'deduct' = 'add') => {
    const saved = team.bonus_breakdown ?? []
    let rows: BonusDraftRow[] = []
    if (saved.length > 0) rows = saved.map(i => ({ ...i, deduct: i.points < 0 }))
    else if ((team.bonus_points ?? 0) !== 0) rows = [{ label: 'Bonus', points: team.bonus_points, deduct: team.bonus_points < 0 }]
    // "Deduct" is the same sheet, opened with a fresh minus row ready to fill.
    if (mode === 'deduct') rows = [...rows, { label: '', points: 0, deduct: true }]
    setBonusDraft(rows)
    setBonusTeam(team)
  }

  // Persist the draft: bonus_points stays the authoritative total (sum of rows).
  // Blank-label rows are dropped so leftover empties don't clutter the total.
  const saveBonus = async () => {
    if (!bonusTeam) return
    const cleaned: BonusItem[] = bonusDraft
      .map(i => ({ label: i.label.trim(), points: Number.isFinite(i.points) ? i.points : 0 }))
      .filter(i => i.label !== '' || i.points !== 0)
    const total = cleaned.reduce((sum, i) => sum + i.points, 0)
    setBonusSaving(true)
    try {
      await updateTeam(bonusTeam.id, { bonus_breakdown: cleaned, bonus_points: total })
      setBonusTeam(null)
    } finally {
      setBonusSaving(false)
    }
  }

  const openBulkBonus = () => {
    setBulkBonusTitle('')
    setBulkBonusDraft({})
    setBulkBonusOpen(true)
  }

  // Add one "<title>: ±n" line to the breakdown of every group given an amount,
  // so it shows in that group's own Bonus popup like a line typed there.
  // Groups left at 0 are untouched.
  const saveBulkBonus = async () => {
    const label = bulkBonusTitle.trim() || 'Bonus'
    const changes = scopedTeams.flatMap(team => {
      // A group is changed once its amount has been typed in, even if that
      // amount is 0; groups never touched are left alone.
      const d = bulkBonusDraft[team.id]
      if (!d) return []
      const saved = team.bonus_breakdown ?? []
      // Same legacy rule as openBonusModal: a bare total becomes a "Bonus" line.
      const base: BonusItem[] = saved.length > 0 ? saved
        : (team.bonus_points ?? 0) !== 0 ? [{ label: 'Bonus', points: team.bonus_points }] : []
      const bonus_breakdown = [...base, { label, points: d.deduct && d.points ? -d.points : d.points }]
      return [{ id: team.id, bonus_breakdown, bonus_points: bonus_breakdown.reduce((sum, i) => sum + i.points, 0) }]
    })
    if (changes.length === 0) { setBulkBonusOpen(false); return }
    setBulkBonusSaving(true)
    try {
      setTeams(prev => prev.map(t => {
        const c = changes.find(x => x.id === t.id)
        return c ? { ...t, bonus_breakdown: c.bonus_breakdown, bonus_points: c.bonus_points } : t
      }))
      const results = await Promise.all(changes.map(c =>
        supabase.from('bingo_teams').update({ bonus_breakdown: c.bonus_breakdown, bonus_points: c.bonus_points }).eq('id', c.id)))
      const failed = results.filter(r => r.error).length
      if (failed > 0) { alert(`${failed} of ${changes.length} groups could not be saved. Please check and try again.`); await fetchAll() }
      else setBulkBonusOpen(false)
    } finally {
      setBulkBonusSaving(false)
    }
  }

  const uploadTeamPhoto = async (teamId: string, file: File) => {
    if (file.size > 5 * 1024 * 1024) { alert(`${file.name} too large (max 5 MB).`); return }
    if (!file.type.startsWith('image/')) { alert('Please choose an image file.'); return }
    setUploadingTeamPhoto(teamId)
    try {
      const ext = file.name.split('.').pop() || 'jpg'
      const fileName = `${teamId}-${Date.now()}.${ext}`
      const path = `bingo-media/team-photos/${fileName}`
      const { error } = await supabase.storage.from('media').upload(path, file, { upsert: false })
      if (error) { alert(`Upload failed: ${error.message}`); return }
      const { data: urlData } = supabase.storage.from('media').getPublicUrl(path)
      await updateTeam(teamId, { photo_url: urlData.publicUrl })
    } finally {
      setUploadingTeamPhoto(null)
    }
  }

  const removeTeamPhoto = async (teamId: string) => {
    if (!confirm('Delete this team\u2019s photo? You cannot undo this.')) return
    await updateTeam(teamId, { photo_url: null })
  }

  const moveTeamToSection = async (id: string, newSectionId: string) => {
    const team = teams.find(t => t.id === id)
    if (!team || team.section_id === newSectionId) return
    const newName = sections.find(s => s.id === newSectionId)?.name ?? 'the new section'
    // Team scans reference tasks in the old section, so progress will read as 0
    // in the new section until they scan those tasks. Make that explicit.
    if (!confirm(`Move the team "${team.name}" to the board "${newName}"?\n\nTheir finished cards on this board will not carry over.`)) return
    await updateTeam(id, { section_id: newSectionId })
  }

  const createGroup = async (sectionId: string) => {
    const name = newGroupName.trim()
    const pwd = newGroupPassword.replace(/\D/g, '').slice(0, 4)
    if (!name) return
    if (!/^\d{4}$/.test(pwd)) { alert('Password must be exactly 4 digits.'); return }
    if (teams.some(t => t.section_id === sectionId && t.name.toLowerCase() === name.toLowerCase())) {
      alert(`Group "${name}" already exists in this compartment.`)
      return
    }
    const { data, error } = await supabase
      .from('bingo_teams')
      .insert({ name, password: pwd, section_id: sectionId })
      .select()
      .single()
    if (error || !data) { alert('Failed to create group'); return }
    setTeams(prev => [...prev, data])
    setNewGroupName('')
    setNewGroupPassword('')
  }

  const bulkCreateGroups = async (sectionId: string, count: number) => {
    const existing = teams.filter(t => t.section_id === sectionId)
    const rows = Array.from({ length: count }, (_, i) => {
      const num = existing.length + i + 1
      const name = `Group ${num}`
      const password = String(1000 + Math.floor(Math.random() * 9000)).padStart(4, '0')
      return { name, password, section_id: sectionId }
    }).filter(r => !teams.some(t => t.section_id === sectionId && t.name.toLowerCase() === r.name.toLowerCase()))
    if (rows.length === 0) { alert('All group names already exist.'); return }
    const { data, error } = await supabase.from('bingo_teams').insert(rows).select()
    if (error || !data) { alert('Failed to bulk create groups'); return }
    setTeams(prev => [...prev, ...data])
  }

  const copyLink = (taskId: string) => {
    navigator.clipboard.writeText(`${window.location.origin}/bingo-dash/task/${taskId}`)
    setCopiedId(taskId)
    setTimeout(() => setCopiedId(null), 1500)
  }


  // Full card actions behind a three-dot menu: Edit, QR, Copy, Move, Delete.
  // Callers must only render this for cards the tenant can write — see the
  // Complete Library call site, where a sub-account is shown Add-to-board
  // alone for the owner's house cards.
  const renderCardMenu = (task: BingoTask) => (
    <div className="flex-shrink-0">
      <button
        onClick={e => {
          if (cardMenuId === task.id) { setCardMenuId(null); return }
          // The card clips its own overflow, so the panel is positioned
          // fixed against the button's viewport rect instead of absolutely.
          cardMenuBtnRef.current = e.currentTarget as HTMLElement
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
          const openUp = r.bottom + 280 > window.innerHeight
          setCardMenuPos({
            top: openUp ? Math.max(8, r.top - 280) : r.bottom + 6,
            right: Math.max(8, window.innerWidth - r.right),
          })
          setCardMenuId(task.id)
        }}
        aria-haspopup="menu"
        aria-expanded={cardMenuId === task.id}
        title="More actions"
        className="px-2.5 py-1.5 a-chip-btn rounded-lg text-xs font-black transition-colors"
      >
        ⋯
      </button>
      {cardMenuId === task.id && cardMenuPos && (
        <>
          <div className="fixed inset-0 z-[60]" onClick={() => setCardMenuId(null)} />
          <div
            role="menu"
            className="fixed z-[61] w-44 rounded-xl border a-border p-1.5 flex flex-col gap-0.5"
            style={{ top: cardMenuPos.top, right: cardMenuPos.right, background: 'var(--a-surface)', boxShadow: 'var(--a-shadow-1)' }}
          >
            <div hidden={!canChangeShared(task)} className="flex items-center gap-1 px-2 py-1.5">
              <span className="text-[10px] font-black uppercase tracking-wider a-text-3 mr-1">Light</span>
              <button onClick={() => { setLed(task.id, null); setCardMenuId(null) }}
                title="Off" aria-label="Light off"
                className="w-4 h-4 rounded-full border a-border" />
              {LED_KEYS.map(k => (
                <button key={k} onClick={() => { setLed(task.id, k); setCardMenuId(null) }}
                  title={k} aria-label={k} className="w-4 h-4 rounded-full"
                  style={{ background: LED_HEX[k],
                           outline: task.led === k ? '2px solid var(--a-text)' : 'none',
                           outlineOffset: 1 }} />
              ))}
            </div>
            <button role="menuitem" hidden={!canEditTask(task)} onClick={() => { setCardMenuId(null); libOpenCard(task) }}
              className="text-left px-2 py-1.5 rounded-lg text-xs font-bold a-text hover:a-surface-2">✎ Edit</button>
            <button role="menuitem" onClick={() => { setCardMenuId(null); setQrTask(task) }}
              className="text-left px-2 py-1.5 rounded-lg text-xs font-bold a-text hover:a-surface-2">▦ QR code</button>
            <button role="menuitem" onClick={() => copyLink(task.id)}
              className="text-left px-2 py-1.5 rounded-lg text-xs font-bold a-text hover:a-surface-2">
              {copiedId === task.id ? '✓ Link copied' : '🔗 Copy link'}
            </button>
            <button role="menuitem" onClick={() => { setCardMenuId(null); duplicateTask(task) }}
              className="text-left px-2 py-1.5 rounded-lg text-xs font-bold a-text hover:a-surface-2">⎘ Duplicate</button>
            <button role="menuitem" hidden={!canEditTask(task)} onClick={() => { setCardMenuId(null); libQuickEdit(task) }}
              className="text-left px-2 py-1.5 rounded-lg text-xs font-bold a-text hover:a-surface-2">✐ Quick edit</button>
            <button role="menuitem" hidden={!canChangeShared(task)} onClick={() => { setCardMenuId(null); deleteTask(task.id, task.title) }}
              className="text-left px-2 py-1.5 rounded-lg text-xs font-bold text-red-400 hover:a-surface-2">🗑 Delete</button>
          </div>
        </>
      )}
    </div>
  )

  if (loading) {
    return (
      <div className="min-h-screen a-surface-2 flex items-center justify-center">
        <p className="a-text-2">Loading...</p>
      </div>
    )
  }

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div className="min-h-screen a-bg flex" onDragEnd={onDragEnd}>
      {/* Fixed navigation. Every destination sits in the same place at every
          moment — the tab strip it replaces moved around depending on which
          board was selected, which is what made this hard to learn. */}
      <AdminSidebar
        view={activeTab}
        onView={setActiveTab}
        email={account?.email}
        isOwner={isOwner}
        onSignOut={signOut}
        pending={photoSubmissions.filter(x => x.status === 'pending').length}
        open={navOpen}
        onClose={() => setNavOpen(false)}
        downloadOnly={!!account?.download_only}
        progressSectionId={currentBoard?.id ?? currentSectionId}
      />
      <div className="flex-1 min-w-0 overflow-x-clip">
      {/* Header */}
      <header className="sticky top-0 z-40 border-b a-border a-surface shadow-sm">
        {/* No overflow-hidden here: the Open/Manage/account dropdowns are
            absolutely positioned inside this row, and clipping the row clips
            them shut. Overflow is prevented by the parts that can actually
            grow instead — the title truncates, the action labels wait for
            `lg`, and long menu labels are capped. */}
        <div className="max-w-6xl mx-auto px-3 sm:px-6 py-3 sm:py-4 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            {/* Phone only: opens the navigation drawer. */}
            <button
              onClick={() => setNavOpen(true)}
              className="lg:hidden w-9 h-9 flex items-center justify-center rounded-lg a-text-2 hover:a-surface-2 transition-colors flex-shrink-0"
              aria-label="Open menu"
            >
              <span className="block w-4 space-y-1"><span className="block h-0.5 bg-current rounded" /><span className="block h-0.5 bg-current rounded" /><span className="block h-0.5 bg-current rounded" /></span>
            </button>
            <button onClick={() => navigate('/')} className="a-text-3 hover:a-text-2 transition-colors hidden sm:block">←</button>
            <div className="min-w-0">
              <h1 className="text-base sm:text-xl font-black a-text tracking-tight truncate">Bingo Dash <span className="text-teal-500">Admin</span></h1>
              <p className="text-[10px] a-text-3 uppercase tracking-widest font-bold hidden sm:block truncate">Control Hub</p>
            </div>
          </div>
          <div className="flex items-center gap-1 sm:gap-1.5 flex-shrink-0 min-w-0">
            {/* Counts stay visible — they are the quickest sanity check that
                the right board is selected before you start a game. */}
            <div className="hidden xl:flex items-center gap-2.5 px-3 py-1.5 rounded-xl a-surface-2 border a-border mr-2">
              <span className="text-sm font-black text-teal-600">{scopedTasks.length}</span>
              <span className="text-[10px] a-text-3 uppercase tracking-wider">cards</span>
              <span className="w-px h-3.5 a-surface/10" />
              <span className="text-sm font-black text-emerald-300">{scopedTeams.length}</span>
              <span className="text-[10px] a-text-3 uppercase tracking-wider">teams</span>
            </div>

            {/* The one thing handed to a room full of people — kept as a
                real button, not buried in a menu. */}
            <button
              onClick={() => { setShowJoinLink(true); setJoinLinkCopied(false); setJoinLinkTab('player') }}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-black text-gray-950 bg-emerald-400 hover:bg-emerald-300 active:scale-95 transition-all shadow-lg shadow-emerald-500/20"
            >
              <span className="text-base leading-none">📱</span>
              <span className="hidden lg:inline">Join Link</span>
            </button>

            <Menu label="Open" icon="🖥">
              <MenuItem icon="🎯" label="Player view" hint="What participants see"
                href={playerViewPath} />
              <MenuItem icon="📺" label="Scoreboard" hint="Projector display"
                href={currentBoard ? `/bingo-dash/projector/${currentBoard.slug}` : '/bingo-dash/projector'} />
              {currentBoard && <MenuItem icon="📍" label="Live location" hint="Projector map"
                onClick={() => window.open(`/bingo-dash/location/${currentBoard.id}`, '_blank', 'noopener,noreferrer')} />}
              <MenuItem icon="🎬" label="Event slides" hint="Briefing, groupings, awards"
                to="/bingo-dash/slides" />
            </Menu>

            <Menu label="Manage" icon="⚙️">
              <MenuItem icon="👥" label="Teams" hint="Rosters and scores"
                onClick={() => setActiveTab('teams')} />
              <MenuItem icon="🃏" label="Card library" hint="All your challenges"
                onClick={() => setActiveTab('library')} />
              <MenuItem icon="✅" label="Approvals" hint="Photos, videos, links, answers"
                onClick={() => setActiveTab('submissions')} />
              <MenuDivider />
              {!isOwner && !account?.facilitator_host && (
                <MenuItem icon="🤝" label="My crew" hint="Invite helpers to your event"
                  to="/bingo-dash/crew" />
              )}
              {isOwner && <MenuItem icon="🤝" label="Crew passes" hint="Bring co-trainers in" to="/bingo-dash/crew" />}
              <MenuItem icon="🔗" label="Shared events" hint="Run a day with another trainer"
                to="/bingo-dash/events" />
              {isOwner && (
                <>
                  <MenuDivider />
                  <MenuItem icon="🔑" label="Accounts" hint="Approvals, plans and limits"
                    to="/bingo-dash/accounts" />
                </>
              )}
            </Menu>

            <Menu label={account?.email?.split('@')[0] ?? 'Account'} icon="👤">
              <div className="px-4 py-3 border-b border-white/8">
                <p className="text-[10px] uppercase tracking-widest a-text-3">Signed in as</p>
                <p className="text-sm font-bold a-text truncate">{account?.email}</p>
                {isOwner && <span className="inline-block mt-1.5 px-2 py-0.5 rounded-full bg-teal-500/20 text-teal-600 text-[10px] font-black uppercase">Owner</span>}
              </div>
              <MenuItem icon="🏢" label="My account" hint="Company, plan and usage" to="/bingo-dash/account" />
              <MenuDivider />
              <MenuItem icon="🚪" label="Sign out" onClick={signOut} />
            </Menu>
          </div>
        </div>

        {/* ── Board tab bar ─────────────────────────────────────────────────── */}
        <div className="max-w-6xl mx-auto px-3 sm:px-6 py-2.5 flex flex-wrap sm:flex-nowrap items-center gap-1.5 sm:overflow-x-auto border-t a-border">
          <span className="text-[9px] font-black a-text-3 uppercase tracking-widest mr-2 flex-shrink-0 w-full sm:w-auto">Boards</span>
          {myBoards.map(s => {
            const isActive = currentSectionId === s.id
            const isLive = activeBoardPointer === s.id || s.game_started
            return (
              <button
                key={s.id}
                onClick={() => setCurrentSectionId(s.id)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-bold transition-all flex-shrink-0 ${
                  isActive
                    ? 'bg-teal-600 a-text shadow-lg shadow-teal-100/50'
                    : 'a-text-2 hover:a-text hover:a-surface/10 border a-border'
                }`}
              >
                {s.name}
                {isLive && (
                  <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${isActive ? 'bg-green-300' : 'bg-green-500'}`} />
                )}
              </button>
            )
          })}
          {showInlineBoardCreate ? (
            <input
              autoFocus
              value={inlineBoardName}
              onChange={e => setInlineBoardName(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') { createSection(inlineBoardName); setShowInlineBoardCreate(false) }
                if (e.key === 'Escape') { setShowInlineBoardCreate(false); setInlineBoardName('') }
              }}
              onBlur={() => { if (!inlineBoardName.trim()) setShowInlineBoardCreate(false) }}
              placeholder="Board name…"
              className="px-2.5 py-1.5 text-sm border border-teal-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-500 w-40 flex-shrink-0 a-surface a-text placeholder-gray-600"
            />
          ) : (
            <button
              onClick={() => setShowInlineBoardCreate(true)}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-sm a-text-3 hover:a-text-2 hover:a-surface-2 transition-colors flex-shrink-0 border border-dashed a-border"
            >
              + New Board
            </button>
          )}
          <div className="ml-auto flex items-center gap-2 flex-shrink-0 max-sm:w-full max-sm:justify-end max-sm:pt-1">
            {currentSectionId && activeBoardPointer === currentSectionId ? (
              <span className="text-xs font-bold text-green-400 flex items-center gap-1.5 px-2.5 py-1.5 bg-green-950/50 border border-green-800 rounded-lg">
                <span className="w-1.5 h-1.5 rounded-full bg-green-400 inline-block animate-pulse" /> Live
              </span>
            ) : (
              <button
                onClick={() => currentSectionId && setActiveSection(currentSectionId)}
                disabled={!currentSectionId}
                className="px-2.5 py-1.5 rounded-lg text-xs font-bold text-green-400 border border-green-800 hover:bg-green-950/50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                title="Make this board the one players see at /bingo-dash"
              >
                Set live
              </button>
            )}
            <button
              onClick={() => setShowSectionManager(true)}
              className="px-2.5 py-1.5 rounded-lg text-xs font-bold a-text-3 hover:a-text-2 hover:a-surface-2 transition-colors"
              title="Rename or delete boards"
            >
              Manage
            </button>
          </div>
        </div>
      </header>

      <main className="a-touch max-w-6xl mx-auto px-3 sm:px-6 py-5 sm:py-8 flex flex-col gap-8 sm:gap-10">

        {activeTab === 'board' && <>

        {/* ── Game Access (per-section) ─────────────────────────────────── */}
        <section>
          <h2 className="text-xl font-bold a-text mb-2">Game Access</h2>
          <p className="text-xs a-text-3 mb-3">
            Control which games are live. Each section is independent — you can run multiple games simultaneously.
          </p>
          {(() => {
            const currentSection = sections.find(s => s.id === currentSectionId)
            const isStarted = currentSection?.game_started ?? false
            return (
              <div className={`flex flex-wrap items-center justify-between gap-4 rounded-2xl px-4 sm:px-6 py-4 sm:py-5 ${isStarted ? 'a-ok-panel border' : 'bg-gray-800/60 border a-border'}`}>
                <div>
                  <p className={`text-lg font-black ${isStarted ? 'a-ok-text' : 'a-text-2'}`}>
                    {isStarted ? '● Game is LIVE' : '■ Game is Locked'}
                  </p>
                  <p className="text-xs a-text-3 mt-0.5">
                    {isStarted
                      ? `Participants in "${currentSection?.name}" can access the board and complete challenges.`
                      : `Participants in "${currentSection?.name}" see a waiting screen.`}
                  </p>
                </div>
                <div className="flex items-center gap-3 flex-shrink-0">
                  <button
                    onClick={() => currentSectionId && toggleSectionGameStarted(currentSectionId, !isStarted)}
                    disabled={!currentSectionId}
                    className={`px-6 py-3 rounded-xl font-black text-sm transition-all disabled:opacity-40 ${
                      isStarted
                        ? 'bg-red-600 text-white hover:bg-red-700'
                        : 'bg-green-600 text-white hover:bg-green-700'
                    }`}
                  >
                    {isStarted ? 'Lock Game' : 'Start Game'}
                  </button>
                  <button
                    onClick={resetGame}
                    disabled={resettingGame}
                    className="px-5 py-3 rounded-xl font-black text-sm transition-all border border-red-500/40 a-danger-btn disabled:opacity-50 disabled:cursor-not-allowed"
                    title="Remove all teams from this board and clear their scans, submissions and points (this board only)"
                  >
                    {resettingGame ? 'Resetting…' : '↺ Reset Game'}
                  </button>
                </div>
              </div>
            )
          })()}
        </section>

        {/* ── Timer ────────────────────────────────────────────────────────── */}
        <section>
          <h2 className="text-xl font-bold a-text mb-4">Timer</h2>
          <div className="a-surface rounded-2xl p-6">
            <div className="text-center mb-5">
              <div
                className="font-mono font-black tracking-wider tabular-nums leading-none"
                style={{
                  fontSize: 'clamp(3.5rem, 10vw, 6rem)',
                  color: isTimerRunning
                    ? (currentBoard?.timer_end_at && (new Date(currentBoard.timer_end_at).getTime() - Date.now()) < 120_000 ? 'var(--a-danger)' : 'var(--a-ok)')
                    : 'var(--a-text)',
                }}
              >
                {timerDisplay}
              </div>
              <div className={`text-sm font-bold mt-2 tracking-wider uppercase ${isTimerRunning ? 'a-ok-text' : 'a-text-3'}`}>
                {isTimerRunning ? '● Running' : (currentBoard?.timer_seconds ?? 0) > 0 ? '■ Paused / Stopped' : '■ Not set'}
              </div>
            </div>

            <div className="flex gap-2 justify-center mb-5">
              {!isTimerRunning ? (
                <button onClick={startTimer} disabled={!currentBoard?.timer_seconds || timerSaving}
                  className="px-7 py-2.5 bg-green-500 a-text rounded-xl font-bold hover:bg-green-400 disabled:opacity-40 transition-colors">
                  ▶ Start
                </button>
              ) : (
                <button onClick={pauseTimer} disabled={timerSaving}
                  className="px-7 py-2.5 bg-yellow-500 a-text rounded-xl font-bold hover:bg-yellow-400 transition-colors">
                  ❚❚ Pause
                </button>
              )}
              <button onClick={resetTimer} disabled={timerSaving}
                className="px-7 py-2.5 a-surface/10 a-text rounded-xl font-bold hover:a-surface/20 transition-colors">
                ↺ Reset
              </button>
            </div>

            {(currentBoard?.card_pauses ?? []).some(p => p.end === null) && (
              <p className="mb-4 text-center text-xs font-bold a-live">❄ Card timers are frozen — they carry on when the game runs again.</p>
            )}

            <div className="flex items-center gap-2 justify-center flex-wrap">
              {([-10, -5, -1] as const).map(d => (
                <button key={d} onClick={() => adjustTimer(d)} disabled={timerSaving}
                  className="px-3 py-2 a-surface/10 a-text rounded-lg text-sm font-bold hover:a-surface/20 transition-colors disabled:opacity-40 tabular-nums">
                  {d}m
                </button>
              ))}
              <div className="flex items-center gap-1 a-surface/10 rounded-lg px-2 py-1.5 mx-1">
                <input
                  type="number"
                  value={timerMinutesInput}
                  onChange={e => setTimerMinutesInput(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && setTimerFromInput()}
                  placeholder="min"
                  className="w-14 bg-transparent a-text text-sm font-bold text-center focus:outline-none placeholder-white/30 tabular-nums"
                  min={0}
                />
                <button onClick={setTimerFromInput} disabled={!timerMinutesInput.trim() || timerSaving}
                  className="a-text-2 hover:a-text text-xs font-bold transition-colors disabled:opacity-30 pl-1 border-l border-white/20">
                  Set
                </button>
              </div>
              {([1, 5, 10] as const).map(d => (
                <button key={d} onClick={() => adjustTimer(d)} disabled={timerSaving}
                  className="px-3 py-2 a-surface/10 a-text rounded-lg text-sm font-bold hover:a-surface/20 transition-colors disabled:opacity-40 tabular-nums">
                  +{d}m
                </button>
              ))}
            </div>

            {/* ── Time's-Up Alarm (shown to players when timer hits 0) ───── */}
            <div className="mt-6 pt-5 border-t a-border">
              <div className="flex items-center justify-between gap-3 mb-3">
                <div>
                  <h3 className="text-sm font-bold a-text uppercase tracking-wider">Time's-Up Alarm</h3>
                  <p className="text-xs a-text-3 mt-0.5">Shown full-screen to all players when the timer reaches 0. Press <span className="font-bold">Reset</span> above to clear it.</p>
                </div>
                {currentBoard?.timer_end_at && new Date(currentBoard.timer_end_at).getTime() <= Date.now() && (
                  <span className="shrink-0 px-2.5 py-1 rounded-md text-[10px] font-black uppercase tracking-wider bg-red-500/20 text-red-300 border border-red-500/40 animate-pulse">● Alarm live</span>
                )}
              </div>

              <label className="block text-xs font-bold a-text-2 uppercase tracking-wider mb-1">Message</label>
              <textarea
                value={currentBoard?.time_up_message ?? ''}
                onChange={e => setSections(prev => prev.map(s => s.id === currentSectionId ? { ...s, time_up_message: e.target.value } : s))}
                placeholder="Time's up! Please return to the meeting point."
                rows={3}
                className="w-full px-4 py-2.5 rounded-lg border a-border a-bg a-text placeholder-gray-600 text-sm font-medium focus:outline-none focus:border-teal-500 resize-none"
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
                <div>
                  <label className="block text-xs font-bold a-text-2 uppercase tracking-wider mb-1">Location label</label>
                  <input
                    type="text"
                    value={currentBoard?.time_up_label ?? ''}
                    onChange={e => setSections(prev => prev.map(s => s.id === currentSectionId ? { ...s, time_up_label: e.target.value } : s))}
                    placeholder="e.g. Colmar Plaza"
                    className="w-full px-4 py-2.5 rounded-lg border a-border a-bg a-text placeholder-gray-600 text-sm font-medium focus:outline-none focus:border-teal-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold a-text-2 uppercase tracking-wider mb-1">Google Maps link</label>
                  <input
                    type="text"
                    value={currentBoard?.time_up_maps_url ?? ''}
                    onChange={e => setSections(prev => prev.map(s => s.id === currentSectionId ? { ...s, time_up_maps_url: e.target.value } : s))}
                    placeholder="https://maps.app.goo.gl/..."
                    className="w-full px-4 py-2.5 rounded-lg border a-border a-bg a-text placeholder-gray-600 text-sm font-medium focus:outline-none focus:border-teal-500"
                  />
                </div>
              </div>

              <div className="mt-3 flex justify-end">
                <button
                  onClick={() => {
                    if (!currentBoard) return
                    updateBoardSettings({
                      time_up_message: currentBoard.time_up_message ?? '',
                      time_up_label: currentBoard.time_up_label ?? '',
                      time_up_maps_url: currentBoard.time_up_maps_url ?? '',
                    })
                  }}
                  disabled={timerSaving}
                  className="px-5 py-2 rounded-lg text-sm font-bold a-text bg-teal-500 hover:bg-teal-600 disabled:opacity-40 transition-colors"
                >
                  Save alarm
                </button>
              </div>
            </div>
          </div>
        </section>

        <SchedulePreview tasks={gridTasks as (BingoTask & { sort_order: number })[]} board={currentBoard}
          onOverride={async (t, override) => {
            // Open now / Lock now beats the schedule; pressing the active one again hands control back to it.
            const next: NonNullable<BingoTask['schedule']> = { ...(t.schedule ?? {}), override }
            if (!override) delete next.override
            const { error } = await supabase.from('bingo_tasks').update({ schedule: next }).eq('id', t.id)
            if (error) { alert('Could not change the card: ' + error.message); return }
            setTasks(prev => prev.map(x => x.id === t.id ? { ...x, schedule: next } : x))
          }} />

        {/* ── Scoreboard Theme ──────────────────────────────────────────────── */}
        

        {/* ── Board Editor ──────────────────────────────────────────────────── */}
        <section>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <h2 className="text-xl font-bold a-text">
                Board Editor
                <span className="ml-2 text-sm font-normal a-text-3">({gridTasks.length}/25)</span>
              </h2>
              <p className="text-sm a-text-3 mt-0.5">
                Drag tiles to reorder · Drag from list to place · Hover to move ◀▶ or remove ✕
              </p>
            </div>
            <a href={currentSectionId ? `/bingo-dash/admin/board-preview/${currentSectionId}` : playerViewPath}
              target="_blank" rel="noopener noreferrer"
              className="px-2 text-xs text-teal-500 hover:text-violet-700 transition-colors">
              Preview ↗
            </a>
          </div>

          {gridTasks.length === 0 && (
            <div className="mb-4 rounded-2xl border-2 border-dashed p-6 text-center" style={{ borderColor: 'var(--a-brand)' }}>
              <p className="text-lg font-black a-text">Your board is empty</p>
              <p className="text-sm a-text-2 mt-1">Drag a card from the list onto a square, or press "+ Add" on a card in the list.</p>
            </div>
          )}

          <div className="flex gap-6 flex-col lg:flex-row items-start">
            {/* Interactive 5×5 grid */}
            <div className="flex-shrink-0">
              <div className="a-surface rounded-2xl p-4">
                <p className="text-[10px] font-bold a-text-3 uppercase tracking-widest mb-3">
                  Grid — drag to reorder
                </p>

                {/* Open faces. This also lives in Settings, but it belongs
                    here too — you decide how many faces a board has while
                    looking at the board, not three screens away. */}
                <div className="flex items-center gap-2 mb-3 flex-wrap">
                  <span className="text-[10px] font-bold a-text-3 uppercase tracking-widest">Open faces</span>
                  {[1, 2, 3, 4, 5, 6].map(n => {
                    const on = normaliseFaceCount(currentBoard?.face_count) === n
                    return (
                      <button
                        key={n}
                        onClick={() => { if (!on) { updateBoardSettings({ face_count: n }); setEditFace(0) } }}
                        title={`${n} face${n > 1 ? 's' : ''} — ${n * 25} slots`}
                        className="w-8 h-8 rounded-lg text-xs font-black transition-colors"
                        style={on
                          ? { background: 'var(--a-brand)', color: '#fff' }
                          : { background: 'var(--a-surface-2)', color: 'var(--a-text-2)' }}
                      >
                        {n}
                      </button>
                    )
                  })}
                  <span className="text-[10px] a-text-3">
                    {normaliseFaceCount(currentBoard?.face_count) * 25} slots · 5×5 each
                  </span>
                </div>

                {/* Face tabs. Shown only when the board actually opens more
                    than one face, so a normal board looks untouched. Editing
                    stays a flat 5x5 — the cube is a projector effect, not a
                    thing you should have to rotate to place a card. */}
                {normaliseFaceCount(currentBoard?.face_count) > 1 && (
                  <div className="flex gap-1.5 mb-3 flex-wrap">
                    {activeFaces(currentBoard?.face_count).map(f => {
                      const on = editFace === f
                      const filled = boardCards.filter(
                        bc => bc.section_id === currentSectionId &&
                              Math.floor(bc.slot / 25) === f).length
                      return (
                        <button
                          key={f}
                          onClick={() => setEditFace(f)}
                          className="px-3 py-1.5 rounded-lg text-xs font-black transition-all"
                          style={on
                            ? { background: faceColor(f), color: '#fff' }
                            : { background: 'var(--a-surface-2)', color: 'var(--a-text-2)' }}
                        >
                          {faceName(f)}
                          <span className={on ? 'text-white/70 ml-1.5' : 'a-text-3 ml-1.5'}>
                            {filled}/25
                          </span>
                        </button>
                      )
                    })}
                  </div>
                )}

                {normaliseFaceCount(currentBoard?.face_count) > 1 && (
                  <div className="flex gap-1 mb-3 p-1 rounded-xl w-fit" style={{ background: 'var(--a-surface-2)' }}>
                    {(['flat', 'cube'] as const).map(v => (
                      <button key={v} onClick={() => setEditView(v)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-black transition-colors ${editView === v ? 'text-white' : 'a-text-2'}`}
                        style={editView === v ? { background: 'var(--a-brand)' } : undefined}>
                        {v === 'flat' ? '\u25a6 Flat' : '\ud83e\uddca Cube'}
                      </button>
                    ))}
                  </div>
                )}

                {editView === 'cube' && normaliseFaceCount(currentBoard?.face_count) > 1 && (
                  <div className="rounded-2xl p-4 mb-3" style={{ background: '#0a1414' }}>
                    <CubeBoard
                      size={280}
                      completedSlots={emptySlots}
                      faces={activeFaces(currentBoard?.face_count).map(f =>
                        Array.from({ length: TILES_PER_FACE }, (_, i) => gridSlots[f * TILES_PER_FACE + i] ?? null))}
                      ledOf={t => (t?.led ? LED_HEX[t.led] ?? null : null)}
                    />
                  </div>
                )}

                {/* Phone and tablet: tiles have no hover, so a picked tile gets big buttons here. */}
                {(() => {
                  const picked = pickedSlot !== null ? gridSlots[pickedSlot] : null
                  const bar = 'min-h-11 px-3 rounded-lg text-sm font-bold a-chip-btn disabled:opacity-30'
                  return (
                    <div className="lg:hidden mb-3" style={{ width: 'min(380px, calc(100vw - 80px))' }}>
                      {picked && pickedSlot !== null ? (
                        <div className="rounded-xl border a-border a-surface p-2">
                          <p className="text-xs a-text-2 px-1 pb-1.5 [overflow-wrap:anywhere]">Picked: <strong className="a-text">{picked.title}</strong></p>
                          <div className="grid grid-cols-4 gap-1.5">
                            <button className={bar} onClick={() => openTileEdit(picked)}>✏️ Edit</button>
                            <button className={bar} disabled={pickedSlot === 0} aria-label="Move left"
                              onClick={() => { reorderGrid(pickedSlot, pickedSlot - 1); setPickedSlot(pickedSlot - 1) }}>◀</button>
                            <button className={bar} disabled={pickedSlot === gridTasks.length - 1} aria-label="Move right"
                              onClick={() => { reorderGrid(pickedSlot, pickedSlot + 1); setPickedSlot(pickedSlot + 1) }}>▶</button>
                            <button className={`${bar} text-red-500`} aria-label="Remove from grid"
                              onClick={() => { removePlacement(picked.placementId); setPickedSlot(null) }}>✕</button>
                          </div>
                        </div>
                      ) : (
                        <p className="text-xs a-text-3">Tap a card to move, edit or remove it.</p>
                      )}
                    </div>
                  )
                })()}

                <div
                  hidden={editView === 'cube' && normaliseFaceCount(currentBoard?.face_count) > 1}
                  className="grid grid-cols-5 gap-1.5"
                  style={{ width: 'min(380px, calc(100vw - 80px))' }}
                >
                  {Array.from({ length: 25 }, (_, posIndex) => {
                    const slotIndex = slotFor(editFace, posIndex)
                    const task = gridSlots[slotIndex]
                    const isDragOver = dragOverSlot === slotIndex

                    return task ? (
                      <BoardTile
                        key={`slot-${slotIndex}`}
                        task={task}
                        index={slotIndex}
                        total={gridTasks.length}
                        isDragOver={isDragOver}
                        isBeingDragged={dragState?.type === 'grid' && dragState.slot === slotIndex}
                        onMoveLeft={() => reorderGrid(slotIndex, slotIndex - 1)}
                        onMoveRight={() => reorderGrid(slotIndex, slotIndex + 1)}
                        onRemove={() => removePlacement(task.placementId)}
                        onEdit={() => openTileEdit(task)}
                        selected={pickedSlot === slotIndex}
                        onSelect={() => setPickedSlot(p => p === slotIndex ? null : slotIndex)}
                        onDragStart={e => onGridDragStart(e, slotIndex)}
                        onDragOver={e => onSlotDragOver(e, slotIndex)}
                        onDrop={e => onSlotDrop(e, slotIndex)}
                        onDragEnd={onDragEnd}
                        onDragLeave={() => setDragOverSlot(null)}
                      />
                    ) : (
                      <div
                        key={`empty-${slotIndex}`}
                        onDragOver={e => onSlotDragOver(e, slotIndex)}
                        onDrop={e => onSlotDrop(e, slotIndex)}
                        onDragLeave={() => setDragOverSlot(null)}
                        onClick={() => {
                          if (!dragState && scopedTasks.length > 0 && gridTasks.length < 25) {
                            setSlotPickerIndex(slotIndex)
                            setSlotPickerFilter('all')
                          }
                        }}
                        className={`aspect-square rounded-lg border-2 border-dashed transition-all duration-150 flex items-center justify-center ${
                          isDragOver && dragState
                            ? 'border-teal-500 bg-teal-500/20 scale-105'
                            : scopedTasks.length > 0 && gridTasks.length < 25
                              ? 'a-surface-2 border-white/20 hover:border-teal-500 hover:bg-teal-500/10 cursor-pointer'
                              : 'a-surface-2 a-border'
                        }`}
                      >
                        {scopedTasks.length > 0 && gridTasks.length < 25 && !dragState && (
                          <span className="a-text/20 text-lg font-black leading-none select-none">+</span>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            </div>

            {/* Card library — pick any card from any section, filter & search */}
            <div className="flex-1 min-w-0 w-full lg:w-auto">
              <p className="text-xs font-bold a-text-2 uppercase tracking-wider mb-1">
                Add to Grid
                {gridTasks.length >= 25 && <span className="ml-2 text-red-400 normal-case font-normal">Grid full</span>}
              </p>
              <p className="text-[11px] a-text-3 mb-2">
                Cards are shared across boards — adding never makes a copy. Editing a card updates it on every board that uses it.
              </p>
              {/* Section + search row */}
              <div className="flex gap-2 mb-2">
                <select
                  value={addListSectionFilter}
                  onChange={e => setAddListSectionFilter(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border a-border text-xs font-medium a-surface a-text flex-shrink-0"
                  title="Filter by section"
                >
                  <option value="current">This section</option>
                  <option value="all">All sections</option>
                  {sections.filter(s => s.id !== currentSectionId).map(s => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
                <input
                  type="search"
                  value={addListSearch}
                  onChange={e => setAddListSearch(e.target.value)}
                  placeholder="Search cards by title, category, color…"
                  className="flex-1 px-3 py-1.5 rounded-lg border a-border a-surface a-text placeholder-gray-600 text-xs focus:outline-none focus:ring-2 focus:ring-teal-500 min-w-0"
                />
              </div>
              {/* Category chips */}
              {addListCategories.length > 0 && (
                <div className="flex gap-1.5 flex-wrap mb-2">
                  <button
                    onClick={() => setOffGridCategoryFilter('all')}
                    className={`px-2 py-1 rounded-lg text-xs font-bold transition-colors ${offGridCategoryFilter === 'all' ? 'bg-teal-600 a-text' : 'a-surface/10 a-text-2 hover:a-surface/15 hover:a-text'}`}
                  >
                    All
                  </button>
                  {addListCategories.map(cat => (
                    <button
                      key={cat}
                      onClick={() => setOffGridCategoryFilter(cat)}
                      className={`px-2 py-1 rounded-lg text-xs font-bold transition-colors ${offGridCategoryFilter === cat ? 'bg-teal-600 a-text' : 'a-surface/10 a-text-2 hover:a-surface/15 hover:a-text'}`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              )}
              {addListTasks.length === 0 ? (
                <div className="a-surface rounded-xl border a-border px-4 py-8 text-center text-sm a-text-3">
                  No cards match these filters.
                </div>
              ) : (
                <div className="a-surface rounded-xl border a-border divide-y divide-white/5 max-h-96 overflow-y-auto">
                  {addListTasks.map(task => {
                    const isSameSection = task.section_id === currentSectionId
                    const sectionName = sections.find(s => s.id === task.section_id)?.name ?? ''
                    const boardCount = boardCountByTask.get(task.id) ?? 0
                    return (
                      <div
                        key={task.id}
                        draggable
                        onDragStart={e => onListDragStart(e, task.id)}
                        onDragEnd={onDragEnd}
                        className={`flex items-center gap-3 px-4 py-2.5 hover:a-surface-2 transition-colors select-none cursor-grab active:cursor-grabbing ${
                          dragState?.type === 'list' && dragState.id === task.id ? 'opacity-40' : ''
                        }`}
                      >
                        <div className="w-4 h-4 rounded-full flex-shrink-0" style={{ backgroundColor: task.hex_code }} />
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium a-text truncate">{task.title}</p>
                          <div className="flex items-center gap-2 text-xs a-text-3 truncate">
                            {task.category && <span>{task.category}</span>}
                            {!isSameSection && (
                              <span className="text-[10px] font-bold a-surface/10 a-text-2 border a-border rounded px-1.5 py-0.5">
                                {sectionName}
                              </span>
                            )}
                            {boardCount > 0 && (
                              <span className="text-[10px] font-bold bg-teal-100/40 text-teal-600 border border-teal-300 rounded px-1.5 py-0.5"
                                title="This card is shared — it already sits on other boards. Edits apply everywhere.">
                                on {boardCount} board{boardCount > 1 ? 's' : ''}
                              </span>
                            )}
                          </div>
                        </div>
                        <button
                          onClick={() => addCardFromLibrary(task)}
                          disabled={gridTasks.length >= 25 && !task.is_prize}   // a prize card is not one of the 25
                          className="px-3 py-1 bg-teal-100/50 text-teal-500 border border-violet-700 rounded-lg text-xs font-bold hover:bg-teal-300/50 disabled:opacity-40 transition-colors flex-shrink-0"
                        >
                          + Add
                        </button>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        </section>

        </> /* end board tab */}

        {/* ── Library tab: Compartment > Category > Cards ───────────────────── */}
        {activeTab === 'library' && (
        <section>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <h2 className="text-xl font-bold a-text">Card Library</h2>
            <div className="flex flex-wrap items-center gap-2">
              <button onClick={() => { setShowLibNewCategory(!showLibNewCategory); setLibNewCategoryName('') }}
                disabled={!libraryWriteSectionId}
                title={libraryWriteBoardName ? `Create a category in ${libraryWriteBoardName}` : 'Select a compartment first'}
                className="px-4 py-2 border a-border a-surface-2 a-text rounded-lg hover:a-surface text-sm font-medium transition-colors disabled:opacity-40">
                + New Category
              </button>
              <button onClick={createBlankTaskAndOpen} disabled={formSaving || !libraryWriteSectionId}
                title={libraryWriteBoardName ? `Creates the card in ${libraryWriteBoardName}` : 'Pick a board first'}
                className="px-4 py-2 bg-teal-600 a-text rounded-lg hover:bg-violet-700 text-sm font-medium transition-colors disabled:opacity-50">
                {formSaving ? 'Creating…' : '+ Add Challenge'}
              </button>
              {libraryWriteBoardName && (
                <span className="text-[11px] a-text-3 font-bold w-full text-right sm:w-auto">
                  New cards go to <span className="a-text-2">{libraryWriteBoardName}</span>
                </span>
              )}
            </div>
          </div>

          {/* Inline category creator — scoped to the current compartment */}
          {showLibNewCategory && (
            <div className="a-surface rounded-xl border a-border p-4 mb-4">
              <p className="text-xs a-text-2 mb-2">
                New category in <span className="font-bold a-text-3">{libraryWriteBoardName ?? '—'}</span>
              </p>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={libNewCategoryName}
                  onChange={e => setLibNewCategoryName(e.target.value)}
                  onKeyDown={async e => {
                    if (e.key === 'Enter' && libraryWriteSectionId && libNewCategoryName.trim()) {
                      const created = await createCategoryByName(libraryWriteSectionId, libNewCategoryName)
                      if (created) {
                        setLibraryCategoryFilter(created.name)
                        setLibNewCategoryName(''); setShowLibNewCategory(false)
                      }
                    }
                    if (e.key === 'Escape') setShowLibNewCategory(false)
                  }}
                  placeholder="e.g. Mall Hunt"
                  autoFocus
                  className="flex-1 px-3 py-2 rounded-lg border a-border text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                />
                <button
                  onClick={async () => {
                    if (!libraryWriteSectionId) return
                    const created = await createCategoryByName(libraryWriteSectionId, libNewCategoryName)
                    if (created) {
                      setLibraryCategoryFilter(created.name)
                      setLibNewCategoryName(''); setShowLibNewCategory(false)
                    }
                  }}
                  disabled={!libNewCategoryName.trim() || !libraryWriteSectionId}
                  className="px-4 py-2 bg-teal-600 a-text rounded-lg text-sm font-bold hover:bg-violet-700 disabled:opacity-40"
                >
                  Create
                </button>
                <button onClick={() => setShowLibNewCategory(false)}
                  className="px-3 py-2 a-text-3 text-sm font-bold hover:a-text">Cancel</button>
              </div>
            </div>
          )}

          {/* Compartment filter chips */}
          <div className="flex gap-2 flex-wrap mb-5">
            <button
              onClick={() => setLibraryCompartmentFilter('all')}
              className={`px-3 py-1.5 rounded-full text-xs font-bold transition-colors ${libraryCompartmentFilter === 'all' ? 'a-surface a-text' : 'a-surface-2 a-text-3 hover:a-surface-2'}`}
            >
              Shared Library (Full) ({sharedLibraryCount})
            </button>
            {myBoards.filter(s => s.id === currentSectionId).map(s => (
              <button
                key={s.id}
                onClick={() => setLibraryCompartmentFilter(s.id)}
                className={`px-3 py-1.5 rounded-full text-xs font-bold transition-colors ${libraryCompartmentFilter === s.id ? 'bg-teal-600 a-text' : 'a-surface-2 a-text-3 hover:a-surface-2'}`}
              >
                {s.name} ({boardTasksForSection(s.id, true).length})
                {activeBoardPointer === s.id && <span className="ml-1 text-green-400">●</span>}
              </button>
            ))}
            <div className="sm:ml-auto flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <div className="relative w-full sm:w-auto">
                <input
                  type="search"
                  value={librarySearch}
                  onChange={e => setLibrarySearch(e.target.value)}
                  placeholder="Search cards…"
                  aria-label="Search cards"
                  className="w-full sm:w-52 pl-8 pr-3 py-2 sm:py-1.5 rounded-full text-xs font-bold border a-border a-surface-2 a-text focus:outline-none focus:ring-2 focus:ring-teal-500"
                />
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs a-text-3 pointer-events-none">🔍</span>
              </div>
              <label className="text-xs font-bold a-text-3" htmlFor="lib-cat-filter">Category</label>
              <select
                id="lib-cat-filter"
                value={libraryCategoryFilter}
                onChange={e => setLibraryCategoryFilter(e.target.value)}
                className="px-3 py-2 sm:py-1.5 rounded-full text-xs font-bold border a-border a-surface-2 a-text focus:outline-none focus:ring-2 focus:ring-teal-500 min-w-0 flex-1 sm:flex-none"
              >
                <option value="all">All categories</option>
                {libraryCategoryOptions.map(c => (
                  <option key={c.key} value={c.key}>{c.label}</option>
                ))}
              </select>
            </div>
          </div>

          {/* The two modes list genuinely different things and nothing said so:
              Complete Library is a catalogue of every card you own, while a
              compartment lists only the cards PLACED on that board — so a card
              you just created is invisible under its own chip until you place
              it. */}
          {!canEditLibrary && (
            <div className="mb-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs a-text-2">
              🔒 The shared library is read only on this board.{' '}
              {isOwner ? 'To change the shared cards, switch to the “Default” board.' : 'Only the owner can change it.'}{' '}
              Changes you make to a card that is on this board stay on this board.
            </div>
          )}
          <p className="a-text-3 text-[11px] font-bold mb-3">
            {libraryCompartmentFilter === 'all'
              ? 'The full shared library. Add a card to a board to use it; each board then edits its own copy.'
              : `Cards placed on ${myBoards.find(b => b.id === libraryCompartmentFilter)?.name ?? 'this board'} — ${boardTasksForSection(libraryCompartmentFilter).length} of 25. Cards you own but have not placed here live in Complete Library.`}
          </p>

          {/* Compartment > Category > Cards hierarchy */}
          {tasks.length === 0 ? (
            <p className="a-text-2 text-center py-8 a-surface rounded-xl border a-border">
              No challenges yet. Click "Add Challenge" to create one.
            </p>
          ) : groupedLibrary.length === 0 ? (
            /* One empty state with an explicit precedence, replacing three
               overlapping branches that could contradict each other. Each
               dead end offers the way out of itself. */
            <div className="a-text-2 text-center py-8 a-surface rounded-xl border a-border px-4">
              {librarySearch.trim() ? (
                <>
                  <p>No cards match “{librarySearch.trim()}”.</p>
                  <button onClick={() => setLibrarySearch('')}
                    className="mt-2 px-3 py-1.5 rounded-lg border a-border a-surface-2 text-xs font-bold hover:a-surface">
                    Clear search
                  </button>
                </>
              ) : libraryFilterIsEmptyCategory ? (
                <p>“{libraryCategoryFilter}” has no cards yet — create a challenge and pick this category.</p>
              ) : libraryCategoryFilter !== 'all' ? (
                <>
                  <p>No cards in “{libraryCategoryFilter}” here.</p>
                  <button onClick={() => setLibraryCategoryFilter('all')}
                    className="mt-2 px-3 py-1.5 rounded-lg border a-border a-surface-2 text-xs font-bold hover:a-surface">
                    Show all categories
                  </button>
                </>
              ) : libraryCompartmentFilter === 'all' ? (
                <p>No cards yet. Use “+ Add Challenge” to create one.</p>
              ) : (
                <>
                  <p>Nothing placed on this board yet.</p>
                  <button onClick={() => setLibraryCompartmentFilter('all')}
                    className="mt-2 px-3 py-1.5 rounded-lg border a-border a-surface-2 text-xs font-bold hover:a-surface">
                    Cards you own but haven’t placed here are in Shared Library (Full) →
                  </button>
                </>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-10">
              {groupedLibrary.map(({ section, categories: categoryGroups, totalTasks }) => (
                <div key={section.id}>
                  {/* Compartment header — omitted only for the single flat
                      Complete Library group, which has no board behind it and
                      no sibling to be told apart from. The Own/Main split does
                      need headings. */}
                  {!(section.id === LIBRARY_ALL_ID && groupedLibrary.length === 1) && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mb-3">
                    <div className="flex items-center gap-2">
                      <h2 className="text-base font-black a-text uppercase tracking-wider">{section.name}</h2>
                      {activeBoardPointer === section.id && (
                        <span className="text-[10px] font-black text-green-400 bg-green-950/60 border border-green-800 px-1.5 py-0.5 rounded uppercase">Live</span>
                      )}
                      {section.foreign && (
                        <span className="text-[10px] font-black text-sky-400 bg-sky-950/60 border border-sky-800 px-1.5 py-0.5 rounded uppercase" title="Shared cards — adding one to your board creates your own independent copy">Shared</span>
                      )}
                    </div>
                    <span className="text-xs a-text-3 font-medium">{totalTasks} cards</span>
                    {section.id === LIBRARY_ORPHAN_ID && (
                      <span className="text-xs a-text-3">Their board no longer exists.</span>
                    )}
                    <div className="flex-1 h-px a-surface/10 hidden sm:block" />
                    {/* Not gated on canEditLibrary: stranded cards belong to no board, so
                        re-homing them is not an edit to the shared library. */}
                    {section.id === LIBRARY_ORPHAN_ID && currentSectionId && (() => {
                      const target = myBoards.find(b => b.id === currentSectionId)
                      if (!target) return null
                      const ids = categoryGroups.flatMap(c => c.tasks.map(t => t.id))
                      return (
                        <button
                          onClick={() => { if (confirm(`Move ${ids.length} card${ids.length === 1 ? '' : 's'} to "${target.name}"?`)) moveCardsToBoard(ids, target.id) }}
                          className="text-xs text-teal-600 hover:text-teal-300 font-bold transition-colors flex-shrink-0"
                        >
                          Move all to {target.name} →
                        </button>
                      )
                    })()}
                    {!section.foreign && section.id !== LIBRARY_ORPHAN_ID && (
                      <>
                        <button
                          onClick={() => setShowCategoryManager(showCategoryManager === section.id ? null : section.id)}
                          className={`text-xs font-bold transition-colors flex-shrink-0 px-2 py-0.5 rounded ${
                            showCategoryManager === section.id
                              ? 'bg-teal-100/50 text-teal-500'
                              : 'a-text-3 hover:text-teal-500'
                          }`}
                        >
                          Categories ({categories.filter(c => c.section_id === section.id).length})
                        </button>
                        <button
                          onClick={() => { setCurrentSectionId(section.id); setActiveTab('board') }}
                          className="text-xs text-teal-600 hover:text-teal-300 font-bold transition-colors flex-shrink-0"
                        >
                          Open Board →
                        </button>
                      </>
                    )}
                  </div>
                  )}

                  {/* Category manager panel */}
                  {showCategoryManager === section.id && (
                    <div className="a-surface-2 border a-border rounded-xl p-4 mb-5">
                      <p className="text-xs font-black a-text-3 uppercase tracking-widest mb-3">Manage Categories</p>
                      <div className="flex flex-col gap-1.5 mb-3">
                        {categories.filter(c => c.section_id === section.id).length === 0 ? (
                          <p className="text-xs a-text-2 italic">No categories yet — add one below.</p>
                        ) : (
                          categories.filter(c => c.section_id === section.id).map(cat => {
                            const cardCount = tasks.filter(t => t.section_id === section.id && t.category === cat.name).length
                            return (
                              <div key={cat.id} className="flex items-center gap-2 a-surface border a-border rounded-lg px-3 py-1.5">
                                <input
                                  type="text"
                                  defaultValue={cat.name}
                                  key={`${cat.id}-${cat.name}`}
                                  onBlur={e => renameCategory(cat.id, section.id, e.target.value)}
                                  onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
                                  className="flex-1 text-sm font-medium a-text bg-transparent border-none focus:outline-none focus:ring-1 focus:ring-teal-500 rounded px-1"
                                />
                                <span className="text-xs a-text-2 flex-shrink-0">{cardCount} card{cardCount !== 1 ? 's' : ''}</span>
                                <button
                                  onClick={() => deleteCategory(cat.id, section.id)}
                                  className="text-xs text-red-400 hover:text-red-600 transition-colors flex-shrink-0 px-1"
                                >
                                  Delete
                                </button>
                              </div>
                            )
                          })
                        )}
                      </div>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={newCategoryName}
                          onChange={e => setNewCategoryName(e.target.value)}
                          onKeyDown={e => { if (e.key === 'Enter') createCategory(section.id) }}
                          placeholder="New category name…"
                          className="flex-1 px-3 py-1.5 rounded-lg border a-border text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                        />
                        <button
                          onClick={() => createCategory(section.id)}
                          disabled={!newCategoryName.trim()}
                          className="px-4 py-1.5 bg-teal-600 a-text rounded-lg text-sm font-bold hover:bg-violet-700 disabled:opacity-40"
                        >
                          Add
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Categories within this compartment */}
                  <div className="flex flex-col gap-8">
                    {categoryGroups.length === 0 ? (
                      /* Reachable: with no search or category filter the
                         unfiltered groups are returned as-is, so an empty
                         board still produces a group with no categories.
                         Same wording and same way out as the outer state. */
                      <div className="pl-4">
                        <p className="a-text-2 text-sm">Nothing placed on this board yet.</p>
                        <button onClick={() => setLibraryCompartmentFilter('all')}
                          className="mt-2 px-3 py-1.5 rounded-lg border a-border a-surface-2 text-xs font-bold hover:a-surface">
                          Cards you own but haven’t placed here are in Shared Library (Full) →
                        </button>
                      </div>
                    ) : (
                      categoryGroups.map(group => (
                        <div key={group.key}>
                          {/* Category subheader */}
                          <div className="flex items-center gap-3 mb-3 pl-4 flex-wrap">
                          {(() => {
                            const gKey = section.id + ':' + group.key
                            const hidden = collapsedGroups.has(gKey)
                            return (
                              <button
                                type="button"
                                onClick={() => toggleGroup(gKey)}
                                aria-expanded={!hidden}
                                title={hidden ? 'Show these cards' : 'Hide these cards'}
                                className="flex items-center gap-1.5 px-2 py-1 rounded-lg text-[11px] font-black uppercase tracking-widest a-text-3 hover:a-surface-2 transition-colors flex-shrink-0"
                              >
                                <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"
                                     style={{ transform: hidden ? 'rotate(-90deg)' : 'none', transition: 'transform .18s cubic-bezier(.22,1,.36,1)' }}>
                                  <path d="M3 6l5 5 5-5" fill="none" stroke="currentColor"
                                        strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                                </svg>
                                {hidden ? `${group.tasks.length} hidden` : 'Hide'}
                              </button>
                            )
                          })()}
                            <h3 className="text-xs font-black a-text-2 uppercase tracking-widest">{group.label}</h3>
                            <span className="text-xs a-text-2 font-medium">{group.tasks.length}</span>
                            <div className="flex-1 h-px a-surface-2" />
                              {canEditLibrary && libraryCompartmentFilter === 'all'
                                ? (
                                <BulkApplyPanel group={group} onApply={applyBulkToCategory}
                                iconKey={categoryIconOf(group.tasks[0]?.section_id, group.label)}
                                onIcon={k => { const sid = group.tasks[0]?.section_id; if (sid) void saveCategoryIcon(sid, group.label, k) }} />
                                )
                                : (() => {
                                    const placed = group.tasks.map(placementOf).filter((x): x is PlacedCard => !!x)
                                    return placed.length > 0 ? (
                                      <BulkApplyPanel scope="board" group={{ ...group, tasks: placed }} onApply={applyBulkToBoardCards}
                                        iconKey={null} onIcon={() => undefined} />
                                    ) : null
                                  })()}
                          </div>

                          {/* Cards grid */}
                          <div
                            className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 pl-4"
                            hidden={collapsedGroups.has(section.id + ':' + group.key)}
                          >
                            {group.tasks.map(task => {
                              const ink = CARD_INK
                              return (
                              <div key={task.id} id={`libcard-${task.id}`} className="rounded-2xl overflow-hidden flex flex-col transition-shadow"
                                style={{
                                  // Neutral card, colour as an accent. A solid
                                  // hex block fought the text for attention and
                                  // left no room for a light to read against.
                                  background: 'var(--a-surface)',
                                  border: '1px solid var(--a-border)',
                                  boxShadow: 'var(--a-shadow-1)',
                                  ...(task.led ? {
                                    ['--led' as string]: LED_HEX[task.led] ?? '#34d3b8',
                                    animation: 'card-led 2.6s cubic-bezier(.22,1,.36,1) infinite',
                                  } : {}),
                                }}>
                                {/* A title alone rarely says what the game IS.
                                    The hero photo is the card's own first
                                    image; cards without one fall back to the
                                    category icon players already see on the
                                    board, so nothing ever renders blank. */}
                                {(() => {
                                  // An AI Team Building card's art is a fixed
                                  // asset in public/aitb, not an uploaded
                                  // photo, so it never appears in
                                  // bingo_task_photos and fell through to the
                                  // icon. Prefer an uploaded hero when there
                                  // is one; otherwise fall back to the
                                  // activity's own image.
                                  const uploaded = heroByTask.get(task.id)
                                  const aitbUrl = uploaded ? null : aitbHeroUrlByName(task.title)
                                  const hero = uploaded ?? (aitbUrl ? { url: aitbUrl, x: null, y: null } : null)
                                  if (hero) {
                                    return (
                                      <div className="relative w-full overflow-hidden" style={{ aspectRatio: '16 / 9', background: task.hex_code + '22' }}>
                                        <img
                                          src={hero.url}
                                          alt=""
                                          loading="lazy"
                                          decoding="async"
                                          className="w-full h-full object-cover"
                                          // Respects the focal point set by dragging the hero photo
                                          // in the card editor, so a crop never cuts off the subject.
                                          style={{ objectPosition: `${hero.x ?? 50}% ${hero.y ?? 50}%` }}
                                        />
                                      </div>
                                    )
                                  }
                                  return (
                                    <div className="w-full flex items-center justify-center"
                                      style={{ aspectRatio: '16 / 9', background: task.hex_code + '1f' }}>
                                      <CategoryIcon category={task.category ?? ''} className="w-10 h-10 opacity-50" />
                                    </div>
                                  )
                                })()}
                                <div style={{ height: 5, background: task.hex_code }} />
                                <div className="px-4 pt-4 pb-3 flex-1">
                                  <h3 className="font-black text-lg leading-tight" style={{ color: ink.strong }}>{task.title}</h3>
                                  {/* Layer 2: the card's opening instruction —
                                      what a player is actually asked to DO,
                                      which a photo cannot convey. */}
                                  {blurbByTask.get(task.id) && (
                                    <p className="mt-1 text-xs leading-snug line-clamp-2" style={{ color: ink.faint }}
                                      title={blurbByTask.get(task.id)}>
                                      {blurbByTask.get(task.id)}
                                    </p>
                                  )}
                                  {(section.foreign || libraryCompartmentFilter === 'all') && !isOwner ? (
                                    task.category && (
                                      <p className="mt-1.5 text-xs" style={{ color: ink.faint }}>📂 {task.category}</p>
                                    )
                                  ) : editingCategoryId === task.id ? (
                                    <select
                                      autoFocus
                                      defaultValue={task.category || ''}
                                      disabled={!canEditTask(task)}
                  onChange={e => libSaveCategory(task, e.target.value)}
                                      onBlur={() => setEditingCategoryId(null)}
                                      className="w-full bg-black/20 text-white text-xs px-2 py-1 rounded border border-white/30 focus:outline-none focus:border-white/60 mt-2"
                                    >
                                      <option value="">— Uncategorized —</option>
                                      {categories.filter(c => c.section_id === task.section_id).map(c => (
                                        <option key={c.id} value={c.name}>{c.name}</option>
                                      ))}
                                      <option value="__new__">+ New category…</option>
                                    </select>
                                  ) : (
                                    <button
                                      onClick={() => setEditingCategoryId(task.id)}
                                      className="mt-1.5 text-xs transition-opacity hover:opacity-70 text-left block" style={{ color: ink.faint }}>
                                      {task.category ? `📂 ${task.category}` : '+ category'}
                                    </button>
                                  )}
                                  <div className="flex items-center gap-2 mt-2 flex-wrap">
                                    <p className="text-xs" style={{ color: ink.faint }}>
                                      {scanStatsByTask.get(task.id)?.completed ?? 0} completed ·{' '}
                                      {scanStatsByTask.get(task.id)?.scanned ?? 0} scanned
                                    </p>
                                    {(section.foreign || libraryCompartmentFilter === 'all') && !isOwner ? (
                                      (task.points ?? 0) > 0 && (
                                        <span className="a-surface-2 a-text text-[10px] font-black rounded px-1.5 py-0.5">{task.points} pts</span>
                                      )
                                    ) : (
                                      <div className="flex items-center gap-1 a-surface-2 rounded px-1.5 py-0.5">
                                        <input
                                          type="number" min={0}
                                          defaultValue={task.points ?? 0}
                                          key={task.id + '-pts-' + (task.points ?? 0)}
                                          className="w-10 bg-transparent a-text text-[10px] font-black text-center focus:outline-none"
                                          disabled={!canEditTask(task)}
                    onBlur={e => libSetPoints(task, Math.max(0, parseFloat(e.target.value) || 0))}
                                          onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
                                          title="Edit points for this card"
                                        />
                                        <span className="a-text-3 text-[10px] font-black">pts</span>
                                      </div>
                                    )}
                                  </div>
                                  <p className="a-text-3 text-xs mt-0.5">
                                    {(() => {
                                      const n = boardCountByTask.get(task.id) ?? 0
                                      return n > 0 ? `✓ On ${n} board${n > 1 ? 's' : ''}` : 'Not on any board'
                                    })()}
                                    {/* Complete Library collapses same-title
                                        cards across boards. Saying so beats a
                                        catalogue that silently under-reports. */}
                                    {(() => {
                                      const hidden = dupeHiddenRef.current.get(task.id) ?? 0
                                      return hidden > 0 ? (
                                        <span className="a-text-3" title="Same title and category on another board — shown once here">
                                          {' '}· +{hidden} similar
                                        </span>
                                      ) : null
                                    })()}
                                  </p>
                                  {(isOwner || (!section.foreign && libraryCompartmentFilter !== 'all')) && (
                                    <button
                                      disabled={!canChangeShared(task)}
                                      onClick={async () => {
                                        const newVal = !task.require_marshal
                                        setTasks(prev => prev.map(t => t.id === task.id ? { ...t, require_marshal: newVal } : t))
                                        await supabase.from('bingo_tasks').update({ require_marshal: newVal }).eq('id', task.id)
                                      }}
                                      className={`mt-1.5 text-xs font-bold px-2 py-0.5 rounded-full transition-colors ${
                                        task.require_marshal
                                          ? 'a-chip-on'
                                          : 'a-chip-off'
                                      }`}
                                    >
                                      {task.require_marshal ? '🔒 Marshal ON' : '🔓 Marshal OFF'}
                                    </button>
                                  )}

                                  {/* ── Breakout Hunt summary ────────────────
                                      The puzzle editor lives on the card's edit
                                      page; the tile just reports the state and
                                      links across. */}
                                  {(isOwner || (!section.foreign && libraryCompartmentFilter !== 'all')) && task.task_type === 'breakout_hunt' && (() => {
                                    const c = breakoutCounts[task.id]
                                    const missing = c ? c.total - c.withImage : 0
                                    return (
                                      <div className="mt-1.5 p-2 rounded-lg a-surface-2">
                                        <p className="a-text-3 text-[10px] font-black uppercase tracking-wider mb-1">Puzzles</p>
                                        <p className="a-text text-[11px] font-bold">
                                          {!c ? 'Loading…'
                                            : c.total === 0 ? 'None set up yet'
                                            : `${c.total} puzzle${c.total === 1 ? '' : 's'}${missing > 0 ? ` · ${missing} missing an image` : ' · all have images'}`}
                                        </p>
                                        <button
                                          onClick={() => libOpenCard(task)}
                                          className="mt-1.5 w-full py-1.5 rounded-lg text-[11px] font-bold a-chip-btn transition-colors"
                                        >
                                          Edit puzzles →
                                        </button>
                                      </div>
                                    )
                                  })()}

                                  {/* ── Contending mode ──────────────────────
                                      Turns this card into a head-to-head duel:
                                      the challenger scans another team's QR,
                                      both phones unlock the same clue, and the
                                      marshal declares the winner. */}
                                  {(isOwner || (!section.foreign && libraryCompartmentFilter !== 'all')) && (
                                    <div className="mt-1.5">
                                      <button
                                        disabled={!canChangeShared(task)}
                                        onClick={async () => {
                                          const newVal = !task.is_contest
                                          setTasks(prev => prev.map(t => t.id === task.id ? { ...t, is_contest: newVal } : t))
                                          await supabase.from('bingo_tasks').update({ is_contest: newVal }).eq('id', task.id)
                                        }}
                                        className={`text-xs font-bold px-2 py-0.5 rounded-full transition-colors ${
                                          task.is_contest
                                            ? 'a-chip-on'
                                            : 'a-chip-off'
                                        }`}
                                      >
                                        {task.is_contest ? '⚔️ Contending ON' : '⚔️ Contending OFF'}
                                      </button>

                                      {task.is_contest && (
                                        <div className="mt-2 p-2 rounded-lg a-surface-2 space-y-2">
                                          <div>
                                            <label className="block a-text-3 text-[10px] font-black uppercase tracking-wider mb-1">Game</label>
                                            <select
                                              value={task.contest_game || 'speed-edit'}
                                              onChange={async e => {
                                                const v = e.target.value
                                                setTasks(prev => prev.map(t => t.id === task.id ? { ...t, contest_game: v } : t))
                                                await supabase.from('bingo_tasks').update({ contest_game: v }).eq('id', task.id)
                                              }}
                                              className="w-full bg-black/40 a-text text-xs px-2 py-1 rounded border border-white/25 focus:outline-none focus:border-white/60"
                                            >
                                              {CONTEST_GAMES.map(g => (
                                                <option key={g.key} value={g.key}>{g.emoji} {g.name}</option>
                                              ))}
                                            </select>
                                            <p className="a-text-3 text-[10px] mt-1 leading-snug">
                                              {getContestGame(task.contest_game).tagline}
                                            </p>
                                          </div>
                                          <div>
                                            <label className="block a-text-3 text-[10px] font-black uppercase tracking-wider mb-1">
                                              Winner bonus
                                            </label>
                                            <input
                                              type="number" step="0.1"
                                              min={0}
                                              defaultValue={task.contest_bonus ?? 0}
                                              key={`${task.id}-cbonus-${task.contest_bonus ?? 0}`}
                                              onBlur={async e => {
                                                const v = Math.max(0, parseFloat(e.target.value) || 0)
                                                if (v === (task.contest_bonus ?? 0)) return
                                                setTasks(prev => prev.map(t => t.id === task.id ? { ...t, contest_bonus: v } : t))
                                                await supabase.from('bingo_tasks').update({ contest_bonus: v }).eq('id', task.id)
                                              }}
                                              className="w-20 bg-black/40 a-text text-xs px-2 py-1 rounded border border-white/25 text-center font-bold focus:outline-none focus:border-white/60"
                                            />
                                            <p className="a-text-3 text-[10px] mt-1 leading-snug">
                                              Extra points for the duel winner. The challenger still crosses this
                                              tile off and banks its {task.points ?? 0} pts either way.
                                            </p>
                                          </div>
                                        </div>
                                      )}
                                    </div>
                                  )}
                                </div>
                                {/* Complete Library is a browse-and-place
                                    view: one Add-to-board button with every
                                    other action under the ⋯ menu. A single
                                    compartment keeps the full inline strip. */}
                                {libraryCompartmentFilter === 'all' ? (
                                  <div className="px-3 pb-3 flex items-start gap-1.5">
                                    <button onClick={() => addCardFromLibrary(task)}
                                      disabled={!currentSectionId || (gridTasks.length >= 25 && !task.is_prize)}
                                      className="flex-1 px-3 py-1.5 a-chip-btn rounded-lg text-xs font-bold transition-colors disabled:opacity-40"
                                      title={!currentSectionId
                                        ? 'Pick a board first'
                                        : gridTasks.length >= 25 && !task.is_prize
                                          ? `${currentBoard?.name ?? 'This board'} is full (25/25)`
                                          : isMineRow(task.owner_id)
                                            ? 'Place this card on the current board'
                                            : 'Copies this card into your board — the original stays untouched'}>
                                      + Add to board
                                    </button>
                                    {/* Main Library is browse-and-place only for
                                        a non-owner: every card there shows just
                                        "+ Add to board". That covers the main
                                        account's house cards, which RLS would
                                        reject edits to anyway, AND this
                                        account's own cards, which are editable
                                        from Own Library where they also appear.
                                        One shelf to take from, one to edit in. */}
                                    {isOwner && renderCardMenu(task)}
                                  </div>
                                ) : (
                                <div className="px-3 pb-3 flex flex-wrap gap-1.5">
                                  {ledMenuId === task.id ? (
                                    <div className="flex items-center gap-1 w-full mb-1">
                                      <button onClick={() => setLed(task.id, null)}
                                        className="px-2 py-1 a-chip-btn rounded-lg text-[10px] font-black">Off</button>
                                      {LED_KEYS.map(k => (
                                        <button key={k} onClick={() => setLed(task.id, k)} title={k}
                                          aria-label={k}
                                          className="w-5 h-5 rounded-full"
                                          style={{ background: LED_HEX[k],
                                                   outline: task.led === k ? '2px solid var(--a-text)' : 'none',
                                                   outlineOffset: 1 }} />
                                      ))}
                                    </div>
                                  ) : (
                                    <button onClick={() => setLedMenuId(task.id)}
                                      title="Light this card up so a team knows to attack it next"
                                      className={`px-3 py-1.5 rounded-lg text-xs font-bold ${task.led ? 'a-chip-on' : 'a-chip-btn'}`}>
                                      {task.led
                                        ? <><span style={{ color: LED_HEX[task.led] }}>●</span> Lit</>
                                        : '○ Light'}
                                    </button>
                                  )}
                                  <button hidden={!canEditTask(task)} onClick={() => libOpenCard(task)}
                                    className="px-3 py-1.5 a-chip-btn rounded-lg text-xs font-bold transition-colors">Edit</button>
                                  <button onClick={() => setQrTask(task)}
                                    className="px-3 py-1.5 a-chip-btn rounded-lg text-xs font-bold transition-colors">QR</button>
                                  <button onClick={() => copyLink(task.id)}
                                    className="px-3 py-1.5 a-chip-btn rounded-lg text-xs font-bold transition-colors">
                                    {copiedId === task.id ? '✓' : '🔗'}
                                  </button>
                                  <button onClick={() => duplicateTask(task)}
                                    className="px-3 py-1.5 a-chip-btn rounded-lg text-xs font-bold transition-colors"
                                    title="Duplicate this card">⎘ Copy</button>
                                  <button hidden={!canEditTask(task)} onClick={() => libQuickEdit(task)}
                                    className="px-3 py-1.5 a-chip-btn rounded-lg text-xs font-bold transition-colors"
                                    title="Quick edit — title, category and points">Quick edit</button>
                                  <button hidden={!canChangeShared(task)} onClick={() => deleteTask(task.id, task.title)}
                                    className="px-3 py-1.5 a-chip-danger transition-colors">Delete</button>
                                  {/* A prize card sits outside the grid, so the grid's remove ✕ never reaches it. */}
                                  <button hidden={!task.is_prize || !(task as Partial<PlacedCard>).placementId}
                                    onClick={() => { if (confirm(`Remove "${task.title}" from this board? Its claim on this board goes with it.`)) void removePlacement((task as PlacedCard).placementId) }}
                                    className="px-3 py-1.5 a-chip-danger transition-colors">Remove from board</button>
                                  {/* No ⋯ menu here: every one of its items is
                                      already a button in this strip. It stays in
                                      Complete Library, where the strip does not. */}
                                </div>
                                )}
                              </div>
                            )})}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
        )}

        {/* ── Challenges gallery (Board tab, scoped to current section) ──────── */}
        {/* The landing screen. A trainer following 1 → 5 top to bottom runs a
            correct event without being told how — which is the whole point,
            since the people renting this are not developers. */}
        {activeTab === 'run' && (() => {
          const placed = boardCards.filter(bc => bc.section_id === currentSectionId && isGridSlot(bc.slot)).length
          const teamCount = scopedTeams.length
          const live = !!currentBoard?.game_started
          const btn = 'px-4 py-2 rounded-xl text-sm font-black transition-all active:scale-95'
          const toggleGame = () => updateBoardSettings({ game_started: !live, ...gameLockPauseLog(currentBoard, !live), ...timerPatchForGame(currentBoard ?? {}, !live, Date.now()) })
          // Done flags for the seven steps. Optional ones never block the "Next" highlight.
          const sid = currentSectionId ?? ''
          const seen = (k: string) => checkedBoards.includes(`${k}:${sid}`)
          const steps = [
            { done: !!currentBoard },
            { done: placed > 0 },
            { done: live || seen('cards') },
            { done: !!currentBoard?.marshal_password && seen('helpers'), optional: true },
            { done: teamCount > 0 },
            { done: seen('demo'), optional: true },
            { done: live },
          ]
          const required = steps.filter(x => !x.optional)
          const focus = steps.findIndex(x => !x.done && !x.optional)
          return (
            <RunEventPanel done={required.filter(x => x.done).length} total={required.length}>
              {currentSectionId && <div className="mb-8"><SupportInbox sectionId={currentSectionId} /></div>}
              {live && currentBoard && (
                <LiveGamePanel
                  timer={timerDisplay}
                  running={!(currentBoard.timer_seconds && !currentBoard.timer_end_at)}
                  waiting={photoSubmissions.filter(x => x.status === 'pending').length}
                  onReview={() => setActiveTab('submissions')}
                >
                  <a href={`/bingo-dash/projector/${currentBoard.slug}`} target="_blank" rel="noreferrer"
                     className={`${btn} inline-flex items-center`} style={{ background: 'var(--a-surface-3)', color: 'var(--a-text)' }}>📺 Scoreboard</a>
                  <button onClick={toggleGame} className={`${btn} a-text`} style={{ background: '#b91c1c' }}>■ Stop game</button>
                  <a href={`/bingo-dash/slides/awards/${currentBoard.slug}`} target="_blank" rel="noreferrer"
                     className={`${btn} inline-flex items-center`} style={{ background: 'var(--a-surface-3)', color: 'var(--a-text)' }}>🏆 Awards slides</a>
                </LiveGamePanel>
              )}
              <Step n={1} done={steps[0].done} current={focus === 0}
                title="Pick the board for this event"
                blurb="Each board is one event: its own cards, teams and scoreboard."
                help="Think of a board as one game. Pick the board you want to run today using the board names at the top of the page."
                action={
                  <span className="px-3 py-1.5 rounded-lg text-sm font-bold"
                        style={{ background: 'var(--a-brand-soft)', color: 'var(--a-brand)' }}>
                    {currentBoard?.name ?? 'None selected'}
                  </span>
                } />

              <Step n={2} done={steps[1].done} current={focus === 1}
                title="Place cards on the grid"
                blurb="Drag challenges from your library onto the 5×5 board."
                help="A card is one challenge, like 'take a team photo'. The board has 25 squares. Each square shows one card that teams can play."
                action={
                  <button onClick={() => setActiveTab('board')}
                    className={btn} style={{ background: 'var(--a-surface-2)', color: 'var(--a-text)' }}>
                    {placed} / 25 placed
                  </button>
                } />

              <Step n={3} done={steps[2].done} current={focus === 2}
                blocked={placed === 0 ? 'Place at least 1 card first.' : undefined}
                title="Check your cards"
                blurb="Flip through every card the way a player sees it: the instructions and how to finish it. Nothing is saved."
                help="This lets you read every card once, so you know what players will see and how each card is finished (photo, video, answer, or a code from a helper)."
                action={
                  <a href={currentSectionId ? `/bingo-dash/admin/board-preview/${currentSectionId}` : undefined}
                    target="_blank" rel="noreferrer"
                    onClick={() => currentSectionId && markChecked(`cards:${currentSectionId}`)}
                    className={`${btn} inline-flex items-center a-text`} style={{ background: 'var(--a-brand)' }}>
                    👀 Look through the cards
                  </a>
                } />

              <Step n={4} optional done={steps[3].done} current={focus === 3}
                title="Brief your helpers"
                blurb="Helpers (marshals) check that teams really did a challenge. Give them the marshal password."
                help="A marshal is a helper at the event. When a team finishes a challenge that needs checking, the marshal types in this password on the team's phone to approve it. You can also invite co-trainers so they can help run the event."
                action={
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-3 py-1.5 rounded-lg text-sm font-mono font-black" style={{ background: 'var(--a-brand-soft)', color: 'var(--a-brand)' }}>
                      Password: {currentBoard?.marshal_password || 'not set'}
                    </span>
                    <button onClick={() => setActiveTab('settings')}
                      className={btn} style={{ background: 'var(--a-surface-2)', color: 'var(--a-text)' }}>Change</button>
                    <a href="/bingo-dash/crew" target="_blank" rel="noreferrer"
                       onClick={() => currentSectionId && markChecked(`helpers:${currentSectionId}`)}
                       className={`${btn} inline-flex items-center`} style={{ background: 'var(--a-surface-2)', color: 'var(--a-text)' }}>🤝 Invite co-trainers</a>
                  </div>
                } />

              <Step n={5} done={steps[4].done} current={focus === 4}
                title="Add your teams"
                blurb="Players join a team using its name and password."
                help="A team is a small group of players who play together and share one score. Give each team a name. The password is what players type to join their team."
                action={
                  <button onClick={() => setActiveTab('teams')}
                    className={btn} style={{ background: 'var(--a-surface-2)', color: 'var(--a-text)' }}>
                    {teamCount > 0 ? `${teamCount} teams` : 'Add teams'}
                  </button>
                } />

              <Step n={6} optional done={steps[5].done} current={focus === 5}
                title="Practice with a demo"
                blurb="Play a pretend round on your own phone first. Nothing is saved."
                help="The demo is a safe copy of your board. You can tap cards, finish them and see the scoreboard move, without touching your real teams or scores."
                action={
                  <a
                    href={currentSectionId ? `/bingo-dash/sample?board=${currentSectionId}` : undefined}
                    target="_blank" rel="noreferrer"
                    onClick={() => currentSectionId && markChecked(`demo:${currentSectionId}`)}
                    className={`${btn} inline-flex items-center a-text`} style={{ background: 'var(--a-brand)' }}>
                    🎬 Launch demo
                  </a>
                } />

              <Step n={7} last done={steps[6].done} current={focus === 6}
                blocked={!live && (teamCount === 0 || placed === 0) ? 'Add at least 1 team and 1 card first.' : undefined}
                title={live ? 'Your event is running' : 'Start the game'}
                blurb={live
                  ? 'Players can open cards and score. Use the box at the top during the game.'
                  : 'Until you start, players see a waiting screen.'}
                help="Press Start when everyone is ready. The timer starts and players can open cards. Press Stop to pause: players are locked out and the timer waits."
                action={
                  <div className="flex flex-wrap gap-2">
                    <a href={currentBoard ? `/bingo-dash/projector/${currentBoard.slug}` : '/bingo-dash/projector'}
                       target="_blank" rel="noreferrer"
                       className={btn} style={{ background: 'var(--a-surface-2)', color: 'var(--a-text)' }}>
                      📺 Scoreboard
                    </a>
                    <button onClick={toggleGame}
                      className={`${btn} a-text`}
                      style={{ background: live ? '#b91c1c' : 'var(--a-live)' }}>
                      {live ? '■ Stop game' : '▶ Start game'}
                    </button>
                  </div>
                } />
            </RunEventPanel>
          )
        })()}

        {/* Board options. Set once per event, so they live away from the
            editor rather than stacked above it. */}
        {activeTab === 'settings' && (
          <div className="max-w-3xl space-y-3">
            <div className="mb-6">
              <h1 className="text-2xl sm:text-3xl font-black a-text tracking-tight">Board settings</h1>
              <p className="a-text-2 mt-1.5 text-sm">Options for <strong>{currentBoard?.name}</strong>. Each row shows its current value.</p>
            </div>
            <AdminSection icon="⏱️" title="Bonus Timer"
          blurb="Every card pays 150% of its points when a team finishes inside the full-bonus time, stepping down to base points when the timer runs out. Cards follow these numbers unless a card sets its own."
          summary={<>{resolveBonusWindow(null, currentBoard).full} → {resolveBonusWindow(null, currentBoard).timer} min</>}>
          {(() => {
            const w = resolveBonusWindow(null, currentBoard)
            const field = (label: string, value: number, key: 'default_bonus_full_minutes' | 'default_bonus_timer_minutes', fallback: number) => (
              <label className="block">
                <span className="block a-text-3 text-[10px] font-black uppercase tracking-wider mb-1">{label}</span>
                <input
                  type="number" min={1} max={600} step={0.5}
                  defaultValue={value}
                  key={`${currentSectionId}-${key}-${value}`}
                  onBlur={e => {
                    const raw = parseFloat(e.target.value)
                    const v = Number.isFinite(raw) ? Math.min(600, Math.max(1, raw)) : fallback
                    if (v !== value) void updateBoardSettings({ [key]: v })
                  }}
                  className="w-28 px-3 py-2 rounded-lg a-surface-2 a-text font-black text-center border border-white/20 focus:outline-none focus:border-white/60"
                />
              </label>
            )
            return (
              <div>
                <div className="flex flex-wrap gap-4 items-end">
                  {field('150% if done within (min)', w.full, 'default_bonus_full_minutes', DEFAULT_BONUS_FULL_MIN)}
                  {field('Bonus ends at (min)', w.timer, 'default_bonus_timer_minutes', DEFAULT_BONUS_TIMER_MIN)}
                </div>
                <div className="flex flex-wrap gap-1.5 mt-4">
                  {BONUS_PRESETS.map(({ label, full: f, timer: t, hint }) => (
                    <button key={label} type="button" title={hint}
                      onClick={() => void updateBoardSettings({ default_bonus_full_minutes: f, default_bonus_timer_minutes: t })}
                      className={`px-2.5 py-1 rounded-full border text-[11px] font-bold transition-colors ${
                        w.full === f && w.timer === t
                          ? 'bg-teal-600 border-teal-600 text-white' : 'a-border a-surface-2 a-text-2 hover:border-teal-500'}`}>
                      {label} <span className="font-normal opacity-80">{f}→{t} min</span>
                    </button>
                  ))}
                </div>
                <BonusTimerPreview full={w.full} timer={w.timer} />
                <p className="a-text-3 text-xs mt-2 leading-snug">The clock runs from the moment a team opens the card.</p>
              </div>
            )
          })()}
        </AdminSection>

            <AdminSection icon="🧊" title="Board Faces"
          blurb="A cube board is several 5×5 boards in one. Same bingo rules on every face — more faces simply means more to complete."
          summary={<>{normaliseFaceCount(currentBoard?.face_count)} × 5×5</>}>
          {(() => {
            const current = normaliseFaceCount(currentBoard?.face_count)
            return (
              <div>
                <div className="flex flex-wrap gap-2">
                  {[1, 2, 3, 4, 5, 6].map(n => (
                    <button
                      key={n}
                      onClick={() => { if (current !== n) { updateBoardSettings({ face_count: n }); setEditFace(0) } }}
                      className={`w-16 py-3 rounded-xl font-black transition-colors ${
                        current === n ? 'bg-teal-600 text-white' : 'a-surface-2 a-text-2 hover:a-text'
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </div>
                <p className="text-xs a-text-3 mt-3">
                  {current === 1
                    ? 'One flat 5×5 — the classic game.'
                    : `${current} faces · ${current * 25} tiles · up to ${current * 12} bingo lines.`}
                </p>
              </div>
            )
          })()}
        </AdminSection>

        <AdminSection icon="🎨" title="Scoreboard Theme"
          blurb="How the projector looks for this board — a legibility choice as much as a visual one."
          summary={<>{getScoreboardTheme(currentBoard?.scoreboard_theme).name}{currentBoard?.player_scoreboard_enabled === false ? ' · hidden from players' : ''}</>}>

          {/* Player phone scoreboard on/off. The projector is not affected. */}
          <div className="mb-4 flex flex-wrap items-center justify-between gap-4 p-4 rounded-lg border a-border a-surface/50">
            <div>
              <p className="text-sm font-bold a-text">Show scoreboard to players</p>
              <p className="text-xs a-text-3 mt-0.5">When ON, players see the Scores tab on their phone. Turn OFF to keep scores secret, then turn ON for the reveal. The projector screen always shows scores.</p>
            </div>
            <button
              onClick={() => {
                if (!currentBoard) return
                updateBoardSettings({ player_scoreboard_enabled: currentBoard.player_scoreboard_enabled === false })
              }}
              role="switch"
              aria-checked={currentBoard?.player_scoreboard_enabled !== false}
              aria-label="Show scoreboard to players"
              className={`relative shrink-0 w-14 h-8 rounded-full transition-colors ${
                currentBoard?.player_scoreboard_enabled !== false ? 'bg-teal-500' : 'bg-gray-600'
              }`}
            >
              <span
                className={`absolute top-1 left-1 w-6 h-6 rounded-full a-surface shadow transition-transform ${
                  currentBoard?.player_scoreboard_enabled !== false ? 'translate-x-6' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          {(() => {
            const current = getScoreboardTheme(currentBoard?.scoreboard_theme).key
            return (
              <div className="grid sm:grid-cols-3 gap-2">
                {SCOREBOARD_THEMES.map(t => (
                  <button
                    key={t.key}
                    onClick={() => { if (current !== t.key) updateBoardSettings({ scoreboard_theme: t.key }) }}
                    className={`p-4 rounded-lg text-left border transition-colors ${
                      current === t.key
                        ? 'bg-teal-500 border-teal-500 a-text'
                        : 'a-bg a-border a-text-2 hover:border-teal-500'
                    }`}
                  >
                    <p className="text-sm font-bold">{t.name}</p>
                    <p className={`text-[11px] mt-0.5 leading-snug ${current === t.key ? 'a-text/75' : 'a-text-3'}`}>
                      {t.hint}
                    </p>
                  </button>
                ))}
              </div>
            )
          })()}
        
        </AdminSection>

        {/* ── Marshal Password ──────────────────────────────────────────────── */}
        <AdminSection icon="🔒" title="Marshal Password"
          blurb="Participants must enter this to complete challenges that require a marshal."
          summary={<>{'•'.repeat((currentBoard?.marshal_password ?? '').length || 4)}</>}>

          
          
          <div className="flex gap-2 items-center">
            <input
              type="text"
              value={currentBoard?.marshal_password ?? ''}
              onChange={e => setSections(prev => prev.map(s => s.id === currentSectionId ? { ...s, marshal_password: e.target.value } : s))}
              placeholder="Marshal password..."
              className="flex-1 px-4 py-2.5 rounded-lg border a-border a-surface a-text placeholder-gray-600 text-sm font-mono font-bold focus:outline-none focus:border-teal-500"
            />
            <button
              onClick={() => {
                if (!currentBoard) return
                updateBoardSettings({ marshal_password: currentBoard.marshal_password })
              }}
              className="px-5 py-2.5 rounded-lg text-sm font-bold a-text bg-teal-500 hover:bg-teal-600 transition-colors"
            >
              Save
            </button>
          </div>

          {/* Photo submissions global toggle */}
          <div className="mt-5 flex flex-wrap items-center justify-between gap-4 p-4 rounded-lg border a-border a-surface/50">
            <div>
              <p className="text-sm font-bold a-text">Photo submissions</p>
              <p className="text-xs a-text-3 mt-0.5">When ON, every task tile shows a photo upload — primary on photo-type cards, optional/evidence on marshal & answer cards. Turn OFF during marshal-led rounds where photos are not collected.</p>
            </div>
            <button
              onClick={() => {
                if (!currentBoard) return
                updateBoardSettings({ photo_submissions_enabled: !currentBoard.photo_submissions_enabled })
              }}
              role="switch"
              aria-checked={currentBoard?.photo_submissions_enabled ?? true}
              className={`relative shrink-0 w-14 h-8 rounded-full transition-colors ${
                currentBoard?.photo_submissions_enabled ?? true ? 'bg-teal-500' : 'bg-gray-600'
              }`}
            >
              <span
                className={`absolute top-1 left-1 w-6 h-6 rounded-full a-surface shadow transition-transform ${
                  currentBoard?.photo_submissions_enabled ?? true ? 'translate-x-6' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        
        </AdminSection>

        <AdminSection icon="📍" title="Live Location"
          blurb="Outdoor events: players and observers share their position automatically and it shows on the map."
          summary={<>{currentBoard?.gps_enabled ? 'On' : 'Off'}</>}>
          <div className="flex flex-wrap items-center justify-between gap-4 p-4 rounded-lg border a-border a-surface/50">
            <div>
              <p className="text-sm font-bold a-text">Share live location</p>
              <p className="text-xs a-text-3 mt-0.5">Players are asked to allow location once. The map appears on the Progress page and the projector (Open, Live location). Sharing stops when this is OFF or the timer ends. Phones must stay unlocked to keep reporting.</p>
            </div>
            <button
              onClick={() => { if (currentBoard) updateBoardSettings({ gps_enabled: !currentBoard.gps_enabled }) }}
              role="switch" aria-checked={!!currentBoard?.gps_enabled} aria-label="Share live location"
              className={`relative shrink-0 w-14 h-8 rounded-full transition-colors ${currentBoard?.gps_enabled ? 'bg-teal-500' : 'bg-gray-600'}`}>
              <span className={`absolute top-1 left-1 w-6 h-6 rounded-full a-surface shadow transition-transform ${currentBoard?.gps_enabled ? 'translate-x-6' : 'translate-x-0'}`} />
            </button>
          </div>
          <div className="mt-3 p-4 rounded-lg border a-border a-surface/50">
            <p className="text-sm font-bold a-text mb-2">Who shares</p>
            <div className="flex gap-2 flex-wrap">
              {([['both', 'Players and observers'], ['player', 'Players only'], ['observer', 'Observers only']] as const).map(([v, label]) => (
                <button key={v} onClick={() => updateBoardSettings({ gps_who: v })}
                  className={`min-h-[44px] px-4 rounded-lg text-sm font-bold border ${(currentBoard?.gps_who ?? 'both') === v ? 'bg-teal-500 text-white border-teal-500' : 'a-border a-text-2'}`}>{label}</button>
              ))}
            </div>
          </div>
        </AdminSection>

        {/* ── Board Note (shown below the bingo board on the player page) ──── */}
        <AdminSection icon="📌" title="Board Note"
          blurb="Shown under the bingo board on the player page — leave empty to hide it."
          summary={<>{currentBoard?.board_note ? 'Set' : 'Off'}</>}>

          
          
          {(() => {
            const sec = sections.find(s => s.id === currentSectionId)
            if (!sec) return null
            return (
              <div className="p-4 rounded-lg border a-border a-surface/50">
                <label className="block text-xs font-bold a-text-2 uppercase tracking-wider mb-1">Note</label>
                <textarea
                  value={sec.board_note ?? ''}
                  onChange={e => setSections(prev => prev.map(s => s.id === sec.id ? { ...s, board_note: e.target.value } : s))}
                  placeholder="e.g. 🌱 Collect one item for the Bonsai Project after every 2 completed boxes!"
                  rows={3}
                  className="w-full px-4 py-2.5 rounded-lg border a-border a-bg a-text placeholder-gray-600 text-sm font-medium focus:outline-none focus:border-teal-500 resize-none"
                />
                <div className="mt-3 flex items-end justify-between gap-4 flex-wrap">
                  <div>
                    <label className="block text-xs font-bold a-text-2 uppercase tracking-wider mb-1">Item counter</label>
                    <div className="flex items-center gap-2 text-sm a-text-2">
                      <span>Collect 1 item per</span>
                      <input
                        type="number" min={0}
                        value={sec.board_note_every ?? 2}
                        onChange={e => setSections(prev => prev.map(s => s.id === sec.id ? { ...s, board_note_every: Math.max(0, parseInt(e.target.value) || 0) } : s))}
                        className="w-16 px-2 py-1.5 rounded-lg border a-border a-bg a-text text-center font-bold focus:outline-none focus:border-teal-500"
                      />
                      <span>completed boxes</span>
                    </div>
                    <p className="text-[11px] a-text-3 mt-1">Players see a live tally of items to collect. Set to 0 to hide the counter.</p>
                  </div>
                  <button
                    onClick={saveBoardNote}
                    className="px-5 py-2 rounded-lg text-sm font-bold a-text bg-teal-500 hover:bg-teal-600 transition-colors"
                  >
                    Save note
                  </button>
                </div>
              </div>
            )
          })()}
        
        </AdminSection>

        {/* ── Help info: emergency contacts + pinned message in the chat ───── */}
        <AdminSection icon="🚨" title="Emergency & Pinned Message"
          blurb="Shown at the top of the help chat on every team's phone and on the sample board."
          summary={<>{hasHelp(normalizeHelp(currentBoard?.help_info)) ? 'Set' : 'Off'}</>}>
          <HelpInfoEditor key={currentSectionId ?? 'none'} value={currentBoard?.help_info}
            onSave={saveHelpInfo} boardCount={myBoards.length} />
        </AdminSection>

        {/* ── Player Look (join / waiting / board backdrop) ─────────────────── */}
        <AdminSection icon="🎨" title="Player Look"
          blurb="The backdrop and branding players see on join, waiting and board screens."
          summary={<>{PLAYER_THEMES.find(t => t.value === normalizePlayerTheme(currentBoard?.player_theme))?.label}</>}>
          <div className="p-4 rounded-lg border a-border a-surface/50 flex flex-wrap gap-2">
            {PLAYER_THEMES.map(opt => {
              const on = normalizePlayerTheme(currentBoard?.player_theme) === opt.value
              return (
                <button
                  key={opt.value}
                  onClick={() => { if (!on) updateBoardSettings({ player_theme: opt.value }) }}
                  disabled={timerSaving}
                  className={`px-4 py-3 rounded-lg text-left border transition-colors disabled:opacity-40 ${
                    on ? 'bg-teal-500 border-teal-500 a-text' : 'a-bg a-border a-text-2 hover:border-teal-500'
                  }`}
                >
                  <p className="text-sm font-bold">{opt.label}</p>
                  <p className={`text-[11px] mt-0.5 ${on ? 'a-text/75' : 'a-text-3'}`}>{opt.hint}</p>
                </button>
              )
            })}
          </div>
        </AdminSection>

        {/* ── Tile Display (icon vs words on the player board) ───────────────── */}
        <AdminSection icon="🔡" title="Tile Display"
          blurb="Whether grid tiles show a category icon or the challenge name."
          summary={<>{currentBoard?.tile_display === 'words' ? 'Words' : 'Icons'}</>}>

          
          
          {(() => {
            const mode = currentBoard?.tile_display === 'words' ? 'words' : 'icon'
            const sampleTasks = (gridTasks.length > 0 ? gridTasks : scopedTasks).slice(0, 3)
            const options = [
              { value: 'icon' as const, label: 'Icons', hint: 'One big category icon per tile' },
              { value: 'words' as const, label: 'Words', hint: 'CATEGORY + shortened title' },
            ]
            return (
              <div className="p-4 rounded-lg border a-border a-surface/50 flex flex-col sm:flex-row sm:items-center gap-5">
                <div className="flex gap-2">
                  {options.map(opt => (
                    <button
                      key={opt.value}
                      onClick={() => { if (mode !== opt.value) updateBoardSettings({ tile_display: opt.value }) }}
                      disabled={timerSaving}
                      className={`px-4 py-3 rounded-lg text-left border transition-colors disabled:opacity-40 ${
                        mode === opt.value
                          ? 'bg-teal-500 border-teal-500 a-text'
                          : 'a-bg a-border a-text-2 hover:border-teal-500'
                      }`}
                    >
                      <p className="text-sm font-bold">{opt.label}</p>
                      <p className={`text-[11px] mt-0.5 ${mode === opt.value ? 'a-text/75' : 'a-text-3'}`}>
                        {opt.hint}
                      </p>
                    </button>
                  ))}
                </div>

                {/* Live preview — the same tile face players see */}
                {sampleTasks.length > 0 && (
                  <div className="flex items-center gap-3">
                    <span className="text-[10px] font-bold a-text-3 uppercase tracking-widest">Preview</span>
                    <div className="flex gap-1.5">
                      {sampleTasks.map(t => (
                        <div
                          key={t.id}
                          className="relative w-[70px] h-[70px] rounded-xl overflow-hidden flex items-center justify-center"
                          style={{ backgroundColor: t.hex_code, boxShadow: `0 3px 10px ${t.hex_code}55` }}
                        >
                          <TileFace task={{ ...t, category_icon: categoryIconOf(t.section_id, t.category) }} display={mode} />
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )
          })()}
        
        </AdminSection>
          </div>
        )}

        {activeTab === 'board' && <section>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <h2 className="text-xl font-bold a-text">Challenges</h2>
            <button onClick={() => setShowForm(!showForm)}
              className="px-4 py-2 bg-teal-600 a-text rounded-lg hover:bg-violet-700 text-sm font-medium transition-colors">
              + Add Challenge
            </button>
          </div>

          {/* ── Section manager (challenge sections group categories) ── */}
          {(() => {
            const currentCS = challengeSections.filter(cs => cs.game_section_id === currentSectionId)
            const currentCats = categories.filter(c => c.section_id === currentSectionId)
            return (
              <div className="mb-5">
                <div className="flex items-center gap-2 mb-2">
                  <button
                    onClick={() => setShowChallengeSectionManager(v => !v)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors flex items-center gap-1.5 ${
                      showChallengeSectionManager ? 'bg-teal-100/50 text-teal-600 border border-violet-700' : 'a-surface/10 a-text-2 hover:a-surface/15 hover:a-text'
                    }`}
                  >
                    ▤ Sections ({currentCS.length})
                  </button>
                  {currentCS.map(cs => (
                    <span key={cs.id} className="px-2.5 py-1 bg-teal-100/40 border border-violet-700 text-teal-500 rounded-lg text-xs font-bold">
                      {cs.name}
                    </span>
                  ))}
                </div>

                {showChallengeSectionManager && (
                  <div className="bg-gray-800/60 border a-border rounded-xl p-4 mb-4">
                    <p className="text-xs font-black a-text-2 uppercase tracking-widest mb-3">Manage Sections</p>

                    {/* Existing sections */}
                    <div className="flex flex-col gap-2 mb-3">
                      {currentCS.length === 0 ? (
                        <p className="text-xs a-text-2 italic">No sections yet — create one below to group your categories.</p>
                      ) : (
                        currentCS.map(cs => {
                          const assignedCats = currentCats.filter(c => c.challenge_section_id === cs.id)
                          return (
                            <div key={cs.id} className="a-surface border a-border rounded-lg px-3 py-2">
                              <div className="flex items-center gap-2 mb-1.5">
                                {renamingCSId === cs.id ? (
                                  <input
                                    autoFocus
                                    value={renamingCSName}
                                    onChange={e => setRenamingCSName(e.target.value)}
                                    onBlur={() => renameChallengeSection(cs.id, renamingCSName)}
                                    onKeyDown={e => {
                                      if (e.key === 'Enter') renameChallengeSection(cs.id, renamingCSName)
                                      if (e.key === 'Escape') setRenamingCSId(null)
                                    }}
                                    className="flex-1 text-sm font-bold a-text bg-transparent border-b border-teal-500 focus:outline-none px-1"
                                  />
                                ) : (
                                  <span className="flex-1 text-sm font-bold a-text">{cs.name}</span>
                                )}
                                <button
                                  onClick={() => { setRenamingCSId(cs.id); setRenamingCSName(cs.name) }}
                                  className="text-xs a-text-2 hover:text-teal-600 transition-colors px-1"
                                >Rename</button>
                                <button
                                  onClick={() => deleteChallengeSection(cs.id)}
                                  className="text-xs text-red-400 hover:text-red-600 transition-colors px-1"
                                >Delete</button>
                              </div>
                              {/* Category assignment */}
                              <div className="flex flex-wrap gap-1.5">
                                {currentCats.length === 0 ? (
                                  <span className="text-xs a-text-2 italic">No categories yet</span>
                                ) : (
                                  currentCats.map(cat => {
                                    const isAssigned = cat.challenge_section_id === cs.id
                                    return (
                                      <button
                                        key={cat.id}
                                        onClick={() => assignCategoryToSection(cat.id, isAssigned ? null : cs.id)}
                                        className={`px-2 py-0.5 rounded text-xs font-bold transition-colors ${
                                          isAssigned
                                            ? 'bg-teal-600 a-text'
                                            : 'a-surface-2 a-text-3 hover:bg-violet-100 hover:text-violet-700'
                                        }`}
                                      >
                                        {cat.name}
                                      </button>
                                    )
                                  })
                                )}
                              </div>
                              {assignedCats.length > 0 && (
                                <p className="text-xs a-text-2 mt-1">
                                  {assignedCats.length} categor{assignedCats.length !== 1 ? 'ies' : 'y'} assigned
                                </p>
                              )}
                            </div>
                          )
                        })
                      )}
                    </div>

                    {/* Create new section */}
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={newChallengeSectionName}
                        onChange={e => setNewChallengeSectionName(e.target.value)}
                        onKeyDown={e => { if (e.key === 'Enter') createChallengeSection() }}
                        placeholder="New section name…"
                        className="flex-1 px-3 py-1.5 rounded-lg border a-border text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                      />
                      <button
                        onClick={createChallengeSection}
                        disabled={!newChallengeSectionName.trim()}
                        className="px-4 py-1.5 bg-teal-600 a-text rounded-lg text-sm font-bold hover:bg-violet-700 disabled:opacity-40"
                      >
                        + Add Section
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )
          })()}

          {/* Category filter chips */}
          {allCategories.length > 0 && (
            <div className="flex gap-2 flex-wrap mb-5">
              <button onClick={() => setCategoryFilter('all')}
                className={`px-3 py-1.5 rounded-full text-xs font-bold transition-all ${categoryFilter === 'all' ? 'bg-teal-600 a-text shadow-lg shadow-teal-100/60 ring-1 ring-teal-500/40' : 'a-surface/10 a-text-2 hover:a-surface/20 hover:a-text'}`}>
                All ({scopedTasks.length})
              </button>
              {allCategories.map(cat => (
                <button key={cat} onClick={() => setCategoryFilter(cat)}
                  className={`px-3 py-1.5 rounded-full text-xs font-bold transition-all ${categoryFilter === cat ? 'bg-teal-600 a-text shadow-lg shadow-teal-100/60 ring-1 ring-teal-500/40' : 'a-surface/10 a-text-2 hover:a-surface/20 hover:a-text'}`}>
                  {cat} ({scopedTasks.filter(t => t.category === cat).length})
                </button>
              ))}
              {scopedTasks.some(t => !t.category) && (
                <button onClick={() => setCategoryFilter('__none__')}
                  className={`px-3 py-1.5 rounded-full text-xs font-bold transition-all ${categoryFilter === '__none__' ? 'bg-teal-600 a-text shadow-lg shadow-teal-100/60 ring-1 ring-teal-500/40' : 'a-surface/10 a-text-2 hover:a-surface/20 hover:a-text'}`}>
                  Uncategorized ({scopedTasks.filter(t => !t.category).length})
                </button>
              )}
            </div>
          )}

          {/* New challenge form */}
          {showForm && (
            <div className="a-surface rounded-xl border a-border p-6 mb-6">
              <h3 className="font-bold a-text mb-4">New Challenge</h3>
              <div className="flex flex-col gap-4">
                <div>
                  <label className="block text-sm font-medium a-text-3 mb-1">Title</label>
                  <input type="text" value={formTitle} onChange={e => setFormTitle(e.target.value)}
                    placeholder="e.g. Water Challenge"
                    className="w-full px-4 py-2 rounded-lg border a-border focus:outline-none focus:ring-2 focus:ring-teal-500" autoFocus />
                </div>
                <div className="flex gap-3">
                  <div className="flex-1">
                    <label className="block text-sm font-medium a-text-3 mb-1">Category</label>
                    <select value={formCategory} onChange={async e => {
                      if (e.target.value === '__new__') {
                        if (!currentSectionId) return
                        const name = await promptAndCreateCategory(currentSectionId)
                        if (name) setFormCategory(name)
                        return
                      }
                      setFormCategory(e.target.value)
                    }}
                      className="w-full px-3 py-2 rounded-lg border a-border focus:outline-none focus:ring-2 focus:ring-teal-500 a-surface">
                      <option value="">— Uncategorized —</option>
                      {categories.filter(c => c.section_id === currentSectionId).map(c => (
                        <option key={c.id} value={c.name}>{c.name}</option>
                      ))}
                      <option value="__new__">+ New category…</option>
                    </select>
                  </div>
                  <div className="w-24">
                    <label className="block text-sm font-medium a-text-3 mb-1">Points</label>
                    <input type="number" step="0.1" value={formPoints} min={0}
                      onChange={e => setFormPoints(Math.max(0, parseFloat(e.target.value) || 0))}
                      className="w-full px-3 py-2 rounded-lg border a-border focus:outline-none focus:ring-2 focus:ring-teal-500 text-center font-bold" />
                  </div>
                </div>
                {/* Type toggle */}
                <div>
                  <label className="block text-sm font-medium a-text-3 mb-2">Card Type</label>
                  <div className="flex rounded-lg overflow-hidden border a-border">
                    <button type="button" onClick={() => setFormTaskType('standard')}
                      title="Photo, video, link, text or versus — choose the inputs in the card editor after creating"
                      className={`flex-1 py-2 text-sm font-bold transition-colors ${formTaskType === 'standard' ? 'bg-teal-600 a-text' : 'a-surface a-text-3 hover:a-surface-2'}`}>
                      Standard
                    </button>
                    <button type="button" onClick={() => setFormTaskType('sign_splice')}
                      title="Teams hunt each letter of their movie title on a different shop sign"
                      className={`flex-1 py-2 text-sm font-bold transition-colors ${formTaskType === 'sign_splice' ? 'bg-teal-600 a-text' : 'a-surface a-text-3 hover:a-surface-2'}`}>
                      Sign Splice
                    </button>
                    <button type="button" onClick={() => setFormTaskType('breakout_hunt')}
                      title="Teams decode 10 puzzles, then photograph each object in the venue"
                      className={`flex-1 py-2 text-sm font-bold transition-colors ${formTaskType === 'breakout_hunt' ? 'bg-teal-600 a-text' : 'a-surface a-text-3 hover:a-surface-2'}`}>
                      Breakout
                    </button>
                  </div>
                </div>
                <div className="flex gap-3">
                  <button onClick={createTask} disabled={formSaving || !formTitle.trim()}
                    className="px-6 py-2 bg-teal-600 a-text rounded-lg hover:bg-violet-700 disabled:opacity-50 text-sm transition-colors">
                    {formSaving ? 'Creating...' : 'Create Challenge'}
                  </button>
                  <button onClick={() => setShowForm(false)}
                    className="px-6 py-2 a-surface-2 a-text-3 rounded-lg hover:bg-gray-300 text-sm transition-colors">
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Grouped gallery — Section → Category → Cards */}
          {scopedTasks.length === 0 ? (
            <p className="a-text-2 text-center py-8 a-surface rounded-xl border a-border">
              No challenges yet. Click "Add Challenge" to create one.
            </p>
          ) : categoryFilter !== 'all' && groupedTasks.length === 0 ? (
            <p className="a-text-2 text-center py-8 a-surface rounded-xl border a-border">
              No challenges in this category.
            </p>
          ) : categoryFilter !== 'all' ? (
            /* Filtered view: flat category rendering */
            <div className="flex flex-col gap-8">
              {groupedTasks.map(group => (
                <CategoryGroupBlock
                  key={group.key}
                  group={group}
                  editingCategoryId={editingCategoryId}
                  setEditingCategoryId={setEditingCategoryId}
                  categoryNamesFor={categoryNamesFor}
                  scanStatsByTask={scanStatsByTask}
                  copiedId={copiedId}
                  boardCountByTask={boardCountByTask}
                  navigate={boardNavigate}
                  saveCategoryInline={boardSaveCategoryInline}
                  applyBulkToCategory={applyBulkToCategory}
                            boardBulk={{ tasks: gridTasks.filter(p => group.key === '__none__' ? !p.category : p.category === group.label), apply: applyBulkToBoardCards }}
                            canEditLibrary={isOwner}
                            canEditTask={canEditTaskOnBoard}
                            categoryIconFor={tasks => categoryIconOf(tasks[0]?.section_id, tasks[0]?.category)}
                            onCategoryIcon={(tasks, label, key) => { const sid = tasks[0]?.section_id; if (sid) void saveCategoryIcon(sid, label, key) }}
                  setTaskPoints={boardSetTaskPoints}
                  renameCategoryByLabel={renameCategoryByLabel}
                  setQrTask={setQrTask}
                  copyLink={copyLink}
                  duplicateTask={duplicateTask}
                  openTileEdit={t => openTileEdit(placementOf(t) ?? t)}
                  deleteTask={deleteTask}
                />
              ))}
            </div>
          ) : (
            /* All: two-level Section → Category rendering */
            <div className="flex flex-col gap-10">
              {groupedByChallengeSections.map(({ cs, groups }) => {
                const hasSections = challengeSections.filter(s => s.game_section_id === currentSectionId).length > 0
                return (
                  <div key={cs?.id ?? '__unassigned__'}>
                    {/* Challenge section header — only shown when sections exist */}
                    {hasSections && (
                      <div className="flex items-center gap-3 mb-4">
                        <h2 className="text-sm font-black a-text-2 uppercase tracking-wider">
                          {cs?.name ?? 'Uncategorized'}
                        </h2>
                        <span className="text-xs a-text-3 font-medium">
                          {groups.reduce((n, g) => n + g.tasks.length, 0)} challenges
                        </span>
                        <div className="flex-1 h-px a-surface/10" />
                      </div>
                    )}
                    {/* Categories within this challenge section */}
                    <div className={`flex flex-col gap-8${hasSections ? ' pl-4' : ''}`}>
                      {groups.length === 0 ? (
                        <p className="a-text-2 text-sm italic">No challenges assigned to this section yet.</p>
                      ) : (
                        groups.map(group => (
                          <CategoryGroupBlock
                            key={group.key}
                            group={group}
                            editingCategoryId={editingCategoryId}
                            setEditingCategoryId={setEditingCategoryId}
                            categoryNamesFor={categoryNamesFor}
                            scanStatsByTask={scanStatsByTask}
                            copiedId={copiedId}
                            boardCountByTask={boardCountByTask}
                            navigate={boardNavigate}
                            saveCategoryInline={boardSaveCategoryInline}
                            applyBulkToCategory={applyBulkToCategory}
                            boardBulk={{ tasks: gridTasks.filter(p => group.key === '__none__' ? !p.category : p.category === group.label), apply: applyBulkToBoardCards }}
                            canEditLibrary={isOwner}
                            canEditTask={canEditTaskOnBoard}
                            categoryIconFor={tasks => categoryIconOf(tasks[0]?.section_id, tasks[0]?.category)}
                            onCategoryIcon={(tasks, label, key) => { const sid = tasks[0]?.section_id; if (sid) void saveCategoryIcon(sid, label, key) }}
                            setTaskPoints={boardSetTaskPoints}
                            renameCategoryByLabel={renameCategoryByLabel}
                            setQrTask={setQrTask}
                            copyLink={copyLink}
                            duplicateTask={duplicateTask}
                            openTileEdit={t => openTileEdit(placementOf(t) ?? t)}
                            deleteTask={deleteTask}
                          />
                        ))
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </section>}

        {/* ── Teams tab ────────────────────────────────────────────────────── */}
        {activeTab === 'teams' && (
        <section>
          {/* Teams for the current board */}
          {(() => {
            const section = sections.find(s => s.id === currentSectionId)
            if (!section) return null
            const sectionTeams = scopedTeams
            return (
              <div key={section.id} className="mb-10">
                {/* Board header */}
                {(() => {
                  const boardMembers = members.filter(m => sectionTeams.some(t => t.id === m.team_id))
                  const observerCount = boardMembers.filter(m => m.role === 'observer').length
                  return (
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 mb-4">
                      <h2 className="text-base font-black a-text uppercase tracking-wider">{section.name}</h2>
                      {activeBoardPointer === section.id && (
                        <span className="text-[10px] font-black a-ok-text a-ok-panel border px-1.5 py-0.5 rounded uppercase">Live</span>
                      )}
                      <span className="text-xs a-text-3 font-medium tabular-nums">
                        {sectionTeams.length} group{sectionTeams.length !== 1 ? 's' : ''} · {boardMembers.length - observerCount} players · {observerCount} observers
                      </span>
                    </div>
                  )
                })()}

                {sectionTeams.length === 0 && (
                  <div className="mb-5 rounded-2xl border-2 border-dashed p-6 text-center" style={{ borderColor: 'var(--a-brand)' }}>
                    <p className="text-lg font-black a-text">No teams yet</p>
                    <p className="text-sm a-text-2 mt-1">Players cannot join until you add at least one team. Type a team name in the box below and press the add button.</p>
                  </div>
                )}

                {/* Toolbar: one box, sorted into sections — reset · add groups · team size · share and score */}
                <div className="mb-5 overflow-hidden rounded-2xl border a-border a-surface">
                  {sectionTeams.length > 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3 md:px-5"
                      style={{ background: 'var(--a-danger-soft)', borderColor: 'color-mix(in srgb, var(--a-danger) 35%, transparent)' }}>
                      <div className="min-w-0">
                        <p className="text-sm font-bold a-danger-text">Reset teams</p>
                        <p className="text-xs a-text-2">Deletes every group on this board. Other boards are unaffected.</p>
                      </div>
                      <button onClick={resetTeams} disabled={resettingTeams} className="a-btn a-btn-solid-danger w-full text-sm md:w-auto">
                        <Ico d="reset" />{resettingTeams ? 'Resetting…' : 'Reset teams'}
                      </button>
                    </div>
                  )}

                  {/* Add groups */}
                  <div className="grid gap-3 border-b a-border px-4 py-4 md:grid-cols-[13rem_minmax(0,1fr)] md:items-center md:gap-6 md:px-5">
                    <div>
                      <h3 className="text-sm font-bold a-text">Add groups</h3>
                      <p className="mt-0.5 text-xs a-text-3">One at a time, or many at once.</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <div className="grid w-full grid-cols-[minmax(0,1fr)_7.5rem] gap-2 md:flex md:w-auto md:min-w-[22rem] md:flex-1">
                        <input
                          type="text"
                          value={newGroupName}
                          onChange={e => setNewGroupName(e.target.value)}
                          onKeyDown={e => { if (e.key === 'Enter') createGroup(section.id) }}
                          placeholder="Group name"
                          className="min-w-0 rounded-lg border a-border a-surface-2 px-3 py-2 text-sm a-text focus:border-teal-500 focus:outline-none md:flex-1"
                        />
                        <input
                          type="text"
                          inputMode="numeric"
                          pattern="[0-9]*"
                          maxLength={4}
                          value={newGroupPassword}
                          onChange={e => setNewGroupPassword(e.target.value.replace(/\D/g, '').slice(0, 4))}
                          onKeyDown={e => { if (e.key === 'Enter') createGroup(section.id) }}
                          placeholder="4-digit PIN"
                          aria-label="4-digit PIN"
                          className="w-full rounded-lg border a-border a-surface-2 px-2 py-2 text-center font-mono text-sm a-text focus:border-teal-500 focus:outline-none md:w-28"
                        />
                        <button
                          onClick={() => createGroup(section.id)}
                          disabled={!newGroupName.trim() || newGroupPassword.length !== 4}
                          className="a-btn a-btn-solid-brand col-span-2 !py-2 text-sm md:col-span-1"
                        >
                          <Ico d="plus" />Add group
                        </button>
                      </div>
                      <button
                        onClick={() => {
                          const n = parseInt(prompt('How many groups to bulk create?', '16') ?? '', 10)
                          if (Number.isFinite(n) && n > 0) bulkCreateGroups(section.id, n)
                        }}
                        className="a-btn a-btn-outline-brand w-full !py-2 text-sm md:w-auto"
                      >
                        <Ico d="stack" />Bulk create
                      </button>
                    </div>
                  </div>

                  {/* Team size */}
                  <details className="group border-b a-border">
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3.5 md:px-5 [&::-webkit-details-marker]:hidden">
                      <span className="min-w-0">
                        <span className="text-sm font-bold a-text">Team size</span>
                        <span className="ml-2 text-xs a-text-3">{section.max_team_players ?? 1} player{(section.max_team_players ?? 1) !== 1 ? 's' : ''} · {section.max_team_observers ?? 9} observers per group</span>
                      </span>
                      <span className="flex-none text-xs font-bold group-open:hidden" style={{ color: "var(--a-brand)" }}>Edit</span>
                      <span className="hidden flex-none text-xs font-bold a-text-3 group-open:inline">Hide</span>
                    </summary>
                    <div className="flex flex-wrap items-center gap-x-8 gap-y-3 px-4 pb-4 md:px-5">
                      {([
                        ['max_team_players', 'Players', 1, 1],
                        ['max_team_observers', 'Observers', 9, 0],
                      ] as const).map(([field, label, fallback, min]) => {
                        const value = section[field] ?? fallback
                        const step = (d: number) => {
                          const n = Math.min(20, Math.max(min, value + d))
                          if (n !== value) updateBoardSettings({ [field]: n })
                        }
                        return (
                          <div key={field} className="flex w-full items-center justify-between gap-3 md:w-auto md:justify-start">
                            <span className="text-xs font-semibold a-text-2">{label}</span>
                            <div className="flex items-center rounded-full border a-border a-surface-2 p-0.5">
                              <button type="button" onClick={() => step(-1)} disabled={value <= min} aria-label={`Fewer ${label.toLowerCase()}`}
                                className="grid h-8 w-8 place-items-center rounded-full text-base font-bold a-text-2 transition active:scale-90 disabled:opacity-30">−</button>
                              <input
                                key={`${section.id}-${value}`}
                                type="number"
                                min={min}
                                max={20}
                                defaultValue={value}
                                aria-label={`${label} per team`}
                                onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
                                onBlur={e => {
                                  const n = Math.min(20, Math.max(min, Math.round(Number(e.target.value))))
                                  if (!Number.isFinite(n)) { e.target.value = String(value); return }
                                  e.target.value = String(n)
                                  if (n !== value) updateBoardSettings({ [field]: n })
                                }}
                                className="w-9 bg-transparent text-center font-mono text-sm font-bold a-text focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                              />
                              <button type="button" onClick={() => step(1)} disabled={value >= 20} aria-label={`More ${label.toLowerCase()}`}
                                className="grid h-8 w-8 place-items-center rounded-full text-base font-bold a-text-2 transition active:scale-90 disabled:opacity-30">+</button>
                            </div>
                          </div>
                        )
                      })}
                      <button
                        type="button"
                        onClick={() => {
                          try {
                            localStorage.setItem('bingo-default-team-size', JSON.stringify({
                              players: section.max_team_players ?? 1,
                              observers: section.max_team_observers ?? 9,
                            }))
                          } catch { /* storage blocked — nothing saved */ }
                          setTeamSizeSaved(true)
                          setTimeout(() => setTeamSizeSaved(false), 2000)
                        }}
                        title="New boards will start with these team sizes (saved in this browser only)"
                        className="a-btn a-btn-ghost w-full !py-2 text-sm md:ml-auto md:w-auto"
                      >
                        <Ico d="star" />{teamSizeSaved ? 'Saved as default' : 'Set as default'}
                      </button>
                    </div>
                  </details>

                  {/* Share and score */}
                  <div className="grid gap-3 px-4 py-4 md:grid-cols-[13rem_minmax(0,1fr)] md:items-center md:gap-6 md:px-5">
                    <div>
                      <h3 className="text-sm font-bold a-text">Share and score</h3>
                      <p className="mt-0.5 text-xs a-text-3">For the big screen and bonus points.</p>
                    </div>
                    <div className="grid gap-2 md:flex md:flex-wrap">
                      <button
                        onClick={() => { setShowAllTeamsLink(true); setAllTeamsLinkCopied(false) }}
                        className="a-btn a-btn-ok !py-2 text-sm"
                        title="Share a single live link showing every group and their players"
                      >
                        <Ico d="link" />Live teams link
                      </button>
                      {sectionTeams.length > 0 && (
                        <button
                          onClick={() => { setShowPasswords(true); setPasswordsCopied(false) }}
                          className="a-btn a-btn-brand !py-2 text-sm"
                          title="List every group with its password, to copy and send"
                        >
                          <Ico d="link" />Share passwords
                        </button>
                      )}
                      {sectionTeams.length > 0 && (
                        <button onClick={openBulkBonus} className="a-btn a-btn-live !py-2 text-sm"
                          title="Give one activity's bonus or deduction to many groups at once">
                          <Ico d="star" />Bulk bonus
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* One markup: a table that hugs its content on md+, stacked cards below md */}
                {sectionTeams.length > 0 && (<div className="md:w-full md:max-w-full md:rounded-xl md:border a-border md:a-surface md:overflow-x-auto">
                  <table className="w-full text-sm block md:table">
                    <thead className="hidden md:table-header-group">
                      <tr className="border-b a-border a-surface-2 text-[11px] font-bold a-text-3 uppercase tracking-wide text-left whitespace-nowrap">
                        <th className="px-2.5 py-2">Group</th>
                        <th className="px-2.5 py-2 text-center">PIN</th>
                        <th className="px-2.5 py-2 text-center">Players</th>
                        <th className="px-2.5 py-2 text-center">Observers</th>
                        <th className="px-2.5 py-2 text-center">Tasks</th>
                        <th className="px-2.5 py-2 text-center">Bingo</th>
                        <th className="px-2.5 py-2 text-center">Points</th>
                        <th className="px-2.5 py-2 text-center" title="Bonus points from other games">Bonus</th>
                        <th className="px-2.5 py-2"></th>
                      </tr>
                    </thead>
                    <tbody className="grid gap-2 md:table-row-group">
                      {sectionTeams.map(team => {
                        const teamScans = scans.filter(s => s.team_id === team.id)
                        const sectionGridTasks = boardTasksForSection(section.id)
                        const gridTaskIds = new Set(sectionGridTasks.map(t => t.id))
                        // A card placed in several boxes on this board completes
                        // per box (scan.board_card_id); scans from before that
                        // column existed have none and still count toward every
                        // box sharing their task_id — see
                        // supabase/scan-completion/20260910_scan_board_card_id.sql.
                        const completedPlacementIds = new Set(
                          teamScans.filter(s => s.completed && s.board_card_id).map(s => s.board_card_id as string),
                        )
                        const legacyCompletedTaskIds = new Set(
                          teamScans.filter(s => s.completed && !s.board_card_id && gridTaskIds.has(s.task_id)).map(s => s.task_id),
                        )
                        const completedPlacements = sectionGridTasks.filter(t =>
                          completedPlacementIds.has(t.placementId) || legacyCompletedTaskIds.has(t.id),
                        )
                        const completedCount = completedPlacements.length
                        const completedIds = new Set(completedPlacements.map(t => t.placementId))
                        const teamSlots = buildBingoSlots(sectionGridTasks)
                        const teamLineSlots = teamSlots.map(t => t ? { ...t, id: t.placementId } : null)
                        const teamBingoLines = completedBingoLines(teamLineSlots, completedIds).length
                        // Tile points replayed in completion order so each
                        // bingo line lifts the total standing at the moment it
                        // landed, plus any contest bonuses this team won in
                        // duels — the latter is a defender's only scoring
                        // record, and is added after rather than scaled.
                        const teamCompletedAt = new Map<string, number>()
                        for (const sc of teamScans) {
                          if (!sc.completed) continue
                          const when = sc.completed_at ? Date.parse(sc.completed_at) : 0
                          const key = sc.board_card_id ?? sc.task_id
                          teamCompletedAt.set(key, Math.min(teamCompletedAt.get(key) ?? Infinity, when))
                        }
                        const pointsEarned = scoreWithBingoLines(
                          completedPlacements.map(t => ({
                            id: t.placementId,
                            points: boxPoints({ ...t, placement_id: t.placementId }, teamScans, currentBoard),
                            at: teamCompletedAt.get(t.placementId) ?? teamCompletedAt.get(t.id) ?? 0,
                          })),
                          teamLineSlots,
                        ).total + (duelBonuses.get(team.id) ?? 0)
                        const roleColumns = [
                          { key: 'player', label: 'Players', people: members.filter(m => m.team_id === team.id && m.role !== 'observer'), cap: section.max_team_players ?? 1 },
                          { key: 'observer', label: 'Observers', people: members.filter(m => m.team_id === team.id && m.role === 'observer'), cap: section.max_team_observers ?? 9 },
                        ]
                        const pinInput = (cls: string) => (
                          <input
                            type="text"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            maxLength={4}
                            defaultValue={team.password}
                            placeholder="PIN"
                            aria-label={`${team.name} PIN`}
                            key={`${team.id}-pwd-${team.password}`}
                            onBlur={e => {
                              const v = e.target.value.replace(/\D/g, '').slice(0, 4)
                              if (v !== team.password) updateTeam(team.id, { password: v })
                              e.target.value = v
                            }}
                            onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
                            className={`px-1.5 py-1 rounded-lg border font-mono text-base font-black tracking-[0.2em] text-center a-text a-surface-2 focus:outline-none focus:border-teal-500 ${team.password ? cls : 'border-amber-500'}`}
                            title={team.password ? 'Team password' : 'Not set — enter a 4-digit password'}
                          />
                        )
                        return (
                          <tr key={team.id} className="grid grid-cols-3 gap-x-4 gap-y-3 p-3 rounded-xl border a-border a-surface md:table-row md:p-0 md:rounded-none md:border-0 md:border-t md:bg-transparent">
                            {/* Photo + name (+ PIN on phone) */}
                            <td className="col-span-3 md:px-2.5 md:py-2 md:align-middle">
                              <div className="flex items-center gap-2.5">
                                <div className="relative group/photo shrink-0">
                                  <label
                                    className={`block ${team.photo_url ? 'w-9 h-9 rounded-full' : 'w-24 h-12 rounded-xl'} overflow-hidden border-2 ${team.photo_url ? 'border-teal-500/60' : 'border-dashed a-border'} a-surface-2 cursor-pointer hover:border-teal-500 transition-colors ${uploadingTeamPhoto === team.id ? 'opacity-60' : ''}`}
                                    title={team.photo_url ? 'Click or drop a photo to replace' : 'Choose a photo or drop it here'}
                                  >
                                    {team.photo_url ? (
                                      <img src={team.photo_url} alt={`${team.name} photo`} className="w-full h-full object-cover" />
                                    ) : (
                                      <div className="w-full h-full flex flex-col items-center justify-center gap-0.5 a-text-3 text-[10px] font-bold leading-tight text-center px-1">
                                        {uploadingTeamPhoto === team.id ? 'Uploading…' : <><Ico d="plus" className="w-3.5 h-3.5" />Drop photo</>}
                                      </div>
                                    )}
                                    <input
                                      type="file"
                                      accept="image/*"
                                      className="hidden"
                                      disabled={uploadingTeamPhoto === team.id}
                                      onChange={e => {
                                        const f = e.target.files?.[0]
                                        e.target.value = ''
                                        if (f) uploadTeamPhoto(team.id, f)
                                      }}
                                    />
                                  </label>
                                  {team.photo_url && uploadingTeamPhoto !== team.id && (
                                    <button
                                      type="button"
                                      onClick={() => removeTeamPhoto(team.id)}
                                      className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-red-500 text-white text-[10px] font-bold leading-none flex items-center justify-center md:opacity-0 md:group-hover/photo:opacity-100 transition-opacity shadow"
                                      title="Remove photo"
                                    >
                                      &times;
                                    </button>
                                  )}
                                </div>
                                <input
                                  type="text"
                                  defaultValue={team.name}
                                  aria-label="Group name"
                                  key={`${team.id}-name-${team.name}`}
                                  onBlur={e => {
                                    const v = e.target.value.trim()
                                    if (v && v !== team.name) updateTeam(team.id, { name: v })
                                    else e.target.value = team.name
                                  }}
                                  onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
                                  className="min-w-0 w-full md:w-36 px-1.5 py-1 -mx-1.5 rounded border border-transparent hover:border-[var(--a-border)] focus:border-teal-500 focus:outline-none font-semibold a-text bg-transparent text-sm"
                                />
                                <span className="md:hidden">{pinInput('w-20 a-border')}</span>
                              </div>
                            </td>
                            {/* PIN (laptop) */}
                            <td className="hidden md:table-cell px-2.5 py-2 align-middle text-center">
                              {pinInput('w-[4.75rem] a-border')}
                            </td>
                            {/* Players, then Observers: count only, click to show names */}
                            {roleColumns.map(({ key, label, people, cap }) => {
                              // Red only when OVER the limit; exactly full is normal.
                              const tone = people.length > cap ? 'var(--a-danger)' : people.length === cap ? 'var(--a-brand)' : 'var(--a-text-2)'
                              const count = (
                                <>
                                  <span className="md:hidden text-[10px] font-bold a-text-3 uppercase mr-1">{label}</span>
                                  <span className="font-mono text-xs font-bold px-1.5 py-0.5 rounded-md border"
                                    style={{ color: tone, borderColor: `color-mix(in srgb, ${tone} 40%, transparent)` }}>
                                    {people.length}/{cap}
                                  </span>
                                </>
                              )
                              const chip = key === 'observer'
                                ? { background: 'var(--a-info-soft)', color: 'var(--a-info)' }
                                : { background: 'var(--a-brand-soft)', color: 'var(--a-brand)' }
                              return (
                                <td key={key} className={`${key === 'player' ? 'col-span-1' : 'col-span-2'} md:px-2.5 md:py-2 md:align-middle md:text-center whitespace-nowrap`}>
                                  {people.length === 0 ? <span className="inline-flex items-center">{count}</span> : (
                                    <details className="a-details group/d md:inline-block">
                                      <summary className="inline-flex items-center gap-1 select-none">
                                        {count}
                                        <Ico d="chev" className="w-3 h-3 a-text-3 transition-transform group-open/d:rotate-90" />
                                      </summary>
                                      <div className="flex flex-wrap gap-1 mt-1.5 whitespace-normal md:max-w-[16rem] md:justify-center">
                                        {people.map(m => (
                                          <span key={m.id} className="inline-flex items-center gap-0.5 max-w-[9rem] pl-2 pr-0.5 py-0.5 rounded-full text-[11px] font-semibold" style={chip}>
                                            <span className="truncate">{m.name}</span>
                                            <details className="a-details relative">
                                              <summary className="w-5 h-5 grid place-items-center rounded-full" title={`Move or remove ${m.name}`} aria-label={`Move or remove ${m.name}`}>
                                                <Ico d="dots" className="w-3 h-3" />
                                              </summary>
                                              <div className="a-menu max-h-64 overflow-y-auto">
                                                <div className="px-2 py-1 a-text-3 text-[10px] uppercase font-bold">Move to</div>
                                                {sectionTeams.filter(t => t.id !== team.id).map(t => (
                                                  <button key={t.id} onClick={e => { closeMenu(e); moveMember(m.id, t.id) }}><Ico d="move" />{t.name}</button>
                                                ))}
                                                <button onClick={e => { closeMenu(e); removeMember(m.id, m.name, team.name) }} className="a-danger-text border-t a-border mt-1">
                                                  <Ico d="trash" />Remove
                                                </button>
                                              </div>
                                            </details>
                                          </span>
                                        ))}
                                      </div>
                                    </details>
                                  )}
                                </td>
                              )
                            })}
                            {/* Tasks · Bingo · Points */}
                            {([
                              ['Tasks', <>{completedCount}<span className="a-text-3 font-normal">/{sectionGridTasks.length}</span></>, 'a-text'],
                              ['Bingo', teamBingoLines, 'a-live'],
                              ['Pts', pointsEarned.toFixed(2), 'a-text-2'],
                            ] as const).map(([label, value, tone]) => (
                              <td key={label} className="md:px-2.5 md:py-2 md:align-middle md:text-center whitespace-nowrap">
                                <span className="md:hidden text-[10px] font-bold a-text-3 uppercase mr-1">{label}</span>
                                <span className={`font-mono tabular-nums text-sm font-bold ${tone}`}>{value}</span>
                              </td>
                            ))}
                            {/* Bonus: total / Add on top, Deduct below */}
                            <td className="col-span-3 md:px-2.5 md:py-2 md:align-middle md:text-center whitespace-nowrap">
                              <div className="inline-flex flex-col gap-1.5">
                                <button
                                  onClick={() => openBonusModal(team)}
                                  title="Edit bonus points — add activities and points for each"
                                  className={`a-btn font-mono min-w-[3.5rem] ${(team.bonus_points ?? 0) !== 0 ? 'a-btn-live' : 'a-btn-ghost'}`}
                                >
                                  {(team.bonus_points ?? 0) !== 0
                                    ? (team.bonus_points > 0 ? `+${team.bonus_points}` : team.bonus_points)
                                    : <><Ico d="plus" />Add</>}
                                  {(team.bonus_breakdown ?? []).length > 0 && (
                                    <span className="a-text-3 font-normal font-sans">({team.bonus_breakdown.length})</span>
                                  )}
                                </button>
                                {/* Same sheet as Add, opened with a minus row ready — for
                                    penalties and corrections. */}
                                <button
                                  onClick={() => openBonusModal(team, 'deduct')}
                                  title="Deduct points — add a penalty or correction line"
                                  className="a-btn a-btn-danger"
                                >
                                  <Ico d="minus" />Deduct
                                </button>
                              </div>
                            </td>
                            {/* Actions */}
                            <td className="col-span-3 md:px-2.5 md:py-2 md:align-middle whitespace-nowrap">
                              <div className="flex items-center gap-1.5 md:justify-end">
                                <a
                                  href={`/bingo-dash/team/${team.id}/members`}
                                  target="_blank"
                                  rel="noopener"
                                  className="a-btn a-btn-ok flex-1 md:flex-none"
                                  title="Open this group's live player list: see who the players and observers are, and remove someone who is offline"
                                >
                                  <Ico d="qr" />Players &amp; Observers
                                </a>
                                <details className="a-details relative">
                                  <summary className="a-btn a-btn-ghost px-2" aria-label={`More actions for ${team.name}`}>
                                    <Ico d="dots" />
                                  </summary>
                                  <div className="a-menu">
                                    <label className="cursor-pointer">
                                      <Ico d="board" />
                                      <select
                                        value=""
                                        onChange={e => { if (e.target.value) { closeMenu(e); moveTeamToSection(team.id, e.target.value) } }}
                                        className="flex-1 min-w-0 bg-transparent outline-none cursor-pointer"
                                      >
                                        <option value="">Move to board…</option>
                                        {myBoards.filter(b => b.id !== team.section_id).map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                                      </select>
                                    </label>
                                    <button
                                      onClick={e => { closeMenu(e); resetTeamScore(team.id, team.name) }}
                                      disabled={completedCount === 0 && (team.bonus_points ?? 0) === 0}
                                      className="a-live disabled:opacity-40"
                                      title="Reset this team's scans, photo submissions, and bonus points"
                                    >
                                      <Ico d="reset" />Reset score
                                    </button>
                                    <button
                                      onClick={e => { closeMenu(e); resetTeamGames(team.id, team.name) }}
                                      className="a-live"
                                      title="Clear this team's cooperative games so they can be played again"
                                    >
                                      <Ico d="reset" />Reset games
                                    </button>
                                    <button onClick={e => { closeMenu(e); deleteTeam(team.id, team.name) }} className="a-danger-text">
                                      <Ico d="trash" />Delete group
                                    </button>
                                  </div>
                                </details>
                              </div>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>)}
              </div>
            )
          })()}
        </section>
        )}

        {/* ── Submissions tab ──────────────────────────────────────────────── */}
        {activeTab === 'submissions' && (() => {
        const filteredSubmissions = photoSubmissions.filter(sub => {
          if (submissionStatusFilter !== 'all' && sub.status !== submissionStatusFilter) return false
          if (submissionBoardFilter === 'current') {
            const subTeam = teams.find(t => t.id === sub.team_id)
            if (!subTeam || subTeam.section_id !== currentSectionId) return false
          }
          if (submissionTeamFilter && sub.team_id !== submissionTeamFilter) return false
          if (submissionTaskFilter && sub.task_id !== submissionTaskFilter) return false
          return true
        })
        // Dropdown choices: only groups / cards that have sent something (on the boards in view).
        const inBoardScope = photoSubmissions.filter(sub =>
          submissionBoardFilter !== 'current' || teams.find(t => t.id === sub.team_id)?.section_id === currentSectionId)
        const teamChoices = [...new Set(inBoardScope.map(x => x.team_id))]
          .map(id => ({ id, name: teams.find(t => t.id === id)?.name ?? 'Unknown team' }))
          .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
        const taskChoices = [...new Set(inBoardScope.map(x => x.task_id))]
          .map(id => ({ id, name: tasks.find(t => t.id === id)?.title ?? 'Unknown challenge' }))
          .sort((a, b) => a.name.localeCompare(b.name))
        const selectedSubs = filteredSubmissions.filter(s => selectedSubmissionIds.has(s.id))
        const actionTargets = selectedSubs.length > 0 ? selectedSubs : filteredSubmissions
        const allVisibleSelected = filteredSubmissions.length > 0 && filteredSubmissions.every(s => selectedSubmissionIds.has(s.id))
        const someVisibleSelected = filteredSubmissions.some(s => selectedSubmissionIds.has(s.id))
        const actionLabelSuffix = selectedSubs.length > 0 ? `${selectedSubs.length} selected` : `all ${filteredSubmissions.length}`
        return (
        <section>
          <div className="mb-4 flex items-start justify-between gap-4 flex-wrap">
            <div>
              <h2 className="text-xl font-bold a-text mb-1">Approvals</h2>
              <p className="text-xs a-text-3">Everything teams send for approval — photos, videos, links, typed answers and battle results. Tick a card to act on it specifically — otherwise actions apply to every submission in view.</p>
            </div>
          </div>

          {/* Selection + bulk action bar */}
          <div className="mb-4 flex flex-wrap items-center gap-3 p-3 rounded-xl border a-border a-surface-2">
            <label className="flex items-center gap-2 text-xs font-bold a-text cursor-pointer select-none">
              <input
                type="checkbox"
                checked={allVisibleSelected}
                ref={el => { if (el) el.indeterminate = !allVisibleSelected && someVisibleSelected }}
                onChange={e => setAllSubmissionsSelected(filteredSubmissions, e.target.checked)}
                disabled={filteredSubmissions.length === 0}
                className="w-4 h-4 accent-teal-500"
              />
              Select all
            </label>
            {selectedSubs.length > 0 && (
              <button
                onClick={() => setSelectedSubmissionIds(new Set())}
                className="text-xs a-text-2 hover:a-text underline"
              >
                Clear ({selectedSubs.length})
              </button>
            )}
            <div className="flex-1" />
            {!downloadOnly && <button
              onClick={() => bulkSetStatus(actionTargets, 'approved')}
              disabled={bulkActioning || actionTargets.length === 0}
              className="px-4 py-2 rounded-lg text-xs font-bold bg-green-500 a-text hover:bg-green-600 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              ✓ Approve {actionLabelSuffix}
            </button>}
            {!downloadOnly && <button
              onClick={() => bulkSetStatus(actionTargets, 'rejected')}
              disabled={bulkActioning || actionTargets.length === 0}
              className="px-4 py-2 rounded-lg text-xs font-bold bg-red-500/20 text-red-300 border border-red-500/30 hover:bg-red-500/30 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              ✗ Reject {actionLabelSuffix}
            </button>}
            <button
              onClick={() => downloadSubmissionsZip(actionTargets)}
              disabled={downloadingZip || actionTargets.length === 0}
              className="px-4 py-2 rounded-lg text-xs font-bold bg-teal-500 a-text hover:bg-teal-600 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              title="Download these images as a ZIP. Filenames are <group>__<station>.jpg, sorted into approved/rejected/pending folders."
            >
              {downloadingZip ? '⏳ Zipping…' : `⬇ Download ${actionLabelSuffix}`}
            </button>
            {!downloadOnly && <button
              onClick={() => {
                // Nothing ticked means "everything in view" — easy to hit by
                // accident, and it wipes a client's photos and their progress.
                const n = actionTargets.length
                if (selectedSubs.length === 0 &&
                    !confirm(`Delete all ${n} submission${n === 1 ? '' : 's'} in view? This also resets those tiles for the teams.`)) return
                bulkDeleteSubmissions(actionTargets)
              }}
              disabled={bulkActioning || actionTargets.length === 0}
              className="px-4 py-2 rounded-lg text-xs font-bold bg-red-600 a-text hover:bg-red-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              title="Permanently delete these submissions and their photos. Resets the team's progress on affected tiles. Use to clear test data."
            >
              🗑 Delete {actionLabelSuffix}
            </button>}
          </div>

          {/* Filters */}
          <div className="flex flex-wrap items-center gap-4 mb-5">
            <div className="flex items-center gap-1 a-surface-2 border a-border rounded-lg p-1">
              {(['pending', 'approved', 'rejected', 'all'] as const).map(s => {
                const count = s === 'all'
                  ? photoSubmissions.length
                  : photoSubmissions.filter(x => x.status === s).length
                return (
                  <button
                    key={s}
                    onClick={() => setSubmissionStatusFilter(s)}
                    className={`px-3 py-1.5 rounded-md text-xs font-bold uppercase tracking-wider transition-colors ${
                      submissionStatusFilter === s
                        ? 'bg-teal-600 a-text'
                        : 'a-text-2 hover:a-text'
                    }`}
                  >
                    {s} <span className="opacity-60">({count})</span>
                  </button>
                )
              })}
            </div>
            <div className="flex items-center gap-1 a-surface-2 border a-border rounded-lg p-1">
              <button
                onClick={() => setSubmissionBoardFilter('all')}
                className={`px-3 py-1.5 rounded-md text-xs font-bold uppercase tracking-wider transition-colors ${
                  submissionBoardFilter === 'all' ? 'bg-teal-600 a-text' : 'a-text-2 hover:a-text'
                }`}
              >
                All boards
              </button>
              <button
                onClick={() => setSubmissionBoardFilter('current')}
                className={`px-3 py-1.5 rounded-md text-xs font-bold uppercase tracking-wider transition-colors ${
                  submissionBoardFilter === 'current' ? 'bg-teal-600 a-text' : 'a-text-2 hover:a-text'
                }`}
              >
                Current board only
              </button>
            </div>
            <select
              value={submissionTeamFilter} onChange={e => setSubmissionTeamFilter(e.target.value)}
              aria-label="Filter by group"
              className="a-surface-2 border a-border rounded-lg px-3 py-2 text-xs font-bold a-text max-w-[14rem]"
            >
              <option value="">All groups</option>
              {teamChoices.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
            <select
              value={submissionTaskFilter} onChange={e => setSubmissionTaskFilter(e.target.value)}
              aria-label="Filter by card"
              className="a-surface-2 border a-border rounded-lg px-3 py-2 text-xs font-bold a-text max-w-[14rem]"
            >
              <option value="">All cards</option>
              {taskChoices.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
            {(submissionTeamFilter || submissionTaskFilter) && (
              <button onClick={() => { setSubmissionTeamFilter(''); setSubmissionTaskFilter('') }}
                className="text-xs a-text-2 hover:a-text underline">Clear filters</button>
            )}
          </div>

          {/* List */}
          {(() => {
            if (filteredSubmissions.length === 0) {
              return (
                <div className="a-surface-2 border a-border rounded-xl p-10 text-center">
                  <div className="text-4xl mb-3">📸</div>
                  <p className="a-text font-bold">
                    {submissionStatusFilter === 'pending' ? 'Nothing waiting for you' : 'No submissions here'}
                  </p>
                  <p className="a-text-3 text-sm mt-1">
                    {submissionStatusFilter === 'pending'
                      ? 'Photos appear here the moment a team submits one.'
                      : `No ${submissionStatusFilter === 'all' ? '' : submissionStatusFilter} submissions${submissionBoardFilter === 'current' ? ' for this board' : ''}.`}
                  </p>
                </div>
              )
            }
            // Breakout Hunt photos arrive as a set of ten from one team, so
            // they are reviewed together rather than scattered through the grid.
            const bundleMap = new Map<string, BingoPhotoSubmission[]>()
            const loose: BingoPhotoSubmission[] = []
            for (const sub of filteredSubmissions) {
              if (!sub.puzzle_id) { loose.push(sub); continue }
              const key = `${sub.team_id}|${sub.task_id}`
              const list = bundleMap.get(key) ?? []
              list.push(sub)
              bundleMap.set(key, list)
            }
            // Everything one team sent for one card is one box. A box shows if any of
            // its rows match the status filter, and then shows ALL its rows.
            const inView = new Set(loose.map(x => x.id))
            const groups = groupSubmissions(photoSubmissions.filter(x => !x.puzzle_id &&
              (submissionBoardFilter !== 'current' || teams.find(t => t.id === x.team_id)?.section_id === currentSectionId)))
              .filter(g => g.all.some(x => inView.has(x.id)))
            const bundles = [...bundleMap.values()].map(list =>
              [...list].sort((a, b) => (a.label ?? '').localeCompare(b.label ?? '', undefined, { numeric: true })))

            return (
              <>
              {bundles.map(list => {
                const first = list[0]
                const bTeam = teams.find(t => t.id === first.team_id)
                const bTask = tasks.find(t => t.id === first.task_id)
                const ticked = list.filter(x => selectedSubmissionIds.has(x.id)).length
                const pending = list.filter(x => x.status === 'pending').length
                return (
                  <div key={`${first.team_id}|${first.task_id}`}
                       className="mb-6 rounded-2xl border-2 a-border a-surface-2 p-3">
                    <div className="flex flex-wrap items-center gap-3 mb-3">
                      <div className="min-w-0">
                        <p className="text-sm font-black a-text truncate">
                          {bTeam?.name ?? 'Unknown team'} · {bTask?.title ?? 'Breakout Hunt'}
                        </p>
                        <p className="text-[11px] a-text-3">
                          {list.length} photos · {pending} awaiting review
                          {ticked > 0 && ` · ${ticked} ticked as wrong`}
                        </p>
                      </div>
                      <div className="flex-1" />
                      {pending > 0 && (
                        <button
                          onClick={() => void settleBundle(list.filter(x => x.status === 'pending'))}
                          disabled={bulkActioning}
                          className="px-4 py-2 rounded-lg text-xs font-bold bg-green-500 a-text hover:bg-green-600 disabled:opacity-40 transition-colors"
                        >
                          {ticked > 0
                            ? `✓ Approve the other ${pending - ticked}, reject ${ticked}`
                            : `✓ Approve all ${pending}`}
                        </button>
                      )}
                    </div>
                    <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))' }}>
                      {list.map(sub => {
                        const isSel = selectedSubmissionIds.has(sub.id)
                        const ring = sub.status === 'approved' ? '#16a34a'
                          : sub.status === 'rejected' ? '#dc2626' : 'var(--a-border)'
                        return (
                          <button
                            key={sub.id}
                            onClick={() => toggleSubmissionSelected(sub.id)}
                            className="rounded-xl overflow-hidden border-2 text-left transition-all"
                            style={{ borderColor: isSel ? '#dc2626' : ring, background: 'var(--a-surface)' }}
                          >
                            <div className="a-surface-2 relative">
                              <SubmissionThumb url={sub.photo_url} fill video={sub.media_type === 'video'} link={sub.media_type === 'link'}
                          versus={sub.media_type === 'versus' ? { opponent: teams.find(t => t.id === sub.opponent_id)?.name ?? 'Unknown team', won: sub.versus_won ?? null } : undefined}
                          text={sub.media_type === 'text'} />
                              {isSel && (
                                <span className="absolute top-1 right-1 text-[10px] font-black text-white bg-red-600 px-1.5 py-0.5 rounded">
                                  WRONG
                                </span>
                              )}
                            </div>
                            <p className="px-2 py-1.5 text-[11px] font-black a-text truncate">
                              {sub.label ?? 'Photo'}
                              {sub.status !== 'pending' && (
                                <span style={{ color: ring }}>{sub.status === 'approved' ? ' ✓' : ' ✗'}</span>
                              )}
                            </p>
                          </button>
                        )
                      })}
                    </div>
                    <p className="a-text-3 text-[10px] mt-2">
                      Tap any photo that is wrong, then approve — untapped photos are approved.
                    </p>
                  </div>
                )
              })}

              <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))' }}>
                {groups.map(g => {
                  const gTask = tasks.find(t => t.id === g.taskId)
                  const gScan = scans.find(x => x.id === g.scanId)
                  return (
                    <SubmissionGroupCard
                      key={g.key}
                      group={g}
                      teamName={teams.find(t => t.id === g.teamId)?.name ?? 'Unknown team'}
                      taskTitle={gTask?.title ?? 'Unknown challenge'}
                      inputs={effectiveInputs(gTask?.task_type, gTask?.completion_inputs)}
                      answerOk={gScan?.answer_ok ?? false}
                      cardChecksAnswer={!!(gTask?.answer_text || gTask?.answer_min != null || parseAnswerBlocks(gTask?.answer_blocks).length > 0)}
                      attempts={g.scanId ? attemptsByScan.get(g.scanId) : undefined}
                      blocks={parseAnswerBlocks(gTask?.answer_blocks)}
                      renderThumb={sub => (
                        <SubmissionThumb url={sub.photo_url} fill video={sub.media_type === 'video'} link={sub.media_type === 'link'}
                          versus={sub.media_type === 'versus' ? { opponent: teams.find(t => t.id === sub.opponent_id)?.name ?? 'Unknown team', won: sub.versus_won ?? null } : undefined}
                          text={sub.media_type === 'text'} />
                      )}
                      selected={selectedSubmissionIds}
                      onSelect={setAllSubmissionsSelected}
                      onSetStatus={(subs, status) => void bulkSetStatus(subs, status)}
                      onUndo={s => void undoSubmission(s)}
                      busy={bulkActioning}
                      readOnly={!!downloadOnly}
                    />
                  )
                })}
              </div>
              </>
            )
          })()}
        </section>
        )
        })()}

      </main>

      {/* ── Slot Picker Modal ───────────────────────────────────────────────── */}
      {slotPickerIndex !== null && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 px-4"
          onClick={() => setSlotPickerIndex(null)}>
          <div className="a-surface rounded-2xl shadow-2xl w-full max-w-sm max-h-[80vh] flex flex-col animate-bounce-in"
            onClick={e => e.stopPropagation()}>
            <div className="px-5 py-4 border-b a-border flex items-center justify-between">
              <div>
                <h3 className="font-bold a-text">Place a challenge</h3>
                <p className="text-xs a-text-2 mt-0.5">Slot {slotPickerIndex + 1} of 25</p>
              </div>
              <button onClick={() => setSlotPickerIndex(null)} className="a-text-2 hover:a-text-3 text-2xl font-light">&times;</button>
            </div>
            {/* Category filter */}
            {allCategories.length > 0 && (
              <div className="px-4 pt-3 flex gap-1.5 flex-wrap">
                <button onClick={() => setSlotPickerFilter('all')}
                  className={`px-2 py-0.5 rounded text-xs font-bold transition-colors ${slotPickerFilter === 'all' ? 'bg-teal-600 a-text' : 'a-surface-2 a-text-3 hover:a-surface-2'}`}>
                  All
                </button>
                {allCategories.map(cat => (
                  <button key={cat} onClick={() => setSlotPickerFilter(cat)}
                    className={`px-2 py-0.5 rounded text-xs font-bold transition-colors ${slotPickerFilter === cat ? 'bg-teal-600 a-text' : 'a-surface-2 a-text-3 hover:a-surface-2'}`}>
                    {cat}
                  </button>
                ))}
              </div>
            )}
            <div className="flex-1 overflow-y-auto divide-y divide-gray-100 py-2">
              {(slotPickerFilter === 'all' ? scopedTasks : scopedTasks.filter(t => t.category === slotPickerFilter))
                .map(task => (
                <button
                  key={task.id}
                  onClick={async () => {
                    await insertIntoGrid(task.id, slotPickerIndex)
                    setSlotPickerIndex(null)
                  }}
                  className="w-full flex items-center gap-3 px-4 py-3 hover:bg-violet-50 transition-colors text-left"
                >
                  <div className="w-5 h-5 rounded-full flex-shrink-0" style={{ backgroundColor: task.hex_code }} />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium a-text truncate">{task.title}</p>
                    {task.category && <p className="text-xs a-text-2 truncate">{task.category}</p>}
                  </div>
                  {(task.points ?? 0) > 0 && (
                    <span className="text-xs font-bold text-teal-500 flex-shrink-0">{task.points} pts</span>
                  )}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ── Tile Edit Modal ──────────────────────────────────────────────────── */}
      {editingTile && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 px-4"
          onClick={() => !tileSaving && setEditingTile(null)}>
          <div className="a-surface rounded-2xl shadow-2xl w-full max-w-md overflow-y-auto max-h-[90vh] animate-bounce-in"
            onClick={e => e.stopPropagation()}>
            <div className="h-16 flex items-center px-6 gap-3" style={{ backgroundColor: tileHex }}>
              <div className="flex-1">
                {tileCategory && <p className="a-text-2 text-[10px] font-black uppercase tracking-widest">{tileCategory}</p>}
                <p className="a-text font-black text-lg leading-tight truncate">{tileTitle || 'Tile Title'}</p>
              </div>
              <button onClick={() => setEditingTile(null)} className="a-text-2 hover:a-text text-2xl font-light">&times;</button>
            </div>
            <div className="p-6 flex flex-col gap-4">
              <p className={`text-xs rounded-lg px-3 py-2 border ${tilePlacementId ? 'border-teal-500/40 bg-teal-500/10 a-text-2' : 'a-border a-surface-2 a-text-3'}`}>
                {tilePlacementId
                  ? (editingTile.is_board_copy
                      ? 'This board has its own copy of this card. Changes apply to this board only.'
                      : 'Saving makes a copy of this card for this board. Changes apply to this board only; the Card Library and other boards are not affected.')
                  : 'Library card. Changes apply to every board that still uses it (boards with their own copy keep theirs).'}
              </p>
              <div>
                <label className="block text-sm font-medium a-text-3 mb-1">Title</label>
                <input type="text" value={tileTitle} onChange={e => setTileTitle(e.target.value)} autoFocus
                  className="w-full px-4 py-2 rounded-lg border a-border focus:outline-none focus:ring-2 focus:ring-teal-500" />
              </div>
              <div className="flex gap-3">
                <div className="flex-1">
                  <label className="block text-sm font-medium a-text-3 mb-1">Category</label>
                  <select value={tileCategory} onChange={async e => {
                    if (e.target.value === '__new__') {
                      const name = await promptAndCreateCategory(editingTile.section_id)
                      if (name) setTileCategory(name)
                      return
                    }
                    setTileCategory(e.target.value)
                  }}
                    className="w-full px-3 py-2 rounded-lg border a-border focus:outline-none focus:ring-2 focus:ring-teal-500 a-surface">
                    <option value="">— Uncategorized —</option>
                    {allCategoryNames().map(name => (
                      <option key={name} value={name}>{name}</option>
                    ))}
                    <option value="__new__">+ New category…</option>
                  </select>
                </div>
                <div className="w-24">
                  <label className="block text-sm font-medium a-text-3 mb-1">Points</label>
                  <input type="number" step="0.1" value={tilePoints} min={0}
                    onChange={e => setTilePoints(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border a-border focus:outline-none focus:ring-2 focus:ring-teal-500 text-center font-bold" />
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium a-text-3 mb-1">Card color</label>
                <div className="flex items-center flex-wrap gap-2">
                  <input type="color" value={/^#[0-9a-f]{6}$/i.test(tileHex) ? tileHex : '#3B82F6'}
                    onChange={e => setTileHex(e.target.value)}
                    aria-label="Card color"
                    className="w-11 h-11 rounded-lg border a-border cursor-pointer bg-transparent p-0.5" />
                  <input type="text" value={tileHex} maxLength={7} spellCheck={false}
                    aria-label="Color code"
                    onChange={e => {
                      let v = e.target.value.trim()
                      if (v && !v.startsWith('#')) v = '#' + v
                      setTileHex(v.toUpperCase())
                    }}
                    className={`w-24 px-2 py-2 rounded-lg border focus:outline-none text-sm font-mono uppercase a-surface ${
                      /^#[0-9a-f]{6}$/i.test(tileHex) ? 'a-border a-text' : 'border-red-500/60 text-red-400'}`} />
                  {['#EF4444', '#F97316', '#EAB308', '#22C55E', '#14B8A6', '#3B82F6', '#8B5CF6', '#EC4899', '#64748B'].map(c => (
                    <button key={c} type="button" onClick={() => setTileHex(c)} aria-label={`Use ${c}`}
                      className="w-8 h-8 rounded-full border-2 transition-transform hover:scale-110"
                      style={{ backgroundColor: c, borderColor: tileHex.toLowerCase() === c.toLowerCase() ? 'var(--a-text)' : 'transparent' }} />
                  ))}
                </div>
                <p className="text-[11px] a-text-3 mt-1">Shows on the player board and the sample board.</p>
              </div>
              <div>
                <label className="block text-sm font-medium a-text-3 mb-1">Board icon</label>
                <button type="button" onClick={() => setShowIconPicker(v => !v)}
                  className="w-full flex items-center gap-3 px-3 py-2 rounded-lg border a-border hover:border-teal-500 transition-colors text-left"
                  aria-expanded={showIconPicker}>
                  <span className="w-10 h-10 rounded-lg flex items-center justify-center text-white flex-shrink-0" style={{ backgroundColor: tileHex }}>
                    <CategoryIcon category={tileCategory} iconKey={tileIcon ?? categoryIconOf(editingTile.section_id, tileCategory)} className="w-6 h-6" />
                  </span>
                  <span className="flex-1 text-sm a-text-3">{tileIcon ? 'Custom icon' : 'Auto (category icon)'}</span>
                  <span className="text-xs font-bold text-teal-600">{showIconPicker ? 'Hide' : 'Change'}</span>
                </button>
                {showIconPicker && (
                  <div className="mt-3">
                    <TileIconPicker compact value={tileIcon} category={tileCategory} color={tileHex}
                      onChange={key => { setTileIcon(key); setShowIconPicker(false) }} />
                  </div>
                )}
              </div>
              {tilePlacementId && (
                <button type="button" disabled={tileSaving}
                  onClick={async () => {
                    setTileSaving(true)
                    try {
                      const id = await ensureBoardCopy(tilePlacementId)
                      await fetchAll()
                      setEditingTile(null)
                      navigate(`/bingo-dash/admin/task/${id}?from=board&box=${tilePlacementId}`)
                    } catch (err) {
                      notify('Could not open the card: ' + (err instanceof Error ? err.message : 'Unknown error'), 'error')
                    } finally { setTileSaving(false) }
                  }}
                  className="text-left px-4 py-2.5 rounded-lg border a-border hover:border-teal-500 text-sm font-bold a-text-2 transition-colors disabled:opacity-50">
                  Edit instructions, photos, answers… <span className="text-xs font-normal a-text-3">(this board's copy)</span>
                </button>
              )}
              <div className="flex gap-3 pt-2">
                <button onClick={saveTile} disabled={tileSaving || !tileTitle.trim()}
                  className="flex-1 py-2.5 bg-teal-600 a-text rounded-xl font-bold hover:bg-violet-700 disabled:opacity-50 transition-colors">
                  {tileSaving ? 'Saving...' : 'Save Changes'}
                </button>
                <button onClick={() => setEditingTile(null)} disabled={tileSaving}
                  className="px-5 py-2.5 a-surface-2 a-text-3 rounded-xl font-bold hover:a-surface-2 transition-colors">
                  Cancel
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── QR Modal ────────────────────────────────────────────────────────── */}
      {qrTask && (
        <div className="fixed inset-0 bg-black flex items-center justify-center z-50 cursor-pointer" onClick={() => setQrTask(null)}>
          <button onClick={() => setQrTask(null)} className="absolute top-6 right-8 a-text-2 hover:a-text text-5xl font-light z-10">&times;</button>
          <div className="absolute top-6 left-0 right-0 text-center a-text-3 text-lg">Tap anywhere to go back</div>
          <div className="a-surface rounded-3xl p-10 flex flex-col items-center gap-6 max-w-lg mx-4 cursor-default animate-bounce-in" onClick={e => e.stopPropagation()}>
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl" style={{ backgroundColor: qrTask.hex_code }} />
              <h2 className="text-3xl font-black a-text">{qrTask.title}</h2>
            </div>
            <p className="a-text-2 font-medium uppercase tracking-wider text-sm">{qrTask.color} Challenge — Scan with phone camera</p>
            <div className="a-surface p-4 rounded-2xl">
              <QRCodeSVG value={`${window.location.origin}/bingo-dash/task/${qrTask.id}`} size={400} level="H" />
            </div>
            <p className="text-xs a-text-2 font-mono break-all text-center">
              {window.location.origin}/bingo-dash/task/{qrTask.id}
            </p>
            <button onClick={() => setQrTask(null)} className="px-8 py-4 a-surface a-text rounded-2xl hover:bg-gray-700 transition-all text-lg font-bold hover:scale-105 active:scale-95">
              &larr; Back to Challenges
            </button>
          </div>
        </div>
      )}

      {/* ── Section Manager Modal ───────────────────────────────────────────── */}
      {showSectionManager && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 px-4"
          onClick={() => setShowSectionManager(false)}>
          <div className="a-surface rounded-2xl shadow-2xl w-full max-w-md overflow-y-auto max-h-[90vh] animate-bounce-in"
            onClick={e => e.stopPropagation()}>
            <div className="px-4 sm:px-6 py-4 border-b a-border flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold a-text">Sections</h3>
                <p className="text-xs a-text-2 mt-0.5">Each section is an independent game at a different location.</p>
              </div>
              <button onClick={() => setShowSectionManager(false)} className="a-text-2 hover:a-text-3 text-2xl font-light">&times;</button>
            </div>
            <div className="p-6 flex flex-col gap-3">
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newSectionName}
                  onChange={e => setNewSectionName(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') createSection() }}
                  placeholder="New section name (e.g. Klang Hunt)"
                  className="flex-1 px-3 py-2 rounded-lg border a-border focus:outline-none focus:ring-2 focus:ring-teal-500 text-sm"
                />
                <button onClick={() => createSection()} disabled={!newSectionName.trim()}
                  className="px-4 py-2 bg-teal-600 a-text rounded-lg text-sm font-bold hover:bg-violet-700 disabled:opacity-40">
                  Add
                </button>
              </div>
              <div className="divide-y divide-gray-100 border a-border rounded-lg">
                {myBoards.map(s => {
                  const taskCount = tasks.filter(t => t.section_id === s.id).length
                  const teamCount = teams.filter(t => t.section_id === s.id).length
                  return (
                    <div key={s.id} className={`p-3 ${s.game_started ? 'bg-green-50' : ''}`}>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          defaultValue={s.name}
                          key={`${s.id}-${s.name}`}
                          onBlur={e => { if (e.target.value.trim() !== s.name) renameSection(s.id, e.target.value) }}
                          onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
                          className="flex-1 px-2 py-1 rounded border border-transparent hover:a-border focus:border-teal-500 focus:outline-none text-sm font-medium bg-transparent"
                        />
                        <span className="text-xs a-text-2 flex-shrink-0">{taskCount} cards · {teamCount} teams</span>
                        <button onClick={() => deleteSection(s.id)}
                          className="text-xs text-red-400 hover:text-red-600 px-1.5 py-1 flex-shrink-0 disabled:opacity-30"
                          disabled={myBoards.length <= 1}>
                          Delete
                        </button>
                      </div>
                      <div className="flex items-center gap-2 mt-2">
                        <button
                          onClick={() => toggleSectionGameStarted(s.id, !s.game_started)}
                          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-black transition-all ${
                            s.game_started
                              ? 'bg-green-500 a-text hover:bg-red-500'
                              : 'a-surface-2 a-text-3 hover:bg-green-500 hover:a-text'
                          }`}
                        >
                          <span>{s.game_started ? '● LIVE' : '■ Locked'}</span>
                        </button>
                        <span className="text-[11px] a-text-2">
                          {s.game_started ? 'Players can access the board' : 'Players see waiting screen'}
                        </span>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Share passwords: every group of this board with its PIN ───────── */}
      {showPasswords && (() => {
        const list = teams.filter(tm => tm.section_id === currentSectionId)
          .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
        const text = list.map(tm => `${tm.name}: ${tm.password || '(not set)'}`).join('\n')
        const copy = () => {
          void navigator.clipboard.writeText(text).then(() => { setPasswordsCopied(true); setTimeout(() => setPasswordsCopied(false), 2000) })
        }
        return (
          <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 px-4" onClick={() => setShowPasswords(false)}>
            <div className="a-surface rounded-2xl shadow-2xl w-full max-w-md max-h-[90vh] flex flex-col animate-bounce-in" onClick={e => e.stopPropagation()}>
              <div className="px-5 py-4 border-b a-border flex items-center justify-between">
                <div>
                  <h3 className="text-lg font-bold a-text">Group passwords</h3>
                  <p className="text-xs a-text-2 mt-0.5">{list.length} group{list.length === 1 ? '' : 's'}</p>
                </div>
                <button onClick={() => setShowPasswords(false)} className="a-text-2 hover:a-text-3 text-2xl font-light" aria-label="Close">&times;</button>
              </div>
              <div className="p-5 overflow-y-auto">
                {list.map(tm => (
                  <div key={tm.id} className="flex items-center justify-between gap-3 py-2 border-b a-border last:border-b-0">
                    <span className="font-bold a-text truncate">{tm.name}</span>
                    <span className={`font-mono text-lg font-black tracking-[0.2em] ${tm.password ? 'a-text' : 'text-amber-500 text-sm tracking-normal'}`}>{tm.password || 'not set'}</span>
                  </div>
                ))}
              </div>
              <div className="px-5 py-4 border-t a-border">
                <button onClick={copy} className="a-btn a-btn-ok w-full !py-2.5 text-sm">
                  {passwordsCopied ? '✓ Copied' : 'Copy all as text'}
                </button>
              </div>
            </div>
          </div>
        )
      })()}

      {/* ── Section-wide "Live Teams Link" Share Modal ────────────────────── */}
      {showAllTeamsLink && (() => {
        const currentSection = sections.find(s => s.id === currentSectionId)
        const url = currentSection
          ? `${window.location.origin}/bingo-dash/teams/${currentSection.slug}`
          : ''
        const sectionTeamCount = currentSectionId ? teams.filter(t => t.section_id === currentSectionId).length : 0
        const sectionMemberCount = currentSectionId
          ? members.filter(m => m.section_id === currentSectionId && m.role === 'player').length
          : 0
        const handleCopy = () => {
          if (!url) return
          navigator.clipboard.writeText(url).then(() => {
            setAllTeamsLinkCopied(true)
            setTimeout(() => setAllTeamsLinkCopied(false), 2000)
          })
        }
        const downloadQR = () => {
          const svg = document.getElementById('all-teams-qr-svg')
          if (!svg || !currentSection) return
          const svgData = new XMLSerializer().serializeToString(svg)
          const canvas = document.createElement('canvas')
          const ctx = canvas.getContext('2d')
          const img = new Image()
          img.onload = () => {
            canvas.width = 1024
            canvas.height = 1024
            if (ctx) {
              ctx.fillStyle = '#ffffff'
              ctx.fillRect(0, 0, 1024, 1024)
              ctx.drawImage(img, 0, 0, 1024, 1024)
            }
            const a = document.createElement('a')
            a.download = `bingo-dash-teams-${currentSection.slug}.png`
            a.href = canvas.toDataURL('image/png')
            a.click()
          }
          img.src = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svgData)))
        }
        return (
          <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 px-4"
            onClick={() => setShowAllTeamsLink(false)}>
            <div className="a-surface rounded-2xl shadow-2xl w-full max-w-md animate-bounce-in"
              onClick={e => e.stopPropagation()}>
              <div className="px-4 sm:px-6 py-5 border-b a-border flex items-center justify-between">
                <div>
                  <h3 className="text-lg font-bold a-text">Live Teams Link</h3>
                  <p className="text-xs a-text-2 mt-0.5">
                    For <span className="font-bold a-text-3">{currentSection?.name ?? 'this board'}</span>
                    <span className="a-text-2"> · </span>
                    <span className="font-bold text-emerald-600">{sectionTeamCount}</span> group{sectionTeamCount !== 1 ? 's' : ''}
                    <span className="a-text-2">, </span>
                    <span className="font-bold text-emerald-600">{sectionMemberCount}</span> player{sectionMemberCount !== 1 ? 's' : ''}
                  </p>
                </div>
                <button onClick={() => setShowAllTeamsLink(false)}
                  className="a-text-2 hover:a-text-3 text-2xl font-light">&times;</button>
              </div>

              {!currentSection ? (
                <div className="p-8 text-center a-text-2">
                  <p className="text-sm">No board selected.</p>
                </div>
              ) : (
                <div className="p-6 flex flex-col items-center gap-5">
                  <div className="flex items-center gap-2 bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-2.5 w-full">
                    <span>📡</span>
                    <p className="text-emerald-700 text-xs font-bold">
                      Anyone with this link can see <span className="font-black">every group</span> and who's inside, in real time. View only — they can't join the game.
                    </p>
                  </div>

                  <div className="a-surface p-3 rounded-2xl border a-border shadow-sm">
                    <QRCodeSVG id="all-teams-qr-svg" value={url} size={260} level="H" />
                  </div>

                  <div className="w-full flex items-center gap-2">
                    <div className="flex-1 px-3 py-2.5 a-surface-2 rounded-lg text-xs font-mono a-text-3 break-all select-all border a-border">
                      {url}
                    </div>
                    <button onClick={handleCopy}
                      className={`px-3 py-2.5 rounded-lg text-xs font-bold transition-all flex-shrink-0 ${
                        allTeamsLinkCopied ? 'bg-green-100 text-green-700 border border-green-300' : 'bg-emerald-600 a-text hover:bg-emerald-700'
                      }`}>
                      {allTeamsLinkCopied ? 'Copied!' : 'Copy'}
                    </button>
                  </div>

                  <button onClick={() => window.open(url, '_blank', 'noopener,noreferrer')}
                    className="w-full py-3 rounded-xl a-surface a-text font-bold text-sm hover:bg-gray-700 transition-colors hover:scale-[1.02] active:scale-95">
                    Open Live View ↗
                  </button>

                  <button onClick={downloadQR}
                    className="w-full py-3 rounded-xl bg-emerald-600 a-text font-bold text-sm hover:bg-emerald-700 transition-colors hover:scale-[1.02] active:scale-95">
                    Download QR as PNG
                  </button>

                  <p className="text-[11px] a-text-2 text-center">
                    Switch boards in the BOARDS panel to share a different live link.
                  </p>
                </div>
              )}
            </div>
          </div>
        )
      })()}

      {/* ── Per-team Bonus Points breakdown Modal ─────────────────────────── */}
      {bonusTeam && (() => {
        const total = bonusDraft.reduce((sum, i) => sum + (Number.isFinite(i.points) ? i.points : 0), 0)
        const setRow = (idx: number, patch: Partial<BonusDraftRow>) =>
          setBonusDraft(prev => prev.map((it, i) => i === idx ? { ...it, ...patch } : it))
        const addRow = () => setBonusDraft(prev => [...prev, { label: '', points: 0 }])
        const addDeductRow = () => setBonusDraft(prev => [...prev, { label: '', points: 0, deduct: true }])
        const removeRow = (idx: number) => setBonusDraft(prev => prev.filter((_, i) => i !== idx))
        return (
          <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 px-4"
            onClick={() => { if (!bonusSaving) setBonusTeam(null) }}>
            <div className="a-surface rounded-2xl shadow-2xl w-full max-w-lg animate-bounce-in flex flex-col max-h-[90vh]"
              onClick={e => e.stopPropagation()}>
              <div className="px-4 sm:px-6 py-5 border-b a-border flex items-center justify-between flex-shrink-0">
                <div>
                  <h3 className="text-lg font-bold a-text">Bonus &amp; Deductions</h3>
                  <p className="text-xs a-text-2 mt-0.5">
                    For <span className="font-bold a-text-3">{bonusTeam.name}</span> · one line per activity
                  </p>
                </div>
                <button onClick={() => { if (!bonusSaving) setBonusTeam(null) }}
                  className="a-text-2 hover:a-text-3 text-2xl font-light">&times;</button>
              </div>

              <div className="px-4 sm:px-6 py-4 overflow-y-auto">
                {bonusDraft.length === 0 && (
                  <p className="text-sm a-text-2 text-center py-6">
                    No activities yet. Add one below to start giving points.
                  </p>
                )}
                <div className="flex flex-col gap-2">
                  {bonusDraft.map((item, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <span className={`w-5 text-center font-black text-sm ${item.deduct ? 'text-red-500' : 'text-emerald-500'}`}
                        title={item.deduct ? 'Deduction' : 'Bonus'}>
                        {item.deduct ? '−' : '+'}
                      </span>
                      <input
                        type="text"
                        value={item.label}
                        autoFocus={idx === bonusDraft.length - 1 && item.label === ''}
                        placeholder={item.deduct ? 'Reason (e.g. Late to checkpoint)' : 'Activity name (e.g. Tug of War)'}
                        onChange={e => setRow(idx, { label: e.target.value })}
                        className="flex-1 px-3 py-2 rounded-lg border a-border focus:border-teal-500 focus:outline-none text-sm a-text a-surface"
                      />
                      <input
                        type="number"
                        step="1"
                        min={0}
                        value={Number.isFinite(item.points) ? Math.abs(item.points) : 0}
                        onChange={e => {
                          const n = Math.abs(parseInt(e.target.value, 10))
                          const mag = Number.isFinite(n) ? n : 0
                          setRow(idx, { points: item.deduct ? -mag : mag })
                        }}
                        onFocus={e => e.target.select()}
                        className={`w-20 px-2 py-2 rounded-lg border focus:outline-none text-sm text-center font-mono a-surface ${
                          item.deduct ? 'border-red-500/40 text-red-400 focus:border-red-500' : 'a-border a-text focus:border-teal-500'}`}
                      />
                      <button onClick={() => removeRow(idx)}
                        title="Remove this activity"
                        className="w-8 h-8 flex-shrink-0 rounded-lg a-text-2 hover:text-red-500 hover:bg-red-50 transition-colors text-lg">
                        &times;
                      </button>
                    </div>
                  ))}
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <button onClick={addRow}
                    className="py-2.5 rounded-lg border border-dashed a-border a-text-3 text-sm font-bold hover:border-teal-500 hover:text-teal-600 transition-colors">
                    + Add activity
                  </button>
                  <button onClick={addDeductRow}
                    className="py-2.5 rounded-lg border border-dashed border-red-500/40 text-red-400 text-sm font-bold hover:border-red-500 hover:bg-red-500/10 transition-colors">
                    − Add deduction
                  </button>
                </div>
              </div>

              <div className="px-4 sm:px-6 py-4 border-t a-border flex items-center justify-between flex-shrink-0">
                <div className="text-sm a-text-3">
                  Net adjustment <span className={`ml-1 font-mono font-black text-lg ${total < 0 ? 'text-red-500' : 'text-amber-600'}`}>{total > 0 ? `+${total}` : total}</span>
                </div>
                <div className="flex items-center gap-2">
                  <button onClick={() => { if (!bonusSaving) setBonusTeam(null) }}
                    className="px-4 py-2 rounded-lg text-sm font-bold a-text-3 hover:a-surface-2 transition-colors">
                    Cancel
                  </button>
                  <button onClick={saveBonus} disabled={bonusSaving}
                    className="px-5 py-2 rounded-lg text-sm font-bold a-text bg-teal-600 hover:bg-violet-700 disabled:opacity-50 transition-colors">
                    {bonusSaving ? 'Saving…' : 'Save'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )
      })()}

      {/* ── Bulk Bonus Modal: one title, an amount per group ───────────────── */}
      {bulkBonusOpen && (() => {
        const close = () => { if (!bulkBonusSaving) setBulkBonusOpen(false) }
        const rowOf = (id: string) => bulkBonusDraft[id] ?? { points: 0, deduct: false }
        const setRow = (id: string, patch: Partial<{ points: number; deduct: boolean }>) =>
          setBulkBonusDraft(prev => ({ ...prev, [id]: { ...rowOf(id), ...patch } }))
        const changed = scopedTeams.filter(t => !!bulkBonusDraft[t.id]).length
        const canApply = !bulkBonusSaving
        return (
          <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 px-4" onClick={close}>
            <div className="a-surface rounded-2xl shadow-2xl w-full max-w-lg animate-bounce-in flex flex-col max-h-[90vh]"
              onClick={e => e.stopPropagation()}>
              <div className="px-4 sm:px-6 py-5 border-b a-border flex items-center justify-between flex-shrink-0">
                <div>
                  <h3 className="text-lg font-bold a-text">Bulk Bonus &amp; Deductions</h3>
                  <p className="text-xs a-text-2 mt-0.5">One activity for all groups · groups you don't touch are not changed · title is optional</p>
                </div>
                <button onClick={close} className="a-text-2 hover:a-text-3 text-2xl font-light">&times;</button>
              </div>

              <div className="px-4 sm:px-6 pt-4 flex-shrink-0">
                <input
                  type="text"
                  value={bulkBonusTitle}
                  autoFocus
                  placeholder="Activity title (e.g. Tug of War)"
                  onChange={e => setBulkBonusTitle(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border a-border focus:border-teal-500 focus:outline-none text-sm a-text a-surface"
                />
              </div>

              <div className="px-4 sm:px-6 py-4 overflow-y-auto flex flex-col gap-2">
                {scopedTeams.map(team => {
                  const row = rowOf(team.id)
                  const current = team.bonus_points ?? 0
                  const next = current + (row.deduct ? -row.points : row.points)
                  return (
                    <div key={team.id} className="flex items-center gap-2">
                      <span className="flex-1 min-w-0 truncate text-sm font-bold a-text">{team.name}</span>
                      <span className="text-xs a-text-2 font-mono w-16 text-right" title="Bonus now → after">
                        {current}{!!bulkBonusDraft[team.id] && row.points > 0 && <> → <span className={row.deduct ? 'text-red-500' : 'text-emerald-500'}>{next}</span></>}
                      </span>
                      <button
                        onClick={() => setRow(team.id, { deduct: !row.deduct })}
                        title={row.deduct ? 'Deduction — click to make it a bonus' : 'Bonus — click to make it a deduction'}
                        className={`w-8 h-8 flex-shrink-0 rounded-lg border font-black text-sm ${
                          row.deduct ? 'border-red-500/40 text-red-500 bg-red-500/10' : 'border-emerald-500/40 text-emerald-500 bg-emerald-500/10'}`}>
                        {row.deduct ? '−' : '+'}
                      </button>
                      <input
                        type="number"
                        step="1"
                        min={0}
                        value={row.points}
                        onChange={e => {
                          const n = Math.abs(parseInt(e.target.value, 10))
                          setRow(team.id, { points: Number.isFinite(n) ? n : 0 })
                        }}
                        onFocus={e => e.target.select()}
                        className={`w-20 px-2 py-2 rounded-lg border focus:outline-none text-sm text-center font-mono a-surface ${
                          row.deduct ? 'border-red-500/40 text-red-400 focus:border-red-500' : 'a-border a-text focus:border-teal-500'}`}
                      />
                    </div>
                  )
                })}
              </div>

              <div className="px-4 sm:px-6 py-4 border-t a-border flex items-center justify-between flex-shrink-0">
                <div className="text-sm a-text-3">
                  {changed} group{changed !== 1 ? 's' : ''} to update
                </div>
                <div className="flex items-center gap-2">
                  <button onClick={close}
                    className="px-4 py-2 rounded-lg text-sm font-bold a-text-3 hover:a-surface-2 transition-colors">
                    Cancel
                  </button>
                  <button onClick={saveBulkBonus} disabled={!canApply}
                    className="px-5 py-2 rounded-lg text-sm font-bold a-text bg-teal-600 hover:bg-violet-700 disabled:opacity-50 transition-colors">
                    {bulkBonusSaving ? 'Saving…' : 'Apply'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )
      })()}

      {/* ── Per-team "Live members link" Share Modal ──────────────────────── */}
      {membersLinkTeam && (() => {
        const team = membersLinkTeam
        const url = `${window.location.origin}/bingo-dash/team/${team.id}/members`
        const teamMembers = members.filter(m => m.team_id === team.id && m.role === 'player')
        const handleCopy = () => {
          navigator.clipboard.writeText(url).then(() => {
            setMembersLinkCopied(true)
            setTimeout(() => setMembersLinkCopied(false), 2000)
          })
        }
        const downloadQR = () => {
          const svg = document.getElementById('team-members-qr-svg')
          if (!svg) return
          const svgData = new XMLSerializer().serializeToString(svg)
          const canvas = document.createElement('canvas')
          const ctx = canvas.getContext('2d')
          const img = new Image()
          img.onload = () => {
            canvas.width = 1024
            canvas.height = 1024
            if (ctx) {
              ctx.fillStyle = '#ffffff'
              ctx.fillRect(0, 0, 1024, 1024)
              ctx.drawImage(img, 0, 0, 1024, 1024)
            }
            const a = document.createElement('a')
            a.download = `bingo-dash-members-${team.name.replace(/\s+/g, '-').toLowerCase()}.png`
            a.href = canvas.toDataURL('image/png')
            a.click()
          }
          img.src = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svgData)))
        }
        return (
          <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 px-4"
            onClick={() => setMembersLinkTeam(null)}>
            <div className="a-surface rounded-2xl shadow-2xl w-full max-w-md animate-bounce-in"
              onClick={e => e.stopPropagation()}>
              <div className="px-4 sm:px-6 py-5 border-b a-border flex items-center justify-between">
                <div>
                  <h3 className="text-lg font-bold a-text">Live Players Link</h3>
                  <p className="text-xs a-text-2 mt-0.5">
                    For <span className="font-bold a-text-3">{team.name}</span>
                    <span className="a-text-2"> · </span>
                    <span className="font-bold text-emerald-600">{teamMembers.length}</span> player{teamMembers.length !== 1 ? 's' : ''} now
                  </p>
                </div>
                <button onClick={() => setMembersLinkTeam(null)}
                  className="a-text-2 hover:a-text-3 text-2xl font-light">&times;</button>
              </div>

              <div className="p-6 flex flex-col items-center gap-5">
                <div className="flex items-center gap-2 bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-2.5 w-full">
                  <span>📡</span>
                  <p className="text-emerald-700 text-xs font-bold">
                    Anyone with this link can see who's in <span className="font-black">{team.name}</span> in real time. View only — they can't join the game.
                  </p>
                </div>

                <div className="a-surface p-3 rounded-2xl border a-border shadow-sm">
                  <QRCodeSVG id="team-members-qr-svg" value={url} size={260} level="H" />
                </div>

                <div className="w-full flex items-center gap-2">
                  <div className="flex-1 px-3 py-2.5 a-surface-2 rounded-lg text-xs font-mono a-text-3 break-all select-all border a-border">
                    {url}
                  </div>
                  <button onClick={handleCopy}
                    className={`px-3 py-2.5 rounded-lg text-xs font-bold transition-all flex-shrink-0 ${
                      membersLinkCopied ? 'bg-green-100 text-green-700 border border-green-300' : 'bg-emerald-600 a-text hover:bg-emerald-700'
                    }`}>
                    {membersLinkCopied ? 'Copied!' : 'Copy'}
                  </button>
                </div>

                <button onClick={() => window.open(url, '_blank', 'noopener,noreferrer')}
                  className="w-full py-3 rounded-xl a-surface a-text font-bold text-sm hover:bg-gray-700 transition-colors hover:scale-[1.02] active:scale-95">
                  Open Live View ↗
                </button>

                <button onClick={downloadQR}
                  className="w-full py-3 rounded-xl bg-emerald-600 a-text font-bold text-sm hover:bg-emerald-700 transition-colors hover:scale-[1.02] active:scale-95">
                  Download QR as PNG
                </button>
              </div>
            </div>
          </div>
        )
      })()}

      {/* ── Join Link / QR Modal ───────────────────────────────────────────── */}
      {showJoinLink && (() => {
        const currentSection = sections.find(s => s.id === currentSectionId)
        const baseUrl = currentSection
          ? `${window.location.origin}/bingo-dash/play/${currentSection.slug}`
          : ''
        const playerUrl = baseUrl
        const observerUrl = baseUrl ? `${baseUrl}?mode=observer` : ''

        const handleCopy = (url: string) => {
          navigator.clipboard.writeText(url).then(() => {
            setJoinLinkCopied(true)
            setTimeout(() => setJoinLinkCopied(false), 2000)
          })
        }

        const downloadQR = (svgId: string, filename: string) => {
          const svg = document.getElementById(svgId)
          if (!svg) return
          const svgData = new XMLSerializer().serializeToString(svg)
          const canvas = document.createElement('canvas')
          const ctx = canvas.getContext('2d')
          const img = new Image()
          img.onload = () => {
            canvas.width = 1024
            canvas.height = 1024
            if (ctx) {
              ctx.fillStyle = '#ffffff'
              ctx.fillRect(0, 0, 1024, 1024)
              ctx.drawImage(img, 0, 0, 1024, 1024)
            }
            const a = document.createElement('a')
            a.download = filename
            a.href = canvas.toDataURL('image/png')
            a.click()
          }
          img.src = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svgData)))
        }

        return (
          <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 px-4"
            onClick={() => setShowJoinLink(false)}>
            <div className="a-surface rounded-2xl shadow-2xl w-full max-w-md animate-bounce-in"
              onClick={e => e.stopPropagation()}>
              <div className="px-4 sm:px-6 py-5 border-b a-border flex items-center justify-between">
                <div>
                  <h3 className="text-lg font-bold a-text">Join Links</h3>
                  <p className="text-xs a-text-2 mt-0.5">
                    For <span className="font-bold a-text-3">{currentSection?.name ?? 'this section'}</span>
                  </p>
                </div>
                <button onClick={() => setShowJoinLink(false)}
                  className="a-text-2 hover:a-text-3 text-2xl font-light">&times;</button>
              </div>

              {!currentSection ? (
                <div className="p-8 text-center a-text-2">
                  <p className="text-sm">No section selected.</p>
                </div>
              ) : (
                <div className="p-6 flex flex-col gap-5">
                  {/* Tabs */}
                  <div className="flex rounded-xl overflow-hidden border a-border">
                    <button
                      onClick={() => setJoinLinkTab('player')}
                      className={`flex-1 py-2.5 text-sm font-bold transition-colors ${
                        joinLinkTab === 'player' ? 'a-surface a-text' : 'a-surface a-text-3 hover:a-surface-2'
                      }`}
                    >
                      🎯 Players
                    </button>
                    <button
                      onClick={() => setJoinLinkTab('observer')}
                      className={`flex-1 py-2.5 text-sm font-bold transition-colors ${
                        joinLinkTab === 'observer' ? 'bg-blue-600 a-text' : 'a-surface a-text-3 hover:a-surface-2'
                      }`}
                    >
                      👁 Observers
                    </button>
                  </div>

                  {/* Player tab */}
                  {joinLinkTab === 'player' && (
                    <div className="flex flex-col items-center gap-5">
                      <div className="a-surface p-3 rounded-2xl border a-border shadow-sm">
                        <QRCodeSVG id="join-qr-svg" value={playerUrl} size={260} level="H" />
                      </div>
                      <div className="w-full flex items-center gap-2">
                        <div className="flex-1 px-3 py-2.5 a-surface-2 rounded-lg text-xs font-mono a-text-3 break-all select-all border a-border">
                          {playerUrl}
                        </div>
                        <button onClick={() => handleCopy(playerUrl)}
                          className={`px-3 py-2.5 rounded-lg text-xs font-bold transition-all flex-shrink-0 ${
                            joinLinkCopied ? 'bg-green-100 text-green-700 border border-green-300' : 'a-surface a-text hover:bg-gray-700'
                          }`}>
                          {joinLinkCopied ? 'Copied!' : 'Copy'}
                        </button>
                      </div>
                      <button onClick={() => downloadQR('join-qr-svg', `bingo-dash-join-${currentSection.slug}.png`)}
                        className="w-full py-3 rounded-xl bg-emerald-600 a-text font-bold text-sm hover:bg-emerald-700 transition-colors hover:scale-[1.02] active:scale-95">
                        Download QR as PNG
                      </button>
                    </div>
                  )}

                  {/* Observer tab */}
                  {joinLinkTab === 'observer' && (
                    <div className="flex flex-col items-center gap-5">
                      <div className="flex items-center gap-2 bg-blue-50 border border-blue-200 rounded-xl px-4 py-2.5 w-full">
                        <span>👁</span>
                        <p className="text-blue-700 text-xs font-bold">Observers can browse and click everything — but cannot submit answers or complete tasks.</p>
                      </div>
                      <div className="a-surface p-3 rounded-2xl border a-border shadow-sm">
                        <QRCodeSVG id="join-qr-svg-observer" value={observerUrl} size={260} level="H" />
                      </div>
                      <div className="w-full flex items-center gap-2">
                        <div className="flex-1 px-3 py-2.5 bg-blue-50 rounded-lg text-xs font-mono text-blue-700 break-all select-all border border-blue-200">
                          {observerUrl}
                        </div>
                        <button onClick={() => handleCopy(observerUrl)}
                          className={`px-3 py-2.5 rounded-lg text-xs font-bold transition-all flex-shrink-0 ${
                            joinLinkCopied ? 'bg-green-100 text-green-700 border border-green-300' : 'bg-blue-600 a-text hover:bg-blue-700'
                          }`}>
                          {joinLinkCopied ? 'Copied!' : 'Copy'}
                        </button>
                      </div>
                      <button onClick={() => downloadQR('join-qr-svg-observer', `bingo-dash-observer-${currentSection.slug}.png`)}
                        className="w-full py-3 rounded-xl bg-blue-600 a-text font-bold text-sm hover:bg-blue-700 transition-colors hover:scale-[1.02] active:scale-95">
                        Download Observer QR as PNG
                      </button>
                    </div>
                  )}

                  <p className="text-[11px] a-text-2 text-center">
                    Switch sections in the header to get a different join link.
                  </p>
                </div>
              )}
            </div>
          </div>
        )
      })()}
      </div>

      {toast && (
        <div
          role="status"
          aria-live="polite"
          onClick={() => setToast(null)}
          className="fixed bottom-5 left-1/2 -translate-x-1/2 z-[80] px-4 py-2.5 rounded-xl text-sm font-bold shadow-lg cursor-pointer max-w-[90vw] flex items-center gap-3"
          style={{
            background: toast.tone === 'error' ? '#7f1d1d' : toast.tone === 'warn' ? '#78350f' : '#065f46',
            color: '#fff',
            border: '1px solid rgba(255,255,255,0.18)',
          }}
        >
          <span>{toast.msg}</span>
          {toast.action && (
            <button
              onClick={async (e) => { e.stopPropagation(); const act = toast.action!; setToast(null); await act.run() }}
              className="px-2.5 py-1 rounded-lg text-xs font-black uppercase tracking-wider flex-shrink-0"
              style={{ background: 'rgba(255,255,255,0.2)', color: '#fff' }}
            >
              {toast.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
