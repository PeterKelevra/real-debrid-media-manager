import { useEffect, useRef, useState } from 'react'
import AVPlayer, { AVPlayerSupportedCodecs, Events } from '@libmedia/avplayer'
import { AudioLines, Captions, Maximize, Pause, Play, RotateCcw, RotateCw, TriangleAlert, X } from 'lucide-react'
import { subtitleVttFile, type SubtitleOption } from '../api/subtitles'
import { platform } from '../lib/utils'
import { useSettings, type WatchItem } from '../store/settings'
import { Spinner } from './ui'

/** Cada cuánto se guarda el punto donde se va viendo (ms). */
const PROGRESS_STEP = 5_000

/** Datos del archivo que se reproduce, para "Seguir viendo" (el punto y la fecha los pone el reproductor). */
export type WatchSource = Omit<WatchItem, 'ms' | 'total' | 'at'>

/** Máximo de archivos a medio ver que se recuerdan en "Seguir viendo". */
const WATCHING_MAX = 30

/**
 * Guarda el punto de un archivo; si ya casi se acabó (o no se llegó a empezar), lo olvida.
 * Con `watch` también lo apunta en "Seguir viendo" (y lo quita de ahí al olvidarlo).
 */
function saveProgress(key: string, ms: number, total: number, watch?: WatchSource) {
  const st = useSettings.getState()
  const next = { ...st.playProgress }
  let watching = { ...st.watching }
  if (ms < PROGRESS_STEP || (total > 0 && ms > total - 30_000)) {
    delete next[key]
    delete watching[key]
  } else {
    next[key] = Math.round(ms)
    if (watch) {
      watching[key] = { ...watch, ms: Math.round(ms), total, at: Date.now() }
      const keys = Object.keys(watching)
      if (keys.length > WATCHING_MAX) {
        // Se conservan los más recientes
        keys.sort((a, b) => watching[b].at - watching[a].at)
        watching = Object.fromEntries(keys.slice(0, WATCHING_MAX).map((k) => [k, watching[k]]))
      }
    }
  }
  st.update({ playProgress: next, watching })
}

// Cola global: serializa la creación y destrucción de reproductores (ver el efecto de ciclo de vida)
let queue: Promise<void> = Promise.resolve()

/** Milisegundos → 1:02:03 o 2:03. */
function formatTime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const ss = String(s).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

/** Clave estable de una pista embebida (idioma y título) y de una de búsqueda (nombre de release). */
const embKey = (e: { lang: string; label: string }) => `emb:${e.lang}:${e.label}`
const extKey = (o: { label: string }) => `ext:${o.label}`

/** Pista embebida en el archivo (MKV, MP4…), leída de libmedia. */
interface EmbeddedSub {
  id: number
  label: string
  /** Idioma de la pista (código del archivo, p. ej. spa), para recordarlo. */
  lang: string
}

/** Pista de audio del archivo, leída de libmedia. */
interface AudioTrack {
  id: number
  label: string
  /** Idioma de la pista (código del archivo, p. ej. spa), para recordarlo. */
  lang: string
}

interface Props {
  /** Enlace del archivo (MKV, MP4…) o un File local (descarga offline). libmedia lo demuxa y decodifica en WASM. */
  src: string | File
  /** Extensión del archivo (mkv, mp4…): la URL del proxy no la lleva. */
  ext?: string
  /** Subtítulos de búsqueda (OpenSubtitles) para el título. */
  subs: SubtitleOption[]
  /** Idioma recordado: al cargar se elige el primer subtítulo de búsqueda de ese idioma. */
  /** Idioma recordado (de respaldo si la pista exacta no está en este archivo). */
  lang: string
  /** Clave de la pista recordada ('none' = sin subtítulos). */
  memoKey: string
  /** Guarda la elección: clave de la pista e idioma. */
  onMemo: (key: string, lang: string) => void
  /** Clave del archivo para recordar el punto donde se dejó (nombre|tamaño). */
  resumeKey: string
  /** Datos del archivo para apuntarlo en "Seguir viendo" (sin ellos solo se recuerda el punto). */
  watch?: WatchSource
  /** Avisa de la URL del subtítulo de búsqueda elegido (undefined si es embebido o ninguno). */
  onSubChange?: (url: string | undefined) => void
}

