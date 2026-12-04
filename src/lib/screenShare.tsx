import { useEffect, useRef, useState } from 'react'
import { record, Replayer } from 'rrweb'
import 'rrweb/dist/style.css'
import { supabase, isSupabaseConfigured } from './supabase'

// ════════════════════════════════════════════════════════════════════════════
// SHARE SCREEN — the audience sees what the presenter's demo page shows, live
// and read-only, like a screen share in a meeting.
//
//  • Presenter (?share=<code>): rrweb records the page (DOM changes, scroll,
//    mouse, typing) and broadcasts those events on an ephemeral Supabase
//    channel `sample-watch-<code>`. Nothing is written to the database.
//  • Viewer (?watch=<code>): rebuilds the page from the events inside an
//    inert frame. It cannot click anything and sends nothing back except a
//    "hello" asking the presenter for a fresh full picture.
//
// Messages are batched (the channel allows ~10 a second), gzip-packed and cut
// into chunks (the channel caps a message's size).
// ════════════════════════════════════════════════════════════════════════════

const CHUNK = 90_000          // characters per message, under the channel's size cap
const FLUSH_MS = 250          // batch recorded events this long before sending
const SEND_GAP_MS = 110       // spacing between messages (channel limit is ~10/s)
const REFRESH_MS = 1200       // at most one fresh full picture this often while the page changes
const PING_MS = 3000         // presenter heartbeat, so a viewer can tell "paused" from "gone"
const QUIET_MS = 9000         // a viewer calls the presenter quiet after this long

type Ev = Exclude<Parameters<Replayer['addEvent']>[0], string>
type Msg =
  | { k: 'ping' }
  | { k: 'end' }   // the presenter stopped sharing
  | { k: 'ev'; id: string; i: number; n: number; z: 0 | 1; d: string }

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

// ── gzip + base64 (falls back to plain text where the browser cannot) ────────
const canZip = typeof CompressionStream !== 'undefined' && typeof DecompressionStream !== 'undefined'

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream as unknown as ReadableWritablePair<Uint8Array, Uint8Array>))
  return new Uint8Array(await out.arrayBuffer())
}
function toBase64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}
function fromBase64(b64: string): Uint8Array {
  const s = atob(b64)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}
async function pack(json: string): Promise<{ data: string; z: 0 | 1 }> {
  if (!canZip) return { data: json, z: 0 }
  const zipped = await pipe(new TextEncoder().encode(json), new CompressionStream('gzip'))
  return { data: toBase64(zipped), z: 1 }
}
async function unpack(data: string, z: 0 | 1): Promise<string> {
  if (!z) return data
  return new TextDecoder().decode(await pipe(fromBase64(data), new DecompressionStream('gzip')))
}

// ── Presenter ────────────────────────────────────────────────────────────────

/** While `code` is set, record this page and broadcast it to viewers on that code. */
export function useShareStream(code: string | null) {
  useEffect(() => {
    if (!code || !isSupabaseConfigured) return
    const channel = supabase.channel(`sample-watch-${code}`, { config: { broadcast: { self: false } } })
    let stopRecording: (() => void) | undefined
    let pending: Ev[] = []
    let live = true
    let lastFull = 0
    let dirty = false
    const outbox: Msg[] = []
    let draining = false
    let chain: Promise<void> = Promise.resolve()

    const drain = async () => {
      if (draining) return
      draining = true
      while (live && outbox.length) {
        await channel.send({ type: 'broadcast', event: 'w', payload: outbox.shift() })
        await sleep(SEND_GAP_MS)
      }
      draining = false
    }
    const flush = () => {
      chain = chain.then(async () => {
        if (!pending.length) return
        const batch = pending
        pending = []
        const { data, z } = await pack(JSON.stringify(batch))
        const id = Math.random().toString(36).slice(2)
        const n = Math.max(1, Math.ceil(data.length / CHUNK))
        for (let i = 0; i < n; i++) outbox.push({ k: 'ev', id, i, n, z, d: data.slice(i * CHUNK, (i + 1) * CHUNK) })
        void drain()
      }).catch(() => { /* one bad batch must not stop the share */ })
    }

    // A viewer arrived (or lost the thread): send a fresh full picture for everyone.
    channel.on('broadcast', { event: 'hello' }, () => {
      if (Date.now() - lastFull < 2000) return
      lastFull = Date.now()
      try { record.takeFullSnapshot(true) } catch { /* not recording yet */ }
    })

    channel.subscribe(status => {
      if (status !== 'SUBSCRIBED' || stopRecording) return
      stopRecording = record({
        emit: e => {
          pending.push(e as Ev)
          if (e.type === 3 && (e.data as { source?: number }).source === 0) dirty = true
        },
        sampling: { mousemove: 80, scroll: 120, input: 'last' },
        recordCanvas: false,
        collectFonts: false,
      })
    })

    // Replaying DOM changes one by one proved unreliable on viewers (a card opening was lost),
    // so after the page changes, send a fresh full picture (at most every REFRESH_MS).
    const flushTimer = setInterval(() => {
      if (dirty && Date.now() - lastFull >= REFRESH_MS) {
        dirty = false
        lastFull = Date.now()
        try { record.takeFullSnapshot(true) } catch { /* not recording yet */ }
      }
      flush()
    }, FLUSH_MS)
    const pingTimer = setInterval(() => {
      outbox.push({ k: 'ping' })
      void drain()
    }, PING_MS)

    return () => {
      live = false
      clearInterval(flushTimer)
      clearInterval(pingTimer)
      stopRecording?.()
      // Tell viewers it is over (so they show a blank screen, not a frozen one), then close.
      // Not awaited: the channel must be gone at once, or a quick re-subscribe to the same
      // code (React remounting, or Stop then Share) would be handed this dying channel.
      // The socket keeps the order, so the goodbye goes out before the leave.
      void channel.send({ type: 'broadcast', event: 'w', payload: { k: 'end' } satisfies Msg })
      void supabase.removeChannel(channel)
    }
  }, [code])
}

