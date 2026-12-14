import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Ban, Copy, Download, ExternalLink, Play, Trash2, Tv, Zap } from 'lucide-react'
import { rd, magnetFromHash, RdError, streamProxyUrl, type RdTorrent } from '../api/realdebrid'
import { addAndSelect, qk, useDeleteTorrents, useTorrentInfo } from '../hooks/rd'
import { useSettings, type OfflineItem, type Player } from '../store/settings'
import { toast } from '../store/toast'
import { findSubtitles, subtitleBlobUrl, type SubtitleOption } from '../api/subtitles'
import { offlineFile } from '../offline/store'
import { copyText, fileName, formatBytes, formatSpeed, pickPlayableFile, platform, playerUrl, statusTone, STATUS_LABEL, cn } from '../lib/utils'
import { Button, Chip, ErrorBox, ProgressBar, Spinner, TopBar } from '../components/ui'

const EXTERNAL: { id: Player; label: string }[] = [
  { id: 'vlc', label: 'VLC' },
  { id: 'infuse', label: 'Infuse' },
  { id: 'outplayer', label: 'Outplayer' },
  { id: 'nplayer', label: 'nPlayer' },
  { id: 'mx', label: 'MX Player' },
]

/**
 * Reproducción en un toque.
 *  /play?hash=…&name=…&f=archivo.mkv   desde un resultado de búsqueda
 *  /play?id=TORRENTID&file=3            desde la biblioteca
 */
/** Parámetros de la pantalla: los de la query y, si existen, los de la ruta /play/:hash/:file. */
function useLaunchParams(): URLSearchParams {
  const [params] = useSearchParams()
  const { hash, file } = useParams()
  const merged = new URLSearchParams(params)
  if (hash) merged.set('hash', hash)
  if (file) merged.set('file', file)
  return merged
}

/** /play?offline=clave: reproduce una descarga guardada en el dispositivo; si no, el flujo remoto. */
export default function PlayPage() {
  const params = useLaunchParams()
  const offlineKey = params.get('offline')
  return offlineKey ? <OfflinePlayer id={offlineKey} /> : <PlayRemote />
}

/** Clave de la copia local de un archivo: por id de archivo, o por nombre si solo se conoce el hash. */
function findLocal(offline: Record<string, OfflineItem>, hash: string, fileId: string | null, fname: string | null) {
  if (fileId) return `${hash}|${fileId}`
  return Object.keys(offline).find((k) => k.startsWith(`${hash}|`) && (!fname || offline[k].filename === fname))
}

function OfflinePlayer({ id }: { id: string }) {
  const item = useSettings((s) => s.offline[id])
  const file = useQuery({
    queryKey: ['offline-file', id],
    queryFn: () => offlineFile(id),
    enabled: !!item,
    staleTime: Infinity,
    gcTime: 0,
  })
  return (
    <>
      <TopBar back title="Reproducir" />
      <div className="space-y-4 p-4">
        <p className="text-sm leading-snug break-words text-zinc-300">{item?.title ?? 'Descarga no encontrada'}</p>
        {!item ? (
          <ErrorBox error={new Error('Esta descarga ya no está en el dispositivo')} />
        ) : file.error ? (
          <ErrorBox error={file.error} />
        ) : !file.data ? (
          <Step text="Abriendo el archivo…" />
        ) : (
          <Suspense fallback={<div className="flex aspect-video items-center justify-center bg-black"><Spinner /></div>}>
            <LibmediaPlayer src={file.data} ext={extOf(item.filename)} subs={NO_SUBS} lang="" memoKey="" onMemo={() => undefined} resumeKey={`${item.filename}|${item.size}`} />
          </Suspense>
        )}
        {item ? <p className="text-xs text-zinc-500">Reproducción sin conexión · {formatBytes(item.size)}</p> : null}
      </div>
    </>
  )
}