/** Elección del selector: 'none', 'emb:<streamId>' (incluido en el archivo) o 'ext:<id>' (búsqueda). */
type Choice = string

/**
 * Reproductor propio con libmedia (AVPlayer). El contenedor es un <div> normal:
 * "pantalla completa" es un modo expandido con CSS, así que iOS no cambia al reproductor del sistema.
 */
/** Opción de pista en el panel de subtítulos. */
function TrackOption({ active, onPick, children }: { active: boolean; onPick: () => void; children: React.ReactNode }) {
  return (
    <li>
      <button
        onClick={onPick}
        aria-pressed={active}
        className={`flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left active:bg-white/10 ${active ? 'text-emerald-300' : ''}`}
      >
        <span className="w-4 shrink-0">{active ? '✓' : ''}</span>
        <span className="min-w-0 break-words">{children}</span>
      </button>
    </li>
  )
}

/** Tamaño de cada petición de vídeo al servidor (256 MB). */
const STREAM_CHUNK = 256 * 1024 * 1024

export default function LibmediaPlayer({ src, ext, subs, lang, memoKey, onMemo, resumeKey, watch, onSubChange }: Props) {
  // Siempre los datos más recientes, sin reiniciar el reproductor cuando cambian
  const watchRef = useRef(watch)
  watchRef.current = watch
  const containerRef = useRef<HTMLDivElement>(null)
  const playerRef = useRef<AVPlayer | null>(null)
  // stream de libmedia de cada subtítulo de búsqueda añadido a este reproductor (se añade una vez)
  const extStreams = useRef<Record<string, number>>({})
  const [ready, setReady] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [loading, setLoading] = useState(true)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [seeking, setSeeking] = useState<number | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Fase actual de la carga, para saber dónde se queda si no reproduce
  const [stage, setStage] = useState('Iniciando libmedia…')
  const [embedded, setEmbedded] = useState<EmbeddedSub[]>([])
  // Pistas de audio del archivo, la que libmedia eligió al empezar y la que pide el usuario (o el idioma recordado)
  const [audios, setAudios] = useState<AudioTrack[]>([])
  const [defaultAudio, setDefaultAudio] = useState<number | null>(null)
  const [wantAudio, setWantAudio] = useState<number | null>(null)
  const [audioPanel, setAudioPanel] = useState(false)
  // Controles visibles: se muestran al tocar la pantalla y se ocultan solos mientras se reproduce
  const [showUi, setShowUi] = useState(true)
  // Barra y saltos de 10 s se activan tras la primera pulsación de Reproducir
  const [started, setStarted] = useState(false)
  // Punto donde se dejó el archivo: se salta en cuanto empieza la reproducción
  const pendingStart = useRef(0)
  // Retardo de los subtítulos en ms (+ los retrasa, − los adelanta). Se mantiene al cambiar de pista.
  const [subDelay, setSubDelay] = useState(0)
  // Panel de subtítulos (pistas y retardo)
  const [subPanel, setSubPanel] = useState(false)
  const subDelayRef = useRef(0)
  subDelayRef.current = subDelay
  // null = automático (el primer subtítulo de búsqueda del idioma recordado)
  const [choice, setChoice] = useState<Choice | null>(null)

  // Ciclo de vida del reproductor. libmedia comparte hilos entre instancias: crear una nueva
  // mientras la anterior se destruye hace que se pisen (y en StrictMode ocurre al montar).
  // Por eso cada creación/destrucción va en cola: una instancia nueva arranca cuando la anterior ya está destruida.
  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    let disposed = false
    let player: AVPlayer | null = null
    // Punto donde se va (para guardarlo al salir); se guarda cada PROGRESS_STEP mientras se reproduce
    let lastPos = 0
    let lastSave = 0
    let total = 0
    setReady(false)
    setError(null)
    setLoading(true)
    setStage('Iniciando libmedia…')
    setEmbedded([])
    setAudios([])
    setDefaultAudio(null)
    setWantAudio(null)
    // Cada archivo empieza con la selección automática por idioma (los ids son de cada archivo)
    setChoice(null)
    setStarted(false)
    pendingStart.current = 0
    setSubDelay(0)
    const run = queue.then(() => {
      if (disposed) return
      extStreams.current = {}
      // iOS: el nodo de AudioWorklet no suena en Safari con este despliegue; se usa el nodo de respaldo
      const p = new AVPlayer({ container, enableAudioWorklet: platform() !== 'ios' })
      player = p
      playerRef.current = p
      // El icono de Play/Pausa sigue lo que pide el usuario; libmedia puede cambiar de estado por su cuenta
      // (p. ej. sin audio), así que solo el final del vídeo lo cambia
      p.on(Events.ENDED, () => setPlaying(false))
      p.on(Events.TIME, (pts: bigint) => {
        const ms = Number(pts)
        setTime(ms)
        lastPos = ms
        if (Date.now() - lastSave > PROGRESS_STEP) {
          lastSave = Date.now()
          saveProgress(resumeKey, ms, total, watchRef.current)
        }
      })
      p.on(Events.ERROR, (e: Error) => {
        console.error('[libmedia] error', e)
        setError(e.message)
      })
      setStage('Abriendo y analizando el archivo…')
      // libmedia pide el vídeo en trozos de 5 MB por defecto (cientos de peticiones por capítulo, todas a través
      // del proxy). Con trozos grandes son muy pocas, y si la conexión se corta solo se repite desde ese trozo.
      p.load(src, { ...(ext ? { ext } : {}), ioLoaderOptions: { preload: STREAM_CHUNK } })
        .then(() => {
          if (disposed) return
          total = Number(p.getDuration())
          setDuration(total)
          // Vuelve al punto donde se dejó (sin reproducir: el play lo pulsa el usuario)
          // Hacer el salto antes de reproducir deja la pantalla en negro: se aplica en el primer Play
          const start = useSettings.getState().playProgress[resumeKey] ?? 0
          if (start > PROGRESS_STEP) {
            pendingStart.current = start
            setTime(start)
          }
          // Vídeo con un códec que libmedia no decodifica: se avisa para usar otra versión
          const video = p.getStreams().find((s) => String(s.mediaType).toLowerCase() === 'video')
          if (video && !AVPlayerSupportedCodecs.includes(video.codecparProxy.codecId)) {
            console.warn('[libmedia] códec de vídeo no soportado', video.codecparProxy.codecId)
          }
          // Pistas de audio; si hay varias y una es del idioma recordado, se pide esa
          const tracks: AudioTrack[] = p
            .getStreams()
            .filter((s) => String(s.mediaType).toLowerCase() === 'audio')
            .map((s, i) => {
              const md = (s.metadata ?? {}) as Record<string, unknown>
              const parts = [md.language, md.title].filter((x): x is string => typeof x === 'string' && !!x && x !== 'und')
              const lang = typeof md.language === 'string' && md.language !== 'und' ? md.language : ''
              return { id: s.id, label: parts.join(' · ') || `Audio ${i + 1}`, lang }
            })
          setAudios(tracks)
          const audioLang = useSettings.getState().audioLang
          const remembered = audioLang && tracks.length > 1 ? tracks.find((t) => t.lang === audioLang) : undefined
          if (remembered) setWantAudio(remembered.id)
          // Pistas que trae el propio archivo (antes de añadir las de búsqueda)
          setEmbedded(
            p
              .getStreams()
              // libmedia devuelve mediaType con mayúscula inicial ("Video", "Audio", "Subtitle")
              .filter((s) => String(s.mediaType).toLowerCase() === 'subtitle')
              .map((s, i) => {
                const md = (s.metadata ?? {}) as Record<string, unknown>
                const parts = [md.language, md.title].filter((x): x is string => typeof x === 'string' && !!x && x !== 'und')
                const lang = typeof md.language === 'string' && md.language !== 'und' ? md.language : ''
                return { id: s.id, label: parts.join(' · ') || `Pista ${i + 1}`, lang }
              }),
          )
          setStage('Listo')
          setReady(true)
        })
        .catch((e: unknown) => {
          console.error('[libmedia] load', e)
          if (!disposed) setError(e instanceof Error ? e.message : String(e))
        })
        .finally(() => {
          if (!disposed) setLoading(false)
        })
    })
    queue = run.catch(() => {})
    return () => {
      disposed = true
      playerRef.current = null
      if (lastPos > 0) saveProgress(resumeKey, lastPos, total, watchRef.current)
      queue = queue.then(async () => {
        if (player) await player.destroy().catch(() => {})
      })
    }
  }, [src, ext, resumeKey])

  // Elección efectiva: la del usuario o, si no la hay, la pista del idioma recordado
  // (primero las del archivo, luego las de búsqueda). Antes de estar listo no se elige nada.
  const auto: Choice = (() => {
    if (!ready || memoKey === 'none') return 'none'
    // Primero la pista exacta recordada (por nombre), luego cualquiera del mismo idioma
    if (memoKey) {
      const exact = embedded.find((e) => embKey(e) === memoKey)
      if (exact) return `emb:${exact.id}`
      const exactOpt = subs.find((o) => extKey(o) === memoKey)
      if (exactOpt) return `ext:${exactOpt.id}`
    }
    if (!lang) return 'none'
    const emb = embedded.find((e) => e.lang === lang)
    if (emb) return `emb:${emb.id}`
    const opt = subs.find((o) => o.lang === lang)
    return opt ? `ext:${opt.id}` : 'none'
  })()
  const effective: Choice = choice ?? auto

  useEffect(() => {
    onSubChange?.(effective.startsWith('ext:') ? subs.find((o) => `ext:${o.id}` === effective)?.url : undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effective, subs])

  // Aplica la elección. Añade el subtítulo de búsqueda la primera vez que se usa.
  useEffect(() => {
    const p = playerRef.current
    if (!ready || !p) return
    if (effective === 'none') {
      p.setSubtitleEnable(false)
      return
    }
    let cancelled = false
    let retry: ReturnType<typeof setInterval> | null = null
    ;(async () => {
      let streamId: number
      if (effective.startsWith('emb:')) {
        streamId = Number(effective.slice(4))
      } else {
        const opt = subs.find((o) => `ext:${o.id}` === effective)
        if (!opt) return
        const known = extStreams.current[opt.id]
        if (known !== undefined) {
          streamId = known
        } else {
          const file = await subtitleVttFile(opt.url)
          const before = p.getFormatContext().streams.length
          await p.loadExternalSubtitle({ source: file, lang: opt.lang, title: opt.label })
          // loadExternalSubtitle devuelve un id interno distinto del stream: el nuevo stream es el último
          const streams = p.getFormatContext().streams
          if (streams.length <= before) throw new Error('No se pudo añadir el subtítulo')
          streamId = streams[streams.length - 1].id
          extStreams.current[opt.id] = streamId
        }
      }
      if (cancelled) return
      p.setSubtitleEnable(true)
      p.setSubtitleDelay(subDelayRef.current)
      // libmedia no puede cambiar de pista si aún no tiene ninguna activa (antes de reproducir),
      // y al reproducir activa la suya por defecto. Se reintenta hasta que quede la elegida.
      const apply = () => {
        const cur = p.getSelectedSubtitleStreamId()
        if (cur !== -1 && cur !== streamId) p.selectSubtitle(streamId).catch(() => {})
        return p.getSelectedSubtitleStreamId() === streamId
      }
      if (!apply()) {
        const started = Date.now()
        retry = setInterval(() => {
          if (apply() || Date.now() - started > 20_000) {
            if (retry) clearInterval(retry)
            retry = null
          }
        }, 300)
      }
    })().catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
    return () => {
      cancelled = true
      if (retry) clearInterval(retry)
    }
    // effective ya depende de choice, lang y subs
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, effective])

  // Aplica la pista de audio pedida. Como con los subtítulos, libmedia solo cambia de pista
  // cuando ya reproduce una: se reintenta hasta que quede la elegida.
  useEffect(() => {
    const p = playerRef.current
    if (!ready || !started || !p || wantAudio === null) return
    let busy = false
    const apply = () => {
      const cur = p.getSelectedAudioStreamId()
      if (cur === wantAudio) return true
      if (cur !== -1 && !busy) {
        busy = true
        p.selectAudio(wantAudio)
          .catch(() => {})
          .finally(() => {
            busy = false
          })
      }
      return false
    }
    if (apply()) return
    const since = Date.now()
    const retry = setInterval(() => {
      if (apply() || Date.now() - since > 20_000) clearInterval(retry)
    }, 300)
    return () => clearInterval(retry)
  }, [ready, started, wantAudio])

  // Elige una pista de audio y recuerda su idioma para el siguiente archivo
  function onChooseAudio(t: AudioTrack) {
    setWantAudio(t.id)
    setAudioPanel(false)
    useSettings.getState().update({ audioLang: t.lang })
  }

  // Recuerda la pista elegida (clave e idioma) para el siguiente archivo
  // Ajusta el retardo de los subtítulos en pasos de 0,1 s
  function nudgeDelay(step: number) {
    const next = subDelay + step
    setSubDelay(next)
    playerRef.current?.setSubtitleDelay(next)
  }

  function onChoose(v: Choice) {
    setChoice(v)
    if (v === 'none') return onMemo('none', '')
    if (v.startsWith('emb:')) {
      const e = embedded.find((x) => `emb:${x.id}` === v)
      if (e) onMemo(embKey(e), e.lang)
      return
    }
    const opt = subs.find((o) => `ext:${o.id}` === v)
    if (opt) onMemo(extKey(opt), opt.lang)
  }

  // Mientras se reproduce, la pantalla no se apaga (Screen Wake Lock). Safari lo suelta al ocultar la página,
  // así que se vuelve a pedir al volver.
  useEffect(() => {
    if (!playing || !('wakeLock' in navigator)) return
    let sentinel: WakeLockSentinel | null = null
    let active = true
    const request = () => {
      navigator.wakeLock
        .request('screen')
        .then((l) => {
          if (!active) l.release().catch(() => {})
          else sentinel = l
        })
        .catch(() => {})
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') request()
    }
    request()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      active = false
      document.removeEventListener('visibilitychange', onVisible)
      sentinel?.release().catch(() => {})
    }
  }, [playing])

  // El canvas debe seguir el tamaño del contenedor (al expandir, al cargar y al girar el móvil)
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const fit = () => {
      const p = playerRef.current
      if (p && ready && el.clientWidth && el.clientHeight) p.resize(el.clientWidth, el.clientHeight)
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [expanded, ready])

  // Reproducir solo al pulsar el botón: el navegador exige ese gesto para activar el audio
  function togglePlay() {
    const p = playerRef.current
    if (!p || !ready) return
    if (playing) {
      setPlaying(false)
      p.pause()
      return
    }
    setPlaying(true)
    setStarted(true)
    // iOS/Safari (issue #14 de libmedia): el pipeline de audio y su AudioContext deben montarse
    // justo en el gesto del toque, sin await antes. startAudioPipeline crea el contexto de forma síncrona.
    if (!AVPlayer.audioContext) AVPlayer.startAudioPipeline().catch(() => {})
    AVPlayer.audioContext?.resume().catch(() => {})
    p.resume().catch(() => {})
    p.play()
      .then(() => {
        // Pista de audio con la que libmedia empieza (la marcada en el panel si no se pide otra)
        const cur = p.getSelectedAudioStreamId()
        if (cur !== -1) setDefaultAudio((d) => d ?? cur)
        const t = pendingStart.current
        if (!t) return
        pendingStart.current = 0
        p.seek(BigInt(Math.round(t))).catch(() => {})
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
  }

  // Doble toque: a la izquierda retrocede 10 s, a la derecha avanza 10 s
  const lastTap = useRef<{ at: number; side: 'left' | 'right' } | null>(null)
  const [skipFlash, setSkipFlash] = useState<{ side: 'left' | 'right'; text: string } | null>(null)
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const timeRef = useRef(0)
  timeRef.current = time

  function skip(side: 'left' | 'right') {
    const p = playerRef.current
    if (!p || !ready || !started) return
    const delta = side === 'left' ? -10_000 : 10_000
    const target = Math.max(0, Math.min(duration || Infinity, timeRef.current + delta))
    p.seek(BigInt(Math.round(target)))
    setSkipFlash({ side, text: side === 'left' ? '−10 s' : '+10 s' })
    if (flashTimer.current) clearTimeout(flashTimer.current)
    flashTimer.current = setTimeout(() => setSkipFlash(null), 600)
  }

  useEffect(() => {
    if (!playing || !showUi || seeking !== null || audioPanel || subPanel) return
    const t = setTimeout(() => setShowUi(false), 4000)
    return () => clearTimeout(t)
  }, [playing, showUi, seeking, audioPanel, subPanel])

  // Un toque alterna los controles; dos toques seguidos al mismo lado saltan 10 s
  function onZoneTap(e: React.PointerEvent<HTMLDivElement>) {
    // Con un panel de pistas abierto, tocar fuera solo lo cierra
    if (audioPanel || subPanel) {
      setAudioPanel(false)
      setSubPanel(false)
      return
    }
    const rect = e.currentTarget.getBoundingClientRect()
    const side: 'left' | 'right' = e.clientX - rect.left < rect.width / 2 ? 'left' : 'right'
    const now = Date.now()
    const prev = lastTap.current
    if (prev && prev.side === side && now - prev.at < 350) {
      lastTap.current = null
      skip(side)
      setShowUi(true)
    } else {
      lastTap.current = { at: now, side }
      setShowUi((v) => !v)
    }
  }

  function commitSeek(ms: number) {
    const p = playerRef.current
    setSeeking(null)
    if (p) p.seek(BigInt(Math.round(ms)))
  }

  const shown = seeking ?? time
  const pct = duration ? Math.min(100, (shown / duration) * 100) : 0
  const hasSubs = embedded.length > 0 || subs.length > 0
  // Con una sola pista de audio no hay nada que elegir
  const hasAudios = audios.length > 1
  const activeAudio = wantAudio ?? defaultAudio

  const controlsVisible = ready && showUi && !error
  // Márgenes de los controles: a pantalla completa se apartan de la barra de estado, la muesca y el indicador de inicio
  const sidePad = expanded ? 'px-[max(1.25rem,env(safe-area-inset-left),env(safe-area-inset-right))]' : 'px-3'
  const topPad = expanded ? 'pt-[calc(env(safe-area-inset-top)+0.75rem)]' : 'pt-2'

  return (
    <div
      className={
        expanded
          ? 'to-screen-bottom fixed inset-0 z-50 touch-manipulation overflow-hidden bg-black text-white select-none'
          : 'relative -mx-4 aspect-video touch-manipulation overflow-hidden bg-black text-white select-none sm:mx-0 sm:rounded-2xl'
      }
    >
      {/* El vídeo ocupa toda el área; los controles van encima */}
      <div ref={containerRef} className="absolute inset-0 overflow-hidden" />

      {/* Zona de toques: toda el área del vídeo (un toque alterna los controles, doble toque salta) */}
      <div onPointerUp={onZoneTap} className="absolute inset-0 z-[1]" aria-hidden />

      {skipFlash ? (
        <div
          className={`pointer-events-none absolute top-1/2 z-[2] -translate-y-1/2 rounded-full bg-black/60 px-4 py-2 text-sm font-semibold ${
            skipFlash.side === 'left' ? 'left-10' : 'right-10'
          }`}
        >
          {skipFlash.text}
        </div>
      ) : null}

      {loading && !error ? (
        <div className="pointer-events-none absolute inset-0 z-[2] flex flex-col items-center justify-center gap-3">
          <Spinner className={expanded ? 'size-10 text-white' : 'size-6 text-white'} />
          {stage ? <p className="text-sm text-zinc-300">{stage}</p> : null}
        </div>
      ) : null}

      {error ? (
        <div className="absolute inset-0 z-[4] flex flex-col items-center justify-center gap-3 bg-black/85 p-6 text-center text-sm">
          <TriangleAlert className="size-8" />
          <p className="max-w-md break-words">libmedia no pudo reproducir este archivo ({stage}): {error}</p>
          {expanded ? (
            <button onClick={() => setExpanded(false)} className="rounded-xl bg-emerald-500 px-5 py-2.5 font-semibold text-white">
              Cerrar
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Controles: la capa no captura toques en el vacío (pasan a la zona de toques del vídeo) */}
      <div
        inert={!controlsVisible}
        className={`pointer-events-none absolute inset-0 z-[3] flex flex-col bg-[linear-gradient(to_bottom,#000b,transparent_25%,transparent_70%,#000b)] transition-opacity duration-200 ${
          controlsVisible ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <div className={`flex items-center gap-3 ${sidePad} ${topPad}`}>
          {expanded ? (
            <CircleButton label="Salir de pantalla completa" onClick={() => setExpanded(false)}>
              <X className="size-5" />
            </CircleButton>
          ) : null}
          <p className="min-w-0 flex-1 truncate font-semibold">{expanded ? watch?.name : null}</p>
          {hasAudios ? (
            <CircleButton
              label="Audio"
              expanded={audioPanel}
              compact={!expanded}
              onClick={() => {
                setAudioPanel((v) => !v)
                setSubPanel(false)
              }}
            >
              <AudioLines className="size-5" />
            </CircleButton>
          ) : null}
          {hasSubs ? (
            <CircleButton
              label="Subtítulos"
              expanded={subPanel}
              compact={!expanded}
              onClick={() => {
                setSubPanel((v) => !v)
                setAudioPanel(false)
              }}
            >
              <Captions className={`size-5 ${effective === 'none' ? 'opacity-50' : ''}`} />
            </CircleButton>
          ) : null}
        </div>

        <div className={`flex flex-1 items-center justify-center ${expanded ? 'gap-10' : 'gap-8'}`}>
          <CircleButton
            label="Retroceder 10 segundos"
            size={expanded ? 'size-16' : 'size-12'}
            onClick={() => skip('left')}
            disabled={!ready || !started}
          >
            <SkipIcon back small={!expanded} />
          </CircleButton>
          <CircleButton label={playing ? 'Pausar' : 'Reproducir'} size={expanded ? 'size-21' : 'size-16'} onClick={togglePlay} disabled={!ready}>
            {playing ? (
              <Pause className={`fill-current ${expanded ? 'size-9' : 'size-7'}`} />
            ) : (
              <Play className={`translate-x-0.5 fill-current ${expanded ? 'size-9' : 'size-7'}`} />
            )}
          </CircleButton>
          <CircleButton
            label="Avanzar 10 segundos"
            size={expanded ? 'size-16' : 'size-12'}
            onClick={() => skip('right')}
            disabled={!ready || !started}
          >
            <SkipIcon small={!expanded} />
          </CircleButton>
        </div>

        <div className={`pointer-events-auto ${sidePad} ${expanded ? 'pb-[calc(env(safe-area-inset-bottom)+1rem)]' : 'pb-1.5'}`}>
          <input
            type="range"
            className="seek w-full"
            style={{ ['--pct' as string]: `${pct}%` }}
            min={0}
            max={duration || 0}
            step={1000}
            value={shown}
            disabled={!ready || !duration || !started}
            aria-label="Posición"
            onChange={(e) => setSeeking(Number(e.target.value))}
            onPointerUp={(e) => commitSeek(Number((e.target as HTMLInputElement).value))}
            onKeyUp={(e) => commitSeek(Number((e.target as HTMLInputElement).value))}
          />
          <div className="flex items-center justify-between text-xs tabular-nums text-zinc-200">
            <span>{formatTime(shown)}</span>
            <span className="flex items-center gap-2">
              -{formatTime(Math.max(0, duration - shown))}
              {expanded ? null : (
                <button onClick={() => setExpanded(true)} aria-label="Pantalla completa" title="Pantalla completa" className="flex size-8 items-center justify-center">
                  <Maximize className="size-4" />
                </button>
              )}
            </span>
          </div>
        </div>
      </div>

      {/* Paneles de pistas: bajo los botones de arriba a la derecha */}
      {(audioPanel || subPanel) && controlsVisible ? (
        <div className={`absolute top-0 right-0 z-[5] ${sidePad} ${topPad}`}>
          <div className={`w-72 max-w-[80vw] rounded-2xl bg-zinc-900/95 p-2 text-sm text-zinc-100 shadow-xl backdrop-blur ${expanded ? 'mt-14' : 'mt-11'}`}>
            {audioPanel ? (
              <>
                <p className="px-2 pt-1 pb-1 text-xs font-semibold text-zinc-400">Audio</p>
                <ul className={`overflow-y-auto ${expanded ? 'max-h-56' : 'max-h-24'}`}>
                  {audios.map((t) => (
                    <TrackOption key={t.id} active={t.id === activeAudio} onPick={() => onChooseAudio(t)}>
                      {t.label}
                    </TrackOption>
                  ))}
                </ul>
                {!started ? <p className="px-2 pt-1 text-xs text-zinc-500">Se aplica al empezar a reproducir.</p> : null}
              </>
            ) : (
              <>
                <p className="px-2 pt-1 pb-1 text-xs font-semibold text-zinc-400">Subtítulos</p>
                <ul className={`overflow-y-auto ${expanded ? 'max-h-56' : 'max-h-20'}`}>
                  <TrackOption active={effective === 'none'} onPick={() => onChoose('none')}>
                    Sin subtítulos
                  </TrackOption>
                  {embedded.length ? <li className="px-2 pt-2 text-xs text-zinc-500">Incluidos en el archivo</li> : null}
                  {embedded.map((e) => (
                    <TrackOption key={`emb:${e.id}`} active={effective === `emb:${e.id}`} onPick={() => onChoose(`emb:${e.id}`)}>
                      {e.label}
                    </TrackOption>
                  ))}
                  {subs.length ? <li className="px-2 pt-2 text-xs text-zinc-500">Búsqueda</li> : null}
                  {subs.map((o) => (
                    <TrackOption key={`ext:${o.id}`} active={effective === `ext:${o.id}`} onPick={() => onChoose(`ext:${o.id}`)}>
                      {o.label}
                    </TrackOption>
                  ))}
                </ul>
                {effective !== 'none' ? (
                  <div className="mt-2 flex items-center justify-between border-t border-white/10 px-2 pt-2">
                    <span className="text-xs text-zinc-400">Retardo</span>
                    <div className="flex items-center gap-1">
                      <button onClick={() => nudgeDelay(-100)} aria-label="Adelantar subtítulos 0,1 segundos" className="size-8 rounded-full bg-white/10 active:bg-white/20">−</button>
                      <span className="min-w-14 text-center tabular-nums">{(subDelay / 1000).toFixed(1)} s</span>
                      <button onClick={() => nudgeDelay(100)} aria-label="Retrasar subtítulos 0,1 segundos" className="size-8 rounded-full bg-white/10 active:bg-white/20">+</button>
                    </div>
                  </div>
                ) : null}
              </>
            )}
          </div>
        </div>
      ) : null}
    </div>
  )
}

/** Botón redondo translúcido de los controles (mismo aspecto que el reproductor de webdav-player). */
function CircleButton({
  label,
  onClick,
  children,
  size,
  compact,
  expanded,
  disabled,
}: {
  label: string
  onClick: () => void
  children: React.ReactNode
  size?: string
  /** Algo más pequeño, para el reproductor sin expandir. */
  compact?: boolean
  /** Si abre un panel, si está abierto. */
  expanded?: boolean
  disabled?: boolean
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-expanded={expanded}
      title={label}
      className={`pointer-events-auto flex shrink-0 items-center justify-center rounded-full bg-white/15 backdrop-blur-md active:bg-white/30 disabled:opacity-40 ${
        size ?? (compact ? 'size-9' : 'size-11')
      }`}
    >
      {children}
    </button>
  )
}

/** Flecha circular de salto con los 10 segundos dentro. */
function SkipIcon({ back, small }: { back?: boolean; small?: boolean }) {
  const Icon = back ? RotateCcw : RotateCw
  return (
    <span className="relative flex items-center justify-center">
      <Icon className={`stroke-[1.5] ${small ? 'size-7' : 'size-9'}`} />
      <span className={`absolute pt-0.5 font-bold ${small ? 'text-[8px]' : 'text-[10px]'}`}>10</span>
    </span>
  )
}
