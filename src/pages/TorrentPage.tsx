import { useMemo, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import {
  Play,
  Download,
  Copy,
  Share2,
  Trash2,
  RotateCcw,
  FileVideo,
  Package,
  ChevronRight,
  File as FileIcon,
  ListChecks,
  CheckSquare,
  Square,
  Tv,
  Cast,
  EllipsisVertical,
  Loader2,
  HardDrive,
  Star,
} from 'lucide-react'
import { rd, type RdTorrentFile } from '../api/realdebrid'
import { useDeleteTorrents, useReinsert, useTorrentInfo } from '../hooks/rd'
import { useSettings, type CastRecord } from '../store/settings'
import { useLibraryMeta } from '../hooks/libraryMeta'
import { getMeta, type MetaPreview } from '../api/catalog'
import { useQuery } from '@tanstack/react-query'
import { useCastTorrent, useUncast } from '../hooks/cast'
import { ImdbPicker, guessTitle } from '../components/ImdbPicker'
import { imdbFromOriginalName } from '../api/catalog'
import { CastBadge } from '../components/ui'
import { offlinePrefix, startFileOffline } from '../offline/start'
import { useOfflineProgress } from '../offline/store'
import { toast } from '../store/toast'
import {
  copyText,
  fileName,
  formatBytes,
  formatDate,
  formatSpeed,
  isActiveStatus,
  isVideo,
  pickFiles,
  playerUrl,
  shareOrCopy,
  cn,
  linkMap,
  rdDate,
  castOpenUrl,
} from '../lib/utils'
import {
  Button,
  CenterSpinner,
  ErrorBox,
  ProgressBar,
  Sheet,
  SheetAction,
  Spinner,
  StatusBadge,
  TopBar,
} from '../components/ui'

export default function TorrentPage() {
  const { id = '', fileId: fileParam } = useParams()
  /** Colecciones: la página se centra en un solo archivo (una película del torrent). */
  const focusId = fileParam ? Number(fileParam) : null
  const focused = focusId !== null
  const navigate = useNavigate()
  const location = useLocation()
  const { data: info, isPending, error, refetch } = useTorrentInfo(id)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [editing, setEditing] = useState<Set<number> | null>(null)
  const [fileSheet, setFileSheet] = useState<{ file: RdTorrentFile; link: string } | null>(null)
  const del = useDeleteTorrents()
  const reinsert = useReinsert()
  const fileSelection = useSettings((s) => s.fileSelection)
  const castEnabled = useSettings((s) => s.castEnabled)
  const castRecord = useSettings((s) => (info ? s.castHistory.find((c) => c.hash === info.hash.toLowerCase()) : undefined))

  /** Reproducir un archivo con libmedia (con el id de IMDb para sus subtítulos, si se conoce). */
  async function playFile(f: RdTorrentFile) {
    if (!info) return
    // En una colección, los subtítulos son los de la película de ese archivo
    let imdb = focusMap ? focusMap.id : subsIdFor(castRecord, f.path)
    if (!imdb && info.original_filename) {
      const found = await imdbFromOriginalName(info.original_filename).catch(() => null)
      if (found) imdb = subsIdFromPick(found, f.path)
    }
    navigate(`/play/${info.hash.toLowerCase()}/${f.id}${imdb ? `?imdb=${encodeURIComponent(imdb)}` : ''}`)
  }
  const cast = useCastTorrent()
  const uncast = useUncast()
  const [pickImdb, setPickImdb] = useState(false)

  const links = useMemo(() => (info ? linkMap(info) : new Map<number, string>()), [info])
  const files = useMemo(
    () =>
      [...(info?.files ?? [])].sort((a, b) => b.selected - a.selected || a.path.localeCompare(b.path)),
    [info],
  )

  // Carátula y descripción del título (misma identificación que la Biblioteca)
  const torrentMeta = useLibraryMeta(info && !focused ? [info] : [])[0]?.meta ?? null
  // Título asociado al archivo de la colección (asociación hecha a mano en la Biblioteca)
  const focusMap = useSettings((s) => (info && focused ? s.libraryMap[`${info.hash.toLowerCase()}|${focusId}`] : undefined))
  const metaRef = focused ? focusMap : torrentMeta
  const detail = useQuery({
    queryKey: ['catalog', 'meta', metaRef?.type, metaRef?.id],
    queryFn: () => getMeta(metaRef!.type, metaRef!.id),
    enabled: !!metaRef?.id,
    staleTime: 24 * 60 * 60_000,
    retry: false,
  })

  if (isPending || error || !info)
    return (
      <>
        <TopBar back backTo={(location.state as { from?: string } | null)?.from ?? '/'} title="Torrent" />
        {isPending ? <CenterSpinner /> : <ErrorBox error={error} onRetry={() => refetch()} />}
      </>
    )

  const focusFile = focused ? info.files.find((f) => f.id === focusId) : undefined
  // En una colección la carátula sale de la ficha del título del archivo
  const libMeta: MetaPreview | null = focused
    ? detail.data && focusMap
      ? { ...detail.data, id: focusMap.id, type: focusMap.type }
      : null
    : torrentMeta
  const shownFiles = focusFile ? [focusFile] : files
  const videoCount = info.files.filter((f) => isVideo(f.path)).length
  const waiting = info.status === 'waiting_files_selection' && !focused
  const isEditing = editing !== null || waiting
  const defaultPick = () => {
    const picked = pickFiles(info.files, fileSelection)
    return new Set(picked === 'all' ? info.files.map((f) => f.id) : picked)
  }
  const editSet = editing ?? (waiting ? defaultPick() : new Set<number>())

  function toggleFile(fid: number) {
    const next = new Set(editSet)
    if (next.has(fid)) next.delete(fid)
    else next.add(fid)
    setEditing(next)
  }

  function doCast(imdbId?: string, title?: string) {
    cast.mutate(
      { id: info!.id, imdbId, title },
      { onSuccess: (out) => setPickImdb(out.kind === 'need_imdb') },
    )
  }

  function applySelection() {
    if (editSet.size === 0) return toast.error('Selecciona al menos un archivo')
    reinsert.mutate(
      { info: info!, fileIds: [...editSet] },
      {
        onSuccess: (next) => {
          setEditing(null)
          if (next.id !== info!.id) navigate(`/torrent/${next.id}`, { replace: true })
        },
      },
    )
  }

  return (
    <>
      <TopBar
        back
        backTo={(location.state as { from?: string } | null)?.from ?? '/'}
        title={focused ? 'Película' : 'Torrent'}
        right={
          <button
            onClick={() => setConfirmDelete(true)}
            className="flex size-11 items-center justify-center rounded-full text-red-400 active:bg-zinc-800"
            aria-label="Borrar torrent"
          >
            <Trash2 className="size-5" />
          </button>
        }
      />

      <section className="relative isolate px-4 pt-4 pb-2">
        {detail.data?.background ? (
          <div className="absolute inset-0 -z-10 overflow-hidden">
            <img src={detail.data.background} alt="" className="size-full object-cover opacity-30" />
            <div className="absolute inset-0 bg-gradient-to-b from-zinc-950/40 to-zinc-950" />
          </div>
        ) : null}
        {libMeta ? (
          // float: la descripción da la vuelta a la carátula y, al acabar esta, ocupa todo el ancho
          <div className="min-w-0">
            {libMeta.poster ? (
              <img src={libMeta.poster} alt="" className="float-left mr-4 mb-2 aspect-[2/3] w-28 rounded-xl bg-zinc-800 object-cover shadow-xl" />
            ) : null}
            <h2 className="text-xl leading-tight font-bold break-words">{libMeta.name}</h2>
            <p className="mt-1 flex flex-wrap items-center gap-x-1 text-sm text-zinc-400">
              {libMeta.releaseInfo}
              {libMeta.imdbRating ? (
                <>
                  · <Star className="size-3.5 fill-amber-400 text-amber-400" /> {libMeta.imdbRating}
                </>
              ) : null}
            </p>
            {detail.data?.description ? (
              <p className="mt-3 text-sm leading-relaxed text-zinc-300">{detail.data.description}</p>
            ) : null}
          </div>
        ) : (
          <h2 className="text-lg leading-snug font-semibold break-words">{focusMap?.label ?? (focusFile ? fileName(focusFile.path) : info.filename)}</h2>
        )}
        <div className="clear-both" />
        <div className="clear-both" />
        <div className="mt-2 flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm text-zinc-400">
            <StatusBadge status={info.status} />
            <span>{formatBytes(focusFile?.bytes ?? info.bytes)}</span>
            <span>·</span>
            <span>{formatDate(rdDate(info.added))}</span>
            {info.seeders ? <span>· {info.seeders} seeds</span> : null}
            {castRecord && !focused ? <CastBadge /> : null}
          </div>
          {/* Stremio y Reinsertar son del torrent entero: en una colección quedan en "Ver el torrent completo" */}
          <div className={cn('flex shrink-0 items-center gap-2', focused && 'hidden')}>
            {castRecord ? (
              <a
                href={castOpenUrl(castRecord)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#5b7cf5]/15 px-3 py-2 text-sm text-[#8ca6fa] active:bg-[#5b7cf5]/25"
              >
                <Play className="size-4" /> Stremio
              </a>
            ) : null}
          <button
            onClick={() =>
              reinsert.mutate(
                { info },
                { onSuccess: (next) => navigate(`/torrent/${next.id}`, { replace: true }) },
              )
            }
            disabled={reinsert.isPending}
            title="Vuelve a añadirlo con los mismos archivos y borra este"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-zinc-800 px-3 py-2 text-sm text-emerald-400 active:bg-zinc-700 disabled:opacity-50"
          >
            <RotateCcw className="size-4" /> Reinsertar
          </button>
          </div>
        </div>
        {isActiveStatus(info.status) ? (
          <div className="mt-3 space-y-1">
            <ProgressBar value={info.progress} />
            <div className="flex justify-between text-xs text-zinc-500">
              <span>{Math.round(info.progress)}%</span>
              <span>{formatSpeed(info.speed)}</span>
            </div>
          </div>
        ) : null}
        {!focused && ((castEnabled && info.status === 'downloaded') || castRecord) ? (
          <div className="mt-4 flex gap-2">
            {castEnabled && info.status === 'downloaded' ? (
              <Button variant="primary" className="flex-1" loading={cast.isPending && !pickImdb} onClick={() => doCast(libMeta?.id)}>
                <Cast className="size-4" /> {castRecord ? 'Reenviar a DMM Cast' : 'Enviar a DMM Cast'}
              </Button>
            ) : null}
            {castRecord ? (
              <button
                onClick={() => uncast.mutate(castRecord)}
                disabled={uncast.isPending}
                className="inline-flex min-h-11 flex-1 items-center justify-center rounded-xl bg-red-500/15 px-4 text-sm text-red-400 active:bg-red-500/25 disabled:opacity-50"
              >
                Quitar de DMM Cast
              </button>
            ) : null}
          </div>
        ) : null}
      </section>

      <div className="flex items-center justify-between px-4 pt-4 pb-2">
        <h3 className="text-sm font-medium text-zinc-400">
          {focused ? 'Archivo' : `Archivos (${info.files.filter((f) => f.selected).length}/${info.files.length})`}
        </h3>
        {!focused && !waiting && info.files.length > 1 ? (
          <button
            onClick={() => setEditing(isEditing ? null : new Set(info.files.filter((f) => f.selected).map((f) => f.id)))}
            className="flex items-center gap-1.5 py-1 text-sm text-emerald-400"
          >
            <ListChecks className="size-4" /> {isEditing ? 'Cancelar' : 'Cambiar selección'}
          </button>
        ) : null}
      </div>

      {waiting ? (
        <p className="mx-4 mb-2 rounded-xl bg-amber-500/10 p-3 text-sm text-amber-300">
          Este torrent espera a que elijas qué archivos descargar.
        </p>
      ) : null}

      <ul className="divide-y divide-white/5">
        {shownFiles.map((f) => {
          const link = links.get(f.id)
          const checked = editSet.has(f.id)
          const Icon = isVideo(f.path) ? FileVideo : FileIcon
          return (
            <li key={f.id} className="flex items-stretch">
              <button
                disabled={!isEditing && !link}
                onClick={() => (isEditing ? toggleFile(f.id) : link && playFile(f))}
                className={cn(
                  'flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left active:bg-zinc-900',
                  !f.selected && !isEditing && 'opacity-40',
                )}
              >
                {isEditing ? (
                  checked ? (
                    <CheckSquare className="size-5 shrink-0 text-emerald-400" />
                  ) : (
                    <Square className="size-5 shrink-0 text-zinc-600" />
                  )
                ) : (
                  <Icon className={cn('size-5 shrink-0', link ? 'text-emerald-400' : 'text-zinc-500')} />
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-sm break-words text-zinc-100">{fileName(f.path)}</p>
                  <p className="mt-0.5 text-xs text-zinc-500">
                    {formatBytes(f.bytes)}
                    {!isEditing ? <FileOfflineDone hash={info.hash} fileId={f.id} /> : null}
                    {f.path.split('/').length > 2 ? ` · ${f.path.split('/').slice(1, -1).join('/')}` : ''}
                  </p>
                  {!isEditing ? <FileOfflineBar hash={info.hash} fileId={f.id} /> : null}
                </div>
                {!isEditing && link ? <Play className="size-5 shrink-0 text-zinc-400" /> : null}
              </button>
              {!isEditing && link ? (
                <button
                  onClick={() => setFileSheet({ file: f, link })}
                  aria-label="Más opciones"
                  className="flex shrink-0 items-center px-3 text-zinc-400 active:bg-zinc-900"
                >
                  <EllipsisVertical className="size-5" />
                </button>
              ) : null}
            </li>
          )
        })}
      </ul>

      {focused ? (
        <>
          <h3 className="px-4 pt-6 pb-2 text-sm font-medium text-zinc-400">Colección</h3>
          <Link
            to={`/torrent/${info.id}`}
            state={{ from: location.pathname }}
            className="flex items-center gap-3 border-y border-white/5 px-4 py-3 active:bg-zinc-900"
          >
            <Package className="size-5 shrink-0 text-emerald-400" />
            <div className="min-w-0 flex-1">
              <p className="text-sm text-zinc-100">Ver el torrent completo</p>
              <p className="mt-0.5 truncate text-xs text-zinc-500">
                {videoCount} vídeos · {info.filename}
              </p>
            </div>
            <ChevronRight className="size-5 shrink-0 text-zinc-500" />
          </Link>
        </>
      ) : null}

      {isEditing ? (
        <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-30 mx-auto flex max-w-3xl gap-2 border-t border-white/5 bg-zinc-900/95 p-3 backdrop-blur">
          <Button
            className="flex-1"
            onClick={() =>
              setEditing(editSet.size === info.files.length ? new Set() : new Set(info.files.map((f) => f.id)))
            }
          >
            {editSet.size === info.files.length ? 'Ninguno' : 'Todos'}
          </Button>
          <Button variant="primary" className="flex-1" loading={reinsert.isPending} onClick={applySelection}>
            {waiting ? 'Descargar' : 'Aplicar'} ({editSet.size})
          </Button>
        </div>
      ) : null}

      <Sheet open={confirmDelete} onClose={() => setConfirmDelete(false)} title={focused ? '¿Borrar el torrent entero?' : '¿Borrar este torrent?'}>
        {focused ? (
          // En Real-Debrid no se puede borrar un solo archivo: se van todos los del torrent
          <p className="mb-2 text-sm text-amber-300">
            Esta película forma parte de una colección. Se borrarán sus {info.files.filter((f) => f.selected).length} archivos, no solo este.
          </p>
        ) : null}
        <p className="text-sm break-words text-zinc-400">{info.filename}</p>
        <div className="mt-5 flex gap-2">
          <Button className="flex-1" onClick={() => setConfirmDelete(false)}>
            Cancelar
          </Button>
          <Button
            variant="danger"
            className="flex-1"
            loading={del.isPending}
            // Tras eliminar se vuelve a la pantalla de origen (la ficha de la serie, Fuentes…), no siempre a Biblioteca
            onClick={() =>
              del.mutate([info.id], {
                onSuccess: () => navigate((location.state as { from?: string } | null)?.from ?? '/', { replace: true }),
              })
            }
          >
            Borrar
          </Button>
        </div>
      </Sheet>

      <FileSheet
        target={fileSheet}
        onClose={() => setFileSheet(null)}
        torrentId={info.id}
        originalName={info.original_filename}
        castRecord={castRecord}
        hash={info.hash}
        torrentName={info.filename}
        imdbId={focusMap?.id}
      />

      <ImdbPicker
        open={pickImdb}
        initialQuery={guessTitle(info.filename)}
        onClose={() => setPickImdb(false)}
        loading={cast.isPending}
        onPick={(imdbId) => doCast(imdbId)}
      />
    </>
  )
}

/** Hoja de acciones de un archivo: desrestringe el enlace al abrirse para poder usar <a href> (iOS bloquea window.open tras async). */
/** Id de IMDb (o tt:temporada:episodio) para los subtítulos, si el torrent se envió a cast. */
function subsIdFor(c: CastRecord | undefined, path?: string): string | undefined {
  if (!c) return undefined
  if (!c.keys.some((k) => k.includes(':'))) return c.imdbId
  const m = path?.match(/s(\d{1,2})[ ._-]?e(\d{1,3})/i) ?? path?.match(/\b(\d{1,2})x(\d{2,3})\b/i)
  return m ? `${c.imdbId}:${Number(m[1])}:${Number(m[2])}` : undefined
}

/** Id de subtítulos a partir del id del título (tt123) y el nombre del archivo (SxxEyy). */
function subsIdFromPick(imdbId: string, path: string): string {
  const m = path.match(/s(\d{1,2})[ ._-]?e(\d{1,3})/i) ?? path.match(/\b(\d{1,2})x(\d{2,3})\b/i)
  return m ? `${imdbId}:${Number(m[1])}:${Number(m[2])}` : imdbId
}

/** Barra de progreso de la descarga sin conexión de un archivo (solo mientras descarga). */
function FileOfflineBar({ hash, fileId }: { hash: string; fileId: number }) {
  const prog = useOfflineProgress((s) => s.active[`${offlinePrefix(hash)}${fileId}`])
  if (!prog || prog.error) return null
  const pct = prog.size ? Math.round((prog.received / prog.size) * 100) : 0
  return (
    <div className="mt-1.5">
      <ProgressBar value={pct} />
      <p className="mt-0.5 text-[11px] text-emerald-300">
        {prog.paused ? 'Descarga en pausa' : 'Guardando para ver sin conexión'} · {pct}%
      </p>
    </div>
  )
}

/** Check junto al archivo cuando ya está guardado para ver sin conexión. */
function FileOfflineDone({ hash, fileId }: { hash: string; fileId: number }) {
  const done = useSettings((s) => !!s.offline[`${offlinePrefix(hash)}${fileId}`])
  return done ? <HardDrive aria-label="Disponible sin conexión" className="ml-1.5 inline size-3.5 align-[-2px] text-emerald-400" /> : null
}

/** Guardar un archivo para verlo sin conexión (estado: disponible, en curso o botón). */
function OfflineFileAction({ hash, fileId, u, torrentName }: { hash: string; fileId: number; u: { download: string; filename: string; filesize: number }; torrentName?: string }) {
  const key = `${offlinePrefix(hash)}${fileId}`
  const done = useSettings((s) => !!s.offline[key])
  const prog = useOfflineProgress((s) => s.active[key])
  const [busy, setBusy] = useState(false)
  if (done) {
    return <p className="flex items-center gap-2 px-3 py-2 text-sm text-emerald-300"><HardDrive className="size-5" /> Disponible sin conexión</p>
  }
  if (prog && !prog.error) {
    // Opción deshabilitada mientras descarga; a la derecha, porcentaje e icono de carga
    const pct = prog.size ? Math.round((prog.received / prog.size) * 100) : 0
    return (
      <button disabled className="flex w-full items-center gap-4 rounded-xl px-2 py-3 text-left text-zinc-100">
        <span className="flex size-6 items-center justify-center">
          <Download className="size-5" />
        </span>
        <span className="flex-1 opacity-40">Guardar para ver sin conexión</span>
        <span className="flex items-center gap-2 text-sm tabular-nums text-emerald-300">
          {prog.paused ? 'En pausa · ' : ''}
          {pct}%
          {prog.paused ? null : <Loader2 className="size-5 animate-spin" />}
        </span>
      </button>
    )
  }
  return (
    <SheetAction
      icon={<Download className="size-5" />}
      loading={busy}
      onClick={async () => {
        setBusy(true)
        try {
          await startFileOffline(hash, fileId, u, torrentName)
          toast.success('Descarga iniciada')
        } catch (e) {
          toast.error(e instanceof Error ? e.message : 'No se pudo descargar')
        } finally {
          setBusy(false)
        }
      }}
    >
      Guardar para ver sin conexión
    </SheetAction>
  )
}

export function FileSheet({
  target,
  onClose,
  torrentId,
  originalName,
  castRecord,
  hash,
  torrentName,
  imdbId,
}: {
  target: { file?: RdTorrentFile; link: string; title?: string } | null
  onClose: () => void
  torrentId?: string
  /** Nombre original del torrent (título y año), para encontrar el id de IMDb si no está guardado. */
  originalName?: string
  castRecord?: CastRecord
  /** Hash del torrent (para la clave de las descargas sin conexión). */
  hash?: string
  /** Nombre del torrent (para identificar el título como hace la Biblioteca). */
  torrentName?: string
  /** Id de IMDb ya conocido del archivo (película de una colección), para los subtítulos. */
  imdbId?: string
}) {
  const navigate = useNavigate()
  const player = useSettings((s) => s.player)
  const link = target?.link ?? ''
  const unrestrict = useQuery({
    queryKey: ['unrestrict', link],
    queryFn: () => rd.unrestrict(link),
    enabled: !!target,
    staleTime: 60 * 60_000,
  })
  const u = unrestrict.data
  const title = target?.title ?? (target?.file ? fileName(target.file.path) : u?.filename)

  return (
    <Sheet open={!!target} onClose={onClose} title={<span className="line-clamp-2 break-words">{title}</span>}>
      {unrestrict.isPending ? (
        <div className="flex items-center gap-3 py-6 text-sm text-zinc-400">
          <Spinner /> Generando enlace…
        </div>
      ) : unrestrict.error ? (
        <ErrorBox error={unrestrict.error} onRetry={() => unrestrict.refetch()} />
      ) : u ? (
        <div className="pb-2">
          <p className="mb-2 text-xs text-zinc-500">
            {formatBytes(u.filesize)} · {u.mimeType}
          </p>
          {torrentId && target?.file ? (
            <SheetAction
              icon={<Tv className="size-5" />}
              hint="Reproductor integrado (con versión transcodificada)"
              onClick={async () => {
                const path = target.file!.path
                let imdb = imdbId ?? subsIdFor(castRecord, path)
                if (!imdb && originalName) {
                  // Coincidencia exacta de título y año en Cinemeta; si no es clara, se reproduce sin subtítulos
                  const found = await imdbFromOriginalName(originalName).catch(() => null)
                  if (found) imdb = subsIdFromPick(found, path)
                }
                navigate(`/play/${(hash ?? '').toLowerCase()}/${target.file!.id}${imdb ? `?imdb=${encodeURIComponent(imdb)}` : ''}`)
              }}
            >
              Ver aquí
            </SheetAction>
          ) : null}
          <ActionLink
            href={playerUrl(player, u.download)}
            icon={<Play className="size-5" />}
            hint={player === 'browser' ? 'Abrir el archivo en el navegador' : `Abrir en ${player.toUpperCase()}`}
          >
            Reproducir
          </ActionLink>
          {hash && target?.file ? <OfflineFileAction hash={hash} fileId={target.file.id} u={u} torrentName={torrentName} /> : null}
          <SheetAction
            icon={<Copy className="size-5" />}
            onClick={async () => {
              if (await copyText(u.download)) toast.success('Enlace copiado')
            }}
          >
            Copiar enlace
          </SheetAction>
          <SheetAction
            icon={<Share2 className="size-5" />}
            onClick={async () => {
              const r = await shareOrCopy({ title: u.filename, url: u.download })
              if (r === 'copied') toast.success('Enlace copiado')
            }}
          >
            Compartir enlace
          </SheetAction>
          <ActionLink href={u.download} download icon={<Download className="size-5" />}>
            Descargar archivo
          </ActionLink>
        </div>
      ) : null}
    </Sheet>
  )
}

function ActionLink({
  href,
  icon,
  children,
  hint,
  download,
}: {
  href?: string
  icon: React.ReactNode
  children: React.ReactNode
  hint?: string
  download?: boolean
}) {
  return (
    <a
      href={href}
      target={href?.startsWith('http') ? '_blank' : undefined}
      rel="noreferrer"
      download={download || undefined}
      aria-disabled={!href}
      className={cn(
        'flex w-full items-center gap-4 rounded-xl px-2 py-3 text-zinc-100 active:bg-zinc-800',
        !href && 'pointer-events-none opacity-40',
      )}
    >
      <span className="flex size-6 items-center justify-center">{icon}</span>
      <span className="flex-1">
        <span className="block">{children}</span>
        {hint ? <span className="block text-xs text-zinc-500">{hint}</span> : null}
      </span>
    </a>
  )
}