// ── Viewer ───────────────────────────────────────────────────────────────────

/** Read-only live copy of the presenter's screen. */
export function ScreenWatch({ code }: { code: string }) {
  const hostRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  const [view, setView] = useState({ w: window.innerWidth, h: window.innerHeight })
  const [quiet, setQuiet] = useState(false)
  const [ended, setEnded] = useState(false)
  const lastHeard = useRef(0)

  useEffect(() => {
    const onResize = () => setView({ w: window.innerWidth, h: window.innerHeight })
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  useEffect(() => {
    const host = hostRef.current
    if (!host || !isSupabaseConfigured) return
    const replayer = new Replayer([], { liveMode: true, root: host, mouseTail: false, showWarning: false, pauseAnimation: false })
    replayer.on('resize', (d: unknown) => {
      const r = d as { width: number; height: number }
      if (r?.width && r?.height) setSize({ w: r.width, h: r.height })
    })
    const channel = supabase.channel(`sample-watch-${code}`, { config: { broadcast: { self: false } } })
    const parts = new Map<string, { n: number; z: 0 | 1; got: string[]; count: number }>()
    let chain: Promise<void> = Promise.resolve()
    let started = false
    let haveSnapshot = false
    let lastTs = 0
    let alive = true

    const apply = (events: Ev[]) => {
      for (const ev of events) {
        // Wait for a picture to build on: a Meta (4) or FullSnapshot (2) comes first.
        if (!haveSnapshot) {
          if (ev.type !== 4 && ev.type !== 2) continue
          if (ev.type === 2) { haveSnapshot = true; setEnded(false) }
        }
        // Apply every event the moment it arrives, in order. The replayer would otherwise queue
        // events behind an animation-frame timer, and a viewer in a background or covered window
        // gets no frames: the screen would freeze on the first picture. Timestamps below the
        // baseline are applied at once, so give it an enormous baseline and a simple counter.
        ev.timestamp = ++lastTs
        if (!started) { replayer.startLive(Number.MAX_SAFE_INTEGER); started = true }
        try { replayer.addEvent(ev) } catch { /* skip an event that does not fit the picture */ }
        // Events applied at once skip scrolling (it is only noted for later), so scroll here.
        if (ev.type === 3 && (ev.data as { source?: number }).source === 3) {
          const s = ev.data as unknown as { id: number; x: number; y: number }
          try {
            const node = replayer.getMirror().getNode(s.id) as (Document | HTMLElement | null)
            if (node && 'defaultView' in node) node.defaultView?.scrollTo(s.x, s.y)
            else if (node) (node as HTMLElement).scrollTo(s.x, s.y)
          } catch { /* node not in the picture yet */ }
        }
      }
    }

    channel.on('broadcast', { event: 'w' }, ({ payload }) => {
      lastHeard.current = Date.now()
      const m = payload as Msg
      if (m.k === 'end') {
        // Blank the screen and wait for a fresh picture if sharing starts again.
        haveSnapshot = false
        parts.clear()
        setEnded(true)
        return
      }
      if (m.k !== 'ev') return
      let p = parts.get(m.id)
      if (!p) { p = { n: m.n, z: m.z, got: new Array(m.n).fill(''), count: 0 }; parts.set(m.id, p) }
      if (!p.got[m.i]) { p.got[m.i] = m.d; p.count++ }
      if (p.count < p.n) return
      parts.delete(m.id)
      const { z, got } = p
      chain = chain.then(async () => {
        if (!alive) return
        apply(JSON.parse(await unpack(got.join(''), z)) as Ev[])
      }).catch(() => { /* skip a batch that did not arrive whole */ })
    })

    const hello = () => channel.send({ type: 'broadcast', event: 'hello', payload: {} })
    channel.subscribe(status => { if (status === 'SUBSCRIBED') hello() })
    // Keep asking until the first full picture lands, and again if the presenter went quiet.
    const timer = setInterval(() => {
      const silent = Date.now() - lastHeard.current > QUIET_MS
      setQuiet(silent)
      if (!haveSnapshot || silent) hello()
    }, 3000)

    return () => {
      alive = false
      clearInterval(timer)
      void supabase.removeChannel(channel)
      try { replayer.destroy() } catch { /* already gone */ }
    }
  }, [code])

  const scale = size ? Math.min(view.w / size.w, view.h / size.h) : 1
  return (
    <div className="fixed inset-0 bg-gray-950 overflow-hidden flex items-center justify-center select-none">
      <div style={size && !ended ? { width: size.w * scale, height: size.h * scale } : { display: 'none' }}>
        <div
          ref={hostRef} aria-hidden="true"
          style={{
            width: size?.w, height: size?.h, transform: `scale(${scale})`, transformOrigin: '0 0',
            pointerEvents: 'none', visibility: size ? 'visible' : 'hidden',
          }}
        />
      </div>
      <div className="fixed bottom-3 left-3 z-10 px-2.5 py-1 rounded-full text-[11px] font-black tracking-wide bg-black/70 text-white border border-white/20">
        {ended ? '⏹ Sharing stopped' : !size ? '⏳ Waiting for the presenter…' : quiet ? '⏸ Presenter paused' : '🔴 Live · view only'}
      </div>
      {ended && (
        <p className="text-white/60 text-sm font-bold text-center px-6">The presenter stopped sharing. This screen will come back if they start again.</p>
      )}
    </div>
  )
}