function PlayRemote() {
  const params = useLaunchParams()
  // Subtítulo de búsqueda elegido en el reproductor (para pasarlo a los reproductores externos)
  const [chosenSubUrl, setChosenSubUrl] = useState<string | undefined>()
  const hash = params.get('hash')?.toLowerCase() ?? ''
  const name = params.get('name') ?? undefined
  const subsId = params.get('imdb') ?? undefined
  const filename = params.get('f') ?? undefined
  const fileId = Number(params.get('file')) || undefined
  const qc = useQueryClient()

  // 1. Asegurar que el torrent está en RD (lo añade si hace falta)
  // Copia guardada en el dispositivo para este archivo: se reproduce sin añadir nada a Real-Debrid
  const offline = useSettings((s) => s.offline)
  const localPre = hash ? findLocal(offline, hash, params.get('file'), filename ?? null) : undefined
  const localFile = useQuery({
    queryKey: ['offline-file', localPre ?? ''],
    queryFn: () => offlineFile(localPre!),
    enabled: !!localPre,
    staleTime: Infinity,
    gcTime: 0,
  })

  const ensure = useQuery({
    queryKey: ['play', 'ensure', params.get('id') ?? hash, filename ?? ''],
    queryFn: async () => {
      const id = params.get('id')
      if (id) return id
      const lib = qc.getQueryData<RdTorrent[]>(qk.torrents) ?? (await rd.torrents())
      const existing = lib.find((t) => t.hash.toLowerCase() === hash && t.status !== 'magnet_error')
      if (existing) {
        // La lista puede tener un torrent recién borrado: solo se reutiliza si RD todavía lo reconoce
        try {
          await rd.torrentInfo(existing.id)
          return existing.id
        } catch {
          /* desaparecido: se vuelve a añadir */
        }
      }
      // Con copia local no se añade nada: la pantalla reproduce el archivo guardado
      if (localPre) return ''
      const info = await addAndSelect(magnetFromHash(hash, name), { onlyFilename: filename })
      qc.setQueryData(qk.torrent(info.id), info)
      qc.invalidateQueries({ queryKey: qk.torrents })
      return info.id
    },
    staleTime: Infinity,
    // Sin caché al salir: volver a reproducir debe resolver de nuevo el id (puede haberse borrado)
    gcTime: 0,
    retry: false,
  })

  // 2. Seguir su estado hasta que esté descargado
  const torrent = useTorrentInfo(ensure.data ?? '')
  const info = ensure.data ? torrent.data : undefined
  const ready = info?.status === 'downloaded'
  const target = ready ? pickPlayableFile(info, { fileId, filename }) : null

  // 3. Desrestringir el enlace del archivo
  const unrestrict = useQuery({
    queryKey: ['unrestrict', target?.link ?? ''],
    queryFn: () => rd.unrestrict(target!.link),
    enabled: !!target,
    staleTime: 60 * 60_000,
  })
  const u = unrestrict.data

  // 4. Versión transcodificada (HLS) para reproducir en el navegador
  const transcode = useQuery({
    queryKey: ['transcode', u?.id],
    queryFn: () => rd.transcode(u!.id),
    enabled: !!u?.streamable,
    staleTime: 60 * 60_000,
    retry: false,
  })
  const hls = transcode.data?.apple?.full

  const title = u?.filename ?? (target ? fileName(target.file.path) : info?.filename ?? name ?? 'Reproducir')
  const error = ensure.error ?? torrent.error ?? unrestrict.error
  const failed = info && statusTone(info.status) === 'error'
  // Subtítulos de búsqueda también con la copia local (mismo idioma y misma pista recordados)
  const subList = useSubtitleList(subsId)
  const subLangPref = useSettings((s) => s.subtitleLang)
  const subKeyPref = useSettings((s) => s.subtitleKey)
  const setSubMemo = (key: string, lang: string) => useSettings.getState().update({ subtitleKey: key, subtitleLang: lang })
  const localItem = localPre ? offline[localPre] : undefined

  return (
    <>
      <TopBar back title="Reproducir" />
      <div className="space-y-4 p-4">
        <p className="text-sm leading-snug break-words text-zinc-300">{title}</p>

        {localItem && localFile.data ? (
          <>
            <Suspense fallback={<div className="flex aspect-video items-center justify-center bg-black"><Spinner /></div>}>
              <LibmediaPlayer
                src={localFile.data}
                ext={extOf(localItem.filename)}
                subs={subList}
                lang={subLangPref}
                memoKey={subKeyPref}
                onMemo={setSubMemo}
                resumeKey={`${localItem.filename}|${localItem.size}`}
              />
            </Suspense>
            {u ? (
              <>
                <p className="flex items-center gap-1.5 text-xs text-zinc-500">
                  <Zap className="size-3.5 text-emerald-400" /> {formatBytes(u.filesize)} · {u.mimeType}
                </p>
                <ExternalActions url={u.download} subUrl={chosenSubUrl} />
              </>
            ) : null}
          </>
        ) : error instanceof RdError && error.code === 35 ? (
          <BlockedFile torrentId={ensure.data} />
        ) : error ? (
          <ErrorBox error={error} />
        ) : failed ? (
          <ErrorBox error={new Error(`Real-Debrid no puede descargarlo: ${STATUS_LABEL[info.status]}`)} />
        ) : !info ? (
          <Step text={ensure.isPending ? 'Añadiendo a Real-Debrid…' : 'Consultando Real-Debrid…'} />
        ) : !ready ? (
          <div className="space-y-3 rounded-2xl bg-zinc-900 p-4">
            <p className="text-sm">
              No estaba en la caché de Real-Debrid. Se está descargando ({STATUS_LABEL[info.status]}).
            </p>
            <ProgressBar value={info.progress} />
            <div className="flex justify-between text-xs text-zinc-500">
              <span>{Math.round(info.progress)}%</span>
              <span>{formatSpeed(info.speed)}</span>
            </div>
            <p className="text-xs text-zinc-500">
              Puedes esperar aquí o salir: seguirá en tu{' '}
              <Link to={`/torrent/${info.id}`} className="text-emerald-400">
                biblioteca
              </Link>
              .
            </p>
          </div>
        ) : !target ? (
          <ErrorBox error={new Error('No se encontró un archivo reproducible en este torrent')} />
        ) : !u ? (
          <Step text="Generando enlace…" />
        ) : (
          <>
            <VideoPlayer
              direct={u.download}
              filename={u.filename}
              hls={hls}
              hlsLoading={!!u.streamable && transcode.isPending}
              subsId={subsId}
              resumeKey={`${u.filename}|${u.filesize}`}
              onSubChange={setChosenSubUrl}
            />
            <p className="flex items-center gap-1.5 text-xs text-zinc-500">
              <Zap className="size-3.5 text-emerald-400" /> {formatBytes(u.filesize)} · {u.mimeType}
            </p>
            <ExternalActions url={u.download} subUrl={chosenSubUrl} />
          </>
        )}
      </div>
    </>
  )
}

