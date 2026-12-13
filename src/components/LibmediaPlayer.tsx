import { useEffect, useRef, useState } from 'react'
import AVPlayer, { Events } from '@libmedia/avplayer'
import { Maximize, Minimize, Pause, Play } from 'lucide-react'
import { subtitleVttFile, type SubtitleOption } from '../api/subtitles'
import { Spinner } from './ui'

/** Milisegundos → 1:02:03 o 2:03. */
function formatTime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const ss = String(s).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

interface Props {
  /** Enlace directo del archivo (MKV, MP4…): libmedia lo demuxa y decodifica en WASM. */
  src: string
  subs: SubtitleOption[]
  /** Idioma de subtítulos seleccionado ('' = ninguno). Lo elige el padre. */
  lang: string
}

/**
 * Reproductor propio con libmedia (AVPlayer). El contenedor es un <div> normal:
 * "pantalla completa" es un modo expandido con CSS, así que iOS no cambia al reproductor del sistema.
 */
export default function LibmediaPlayer({ src, subs, lang }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const playerRef = useRef<AVPlayer | null>(null)
  // id de cada subtítulo cargado en este reproductor (se cargan una vez por idioma)
  const subIds = useRef<Record<string, number>>({})
  const [ready, setReady] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [loading, setLoading] = useState(true)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [seeking, setSeeking] = useState<number | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Ciclo de vida del reproductor: uno por archivo
  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    let disposed = false
    subIds.current = {}
    setReady(false)
    setError(null)
    setLoading(true)
    const player = new AVPlayer({ container })
    playerRef.current = player
    player.on(Events.PLAYING, () => setPlaying(true))
    player.on(Events.PAUSED, () => setPlaying(false))
    player.on(Events.PLAYED, () => setPlaying(false))
    player.on(Events.ENDED, () => setPlaying(false))
    player.on(Events.TIME, (pts: bigint) => setTime(Number(pts)))
    player.on(Events.ERROR, (e: Error) => setError(e.message))
    player
      .load(src)
      .then(() => {
        if (disposed) return
        setDuration(Number(player.getDuration()))
        setReady(true)
      })
      .catch((e: unknown) => {
        if (!disposed) setError(e instanceof Error ? e.message : String(e))
      })
      .finally(() => {
        if (!disposed) setLoading(false)
      })
    return () => {
      disposed = true
      playerRef.current = null
      player.destroy().catch(() => {})
    }
  }, [src])

  // Subtítulo: se carga como externo la primera vez que se elige y después se cambia de pista
  useEffect(() => {
    const p = playerRef.current
    if (!ready || !p) return
    if (!lang) {
      p.setSubtitleEnable(false)
      return
    }
    const opt = subs.find((o) => o.lang === lang)
    if (!opt) return
    let cancelled = false
    ;(async () => {
      let id = subIds.current[lang]
      if (id === undefined) {
        const file = await subtitleVttFile(opt.url)
        id = await p.loadExternalSubtitle({ source: file, lang, title: opt.label })
        subIds.current[lang] = id
      }
      if (cancelled) return
      await p.selectSubtitle(id)
      p.setSubtitleEnable(true)
    })().catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
    return () => {
      cancelled = true
    }
  }, [ready, lang, subs])

  // Al cambiar el tamaño (expandir/contraer) el canvas debe ajustarse al contenedor
  useEffect(() => {
    const el = containerRef.current
    const p = playerRef.current
    if (!el || !p || !ready) return
    p.resize(el.clientWidth, el.clientHeight)
  }, [expanded, ready])

  function togglePlay() {
    const p = playerRef.current
    if (!p || !ready) return
    if (playing) p.pause()
    else p.play().catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
  }

  function commitSeek(ms: number) {
    const p = playerRef.current
    setSeeking(null)
    if (p) p.seek(BigInt(Math.round(ms)))
  }

  const shown = seeking ?? time
  const pct = duration ? Math.min(100, (shown / duration) * 100) : 0

  return (
    <div
      className={
        expanded
          ? 'fixed inset-0 z-50 flex flex-col bg-black'
          : 'relative -mx-4 aspect-video bg-black sm:mx-0 sm:overflow-hidden sm:rounded-2xl'
      }
    >
      <div ref={containerRef} className="relative min-h-0 flex-1 overflow-hidden" />

      {loading && !error ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 text-sm text-zinc-300">
          <Spinner /> Cargando…
        </div>
      ) : null}

      {error ? (
        <div className="absolute inset-0 flex items-center justify-center bg-black/80 p-6 text-center text-sm">
          <p>libmedia no pudo reproducir este archivo: {error}</p>
        </div>
      ) : null}

      <div className="flex items-center gap-2 bg-gradient-to-t from-black/90 to-transparent px-3 pt-6 pb-3">
        <button
          onClick={togglePlay}
          disabled={!ready}
          aria-label={playing ? 'Pausar' : 'Reproducir'}
          className="flex size-9 shrink-0 items-center justify-center rounded-full bg-white/15 text-white disabled:opacity-40"
        >
          {playing ? <Pause className="size-4" /> : <Play className="size-4 translate-x-px" />}
        </button>
        <span className="w-12 shrink-0 text-right text-[11px] tabular-nums text-zinc-300">{formatTime(shown)}</span>
        <input
          type="range"
          min={0}
          max={duration || 0}
          step={1000}
          value={shown}
          disabled={!ready || !duration}
          aria-label="Posición"
          onChange={(e) => setSeeking(Number(e.target.value))}
          onPointerUp={(e) => commitSeek(Number((e.target as HTMLInputElement).value))}
          onKeyUp={(e) => commitSeek(Number((e.target as HTMLInputElement).value))}
          className="h-1 min-w-0 flex-1 cursor-pointer accent-emerald-500"
          style={{ backgroundSize: `${pct}% 100%` }}
        />
        <span className="w-12 shrink-0 text-[11px] tabular-nums text-zinc-400">{formatTime(duration)}</span>
        <button
          onClick={() => setExpanded((v) => !v)}
          aria-label={expanded ? 'Salir de pantalla completa' : 'Pantalla completa'}
          className="flex size-9 shrink-0 items-center justify-center rounded-full text-zinc-200"
        >
          {expanded ? <Minimize className="size-4" /> : <Maximize className="size-4" />}
        </button>
      </div>
    </div>
  )
}