function Step({ text }: { text: string }) {
  return (
    <div className="flex items-center gap-3 rounded-2xl bg-zinc-900 p-4 text-sm text-zinc-300">
      <Spinner /> {text}
    </div>
  )
}

// libmedia (WASM) solo se descarga si el usuario lo activa
const LibmediaPlayer = lazy(() => import('../components/LibmediaPlayer'))

const extOf = (name: string) => name.split('.').pop()?.toLowerCase() ?? ''

const NO_SUBS: SubtitleOption[] = []

/** Subtítulos disponibles para el título (tt123 o tt123:temporada:episodio). */
function useSubtitleList(id?: string) {
  const q = useQuery({
    queryKey: ['subs', id ?? ''],
    queryFn: () => findSubtitles(id!.includes(':') ? 'series' : 'movie', id!),
    enabled: !!id,
    staleTime: 24 * 60 * 60_000,
    retry: false,
  })
  return q.data ?? NO_SUBS
}

/** <video> con dos fuentes: transcodificada por RD (HLS, compatible siempre) u original (directa). */
function VideoPlayer({
  direct,
  filename,
  hls,
  hlsLoading,
  subsId,
  resumeKey,
  onSubChange,
}: {
  direct: string
  filename: string
  hls?: string
  hlsLoading: boolean
  subsId?: string
  /** Clave del archivo para recordar el punto donde se dejó. */
  resumeKey: string
  /** Avisa del subtítulo de búsqueda elegido (su URL SRT), para los reproductores externos. */
  onSubChange: (url: string | undefined) => void
}) {
  const ref = useRef<HTMLVideoElement>(null)
  const subs = useSubtitleList(subsId)
  // Se recuerda el último idioma elegido: al cargar otro torrent se busca ese mismo idioma
  const subLang = useSettings((s) => s.subtitleLang)
  const setSubLang = (lang: string) => useSettings.getState().update({ subtitleLang: lang })
  const subKey = useSettings((s) => s.subtitleKey)
  const setSubMemo = (key: string, lang: string) => useSettings.getState().update({ subtitleKey: key, subtitleLang: lang })
  // Subtítulo elegido (id). null = automático: el primero del idioma recordado
  const [subId, setSubId] = useState<string | null>(null)
  const opt = subId === '' ? undefined : subs.find((o) => o.id === subId) ?? subs.find((o) => o.lang === subLang)
  useEffect(() => onSubChange(opt?.url), [opt?.url, onSubChange])
  const [subUrl, setSubUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!opt) return setSubUrl(null)
    let url: string | null = null
    let cancelled = false
    subtitleBlobUrl(opt.url)
      .then((u) => {
        if (cancelled) return URL.revokeObjectURL(u)
        url = u
        setSubUrl(u)
      })
      .catch(() => setSubUrl(null))
    return () => {
      cancelled = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [opt?.id, opt?.url])
  const [mode, setMode] = useState<'hls' | 'direct'>(hls || hlsLoading ? 'hls' : 'direct')
  const [failed, setFailed] = useState(false)
  const effective = hls || hlsLoading ? mode : 'direct'
  const src = effective === 'hls' ? hls : direct

  useEffect(() => {
    const video = ref.current
    if (!video || !src) return
    setFailed(false)
    let destroy: (() => void) | undefined
    const native = video.canPlayType('application/vnd.apple.mpegurl')
    if (effective === 'hls' && !native) {
      // Chrome/Android/Firefox: hls.js (carga diferida para no inflar el bundle)
      let cancelled = false
      import('hls.js').then(({ default: Hls }) => {
        if (cancelled) return
        if (!Hls.isSupported()) return setFailed(true)
        const h = new Hls()
        h.on(Hls.Events.ERROR, (_e, data) => data.fatal && setFailed(true))
        h.loadSource(src)
        h.attachMedia(video)
        destroy = () => h.destroy()
      })
      return () => {
        cancelled = true
        destroy?.()
      }
    }
    video.src = src
    return () => {
      video.removeAttribute('src')
      video.load()
    }
  }, [src, effective])

  const subSelect = subs.length ? (
    <label className="flex items-center gap-2 text-sm text-zinc-300">
      <select
        value={opt?.id ?? ''}
        onChange={(e) => {
          const next = subs.find((o) => o.id === e.target.value)
          setSubId(next ? next.id : '')
          if (next) setSubLang(next.lang)
        }}
        aria-label="Subtítulos"
        className="h-9 min-w-0 flex-1 rounded-lg border border-white/10 bg-zinc-900 px-2 text-zinc-100 outline-none"
      >
        <option value="">Sin subtítulos</option>
        {subs.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  ) : null

  // Reproductor propio (libmedia): reproduce el archivo original (MKV, AC3/DTS) sin pasar por <video>
  if (direct) {
    return (
      <div className="space-y-2">
        <Suspense fallback={<div className="flex aspect-video items-center justify-center bg-black"><Spinner /></div>}>
          <LibmediaPlayer
            src={streamProxyUrl(direct)}
            ext={extOf(filename)}
            subs={subs}
            lang={subLang}
            memoKey={subKey}
            onMemo={setSubMemo}
            resumeKey={resumeKey}
            onSubChange={onSubChange}
          />
        </Suspense>
      </div>
    )
  }

  return (
    <div className="space-y-2">
      <div className="relative -mx-4 aspect-video bg-black sm:mx-0 sm:overflow-hidden sm:rounded-2xl">
        {src ? (
          <video
            ref={ref}
            controls
            playsInline
            autoPlay
            preload="metadata"
            onError={() => setFailed(true)}
            className="size-full"
          >
            {subUrl ? <track key={subUrl} kind="subtitles" src={subUrl} srcLang={opt?.lang} label={opt?.label ?? ''} default /> : null}
          </video>
        ) : (
          <div className="flex size-full items-center justify-center gap-2 text-sm text-zinc-400">
            <Spinner /> Preparando streaming…
          </div>
        )}
        {failed ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/80 p-6 text-center text-sm">
            <p>El navegador no puede reproducir este formato.</p>
            <p className="text-xs text-zinc-400">
              {effective === 'direct' && (hls || hlsLoading)
                ? 'Prueba la versión transcodificada o un reproductor externo.'
                : 'Prueba con un reproductor externo (VLC, Infuse…).'}
            </p>
          </div>
        ) : null}
      </div>
      {subSelect}
      {hls || hlsLoading ? (
        <div className="flex gap-2">
          <Chip active={effective === 'hls'} onClick={() => setMode('hls')}>
            <Tv className="mr-1 inline size-3.5" /> Transcodificado
          </Chip>
          <Chip active={effective === 'direct'} onClick={() => setMode('direct')}>
            Original
          </Chip>
        </div>
      ) : null}
    </div>
  )
}

function ExternalActions({ url, subUrl }: { url: string; subUrl?: string }) {
  const preferred = useSettings((s) => s.player)
  // Solo se ofrecen los reproductores que existen en este sistema
  const os = platform()
  const supported: Player[] = os === 'ios' ? ['vlc', 'infuse', 'outplayer', 'nplayer'] : os === 'android' ? ['vlc', 'mx', 'infuse'] : []
  const options: { id: Player; label: string }[] = [...EXTERNAL.filter((e) => supported.includes(e.id)), { id: 'browser', label: 'Navegador' }]
  const [choice, setChoice] = useState<Player>(supported.includes(preferred) ? preferred : 'browser')
  const btn =
    'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-zinc-800 px-3 text-sm active:bg-zinc-700'
  return (
    <div className="space-y-2">
      {os === 'desktop' ? null : (
      <div className="flex gap-2">
        <select
          value={choice}
          onChange={(e) => setChoice(e.target.value as Player)}
          aria-label="Reproductor"
          className="h-11 min-w-0 flex-1 rounded-xl border border-white/10 bg-zinc-900 px-3 text-zinc-100 outline-none"
        >
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
        <a
          href={playerUrl(choice, url, subUrl)}
          target={choice === 'browser' ? '_blank' : undefined}
          rel="noreferrer"
          className="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-4 text-sm font-semibold text-zinc-950 active:bg-emerald-400"
        >
          <Play className="size-4" /> Abrir
        </a>
      </div>
      )}
      <div className={cn('grid gap-2', os === 'desktop' ? 'grid-cols-3' : 'grid-cols-2')}>
        {os === 'desktop' ? (
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-3 text-sm font-semibold text-zinc-950 active:bg-emerald-400"
          >
            <ExternalLink className="size-4" /> Abrir en navegador
          </a>
        ) : null}
        <a href={url} download className={btn}>
          <Download className="size-4" /> Descargar
        </a>
        <button
          className={btn}
          onClick={async () => {
            if (await copyText(url)) toast.success('Enlace copiado')
          }}
        >
          <Copy className="size-4" /> Copiar
        </button>
      </div>
    </div>
  )
}

/** Real-Debrid rechaza el archivo (error 35, infringing_file). */
function BlockedFile({ torrentId }: { torrentId?: string }) {
  const navigate = useNavigate()
  const del = useDeleteTorrents()
  const [removed, setRemoved] = useState(false)
  return (
    <div className="space-y-4 rounded-2xl border border-amber-500/20 bg-amber-500/10 p-4">
      <div className="flex gap-3">
        <Ban className="size-5 shrink-0 text-amber-400" />
        <div className="text-sm">
          <p className="font-medium text-amber-200">Real-Debrid ha bloqueado este archivo</p>
          <p className="mt-1 text-amber-200/70">
            Está marcado por derechos de autor y Real-Debrid no permite reproducirlo ni descargarlo. Suele pasar con
            torrents concretos: otro torrent del mismo título normalmente funciona.
          </p>
        </div>
      </div>
      <div className="flex gap-2">
        <Button className="flex-1" onClick={() => navigate(-1)}>
          <ArrowLeft className="size-4" /> Elegir otro
        </Button>
        {torrentId && !removed ? (
          <Button
            variant="danger"
            className="flex-1"
            loading={del.isPending}
            onClick={() => del.mutate([torrentId], { onSuccess: () => setRemoved(true) })}
          >
            <Trash2 className="size-4" /> Quitar de RD
          </Button>
        ) : null}
      </div>
    </div>
  )
}
