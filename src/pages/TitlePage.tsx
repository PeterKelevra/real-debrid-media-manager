import { useMemo, useState } from 'react'
import { useQueries } from '@tanstack/react-query'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router'
import { Star, Users, HardDrive, Plus, Zap, ListVideo, PackageOpen, Cast, Play, Trash2, Search, X, EllipsisVertical } from 'lucide-react'
import type { MediaType, MetaVideo, TorrentResult } from '../api/catalog'
import { rd, type RdTorrent, type RdTorrentInfo } from '../api/realdebrid'
import { useAddHash, useDeleteTorrents, useMeta, useStreams, useTorrents } from '../hooks/rd'
import { useSettings, type StreamSort } from '../store/settings'
import { useSeriesLibrary, useSeriesCastEpisodes, useSeriesEpisodeFiles, useSeriesTorrents, type LibraryEpisode } from '../hooks/seriesLibrary'
import { useCastHash, useUncast } from '../hooks/cast'
import { cancelOfflineDownload, useOfflineProgress } from '../offline/store'
import { cn, formatBytes, isActiveStatus, STATUS_LABEL } from '../lib/utils'
import { CastBadge, CenterSpinner, Chip, EmptyState, ErrorBox, Sheet, SheetAction, SortSelect, Spinner, StatusBadge, TopBar, breakable } from '../components/ui'

type SortKey = StreamSort
/** Resultado que RD suele bloquear: nombre típico de bloqueo y sin caché en RD. */
const SORT_LABEL: Record<SortKey, string> = { quality: 'Calidad', seeders: 'Seeds', size: 'Tamaño' }
const QUALITIES = ['4K', '1080p', '720p', 'SD', '?']

export default function TitlePage() {
  const { type = 'movie', id = '' } = useParams() as { type: MediaType; id: string }
  const [params] = useSearchParams()
  const location = useLocation()
  const meta = useMeta(type, id)

  const seasons = useMemo(() => {
    const set = new Set<number>()
    for (const v of meta.data?.videos ?? []) if (v.season > 0) set.add(v.season)
    return [...set].sort((a, b) => a - b)
  }, [meta.data])

  // La temporada elegida se recuerda por serie: si la URL no la trae, se usa la última elegida
  const seasonKey = `rdmm-season-${id}`
  const rememberedSeason = Number(localStorage.getItem(seasonKey)) || 0
  const season = Number(params.get('s')) || (seasons.includes(rememberedSeason) ? rememberedSeason : 0) || seasons[0] || 1
  const episode = Number(params.get('e')) || 0
  // Episodios que tienes en tu biblioteca (torrent por episodio o pack con todos los capítulos)
  const libraryEpisodes = useSeriesLibrary(id)
  const navigate = useNavigate()
  const playEpisode = (ep: number, lib: LibraryEpisode) =>
    navigate(`/play/${lib.hash}/${lib.fileId}?imdb=${encodeURIComponent(`${id}:${season}:${ep}`)}`)

  // Episodios enviados a DMM Cast ("temporada:episodio") para marcarlos en la lista
  const episodeFiles = useSeriesEpisodeFiles(id)
  const castedEpisodes = useSeriesCastEpisodes(id)
  const episodes = useMemo(
    () => (meta.data?.videos ?? []).filter((v) => v.season === season).sort((a, b) => a.episode - b.episode),
    [meta.data, season],
  )

  const streamId = type === 'movie' ? id : episode ? `${id}:${season}:${episode}` : null
  const m = meta.data

  // Elegir episodio (o volver a la lista) añade una entrada al historial: el botón volver regresa a la lista de episodios
  // "Atrás": desde un capítulo vuelve a la serie; desde la serie, a la pantalla de origen (Biblioteca o Explorar)
  const backFromTitle = () => {
    if (params.get('e')) {
      navigate(
        { pathname: location.pathname, search: `?s=${params.get('s') ?? season}` },
        { state: location.state },
      )
    } else {
      // back: la pantalla de origen recupera su posición
      navigate((location.state as { from?: string } | null)?.from ?? '/', { state: { back: true } })
    }
  }
  const setSE = (s: number, e = 0, push = false) => {
    localStorage.setItem(seasonKey, String(s))
    // Se conserva el origen de la ficha (state) para que "Atrás" siga llevando a Biblioteca o Explorar
    navigate(
      { pathname: location.pathname, search: `?${new URLSearchParams(e ? { s: String(s), e: String(e) } : { s: String(s) })}` },
      { replace: !push, state: location.state },
    )
  }

  return (
    <>
      <TopBar back onBack={backFromTitle} title={m?.name ?? ''} />
      {meta.isPending ? (
        <CenterSpinner />
      ) : meta.error || !m ? (
        <ErrorBox error={meta.error} onRetry={() => meta.refetch()} />
      ) : (
        <>
          <section className="relative">
            {m.background ? (
              <div className="absolute inset-0 -z-10 overflow-hidden">
                <img src={m.background} alt="" className="size-full object-cover opacity-30" />
                <div className="absolute inset-0 bg-gradient-to-b from-zinc-950/40 to-zinc-950" />
              </div>
            ) : null}
            <div className="p-4">
              {m.poster ? (
                // float: la descripción da la vuelta a la carátula y, al acabar esta, ocupa todo el ancho
                <img src={m.poster} alt="" className="float-left mr-4 mb-2 aspect-[2/3] w-28 rounded-xl object-cover shadow-xl" />
              ) : null}
              <div className="min-w-0 pt-1">
                <h2 className="text-xl leading-tight font-bold">{m.name}</h2>
                <p className="mt-1 flex flex-wrap items-center gap-x-2 text-sm text-zinc-400">
                  <span>{m.releaseInfo ?? m.year}</span>
                  {m.runtime ? <span>· {m.runtime}</span> : null}
                  {m.imdbRating ? (
                    <span className="flex items-center gap-1">
                      · <Star className="size-3.5 fill-amber-400 text-amber-400" /> {m.imdbRating}
                    </span>
                  ) : null}
                </p>
                {m.description ? <Description text={m.description} /> : null}
                {m.genres?.length ? <p className="mt-1 text-xs text-zinc-500">{m.genres.slice(0, 3).join(' · ')}</p> : null}
                <a
                  href={`https://www.imdb.com/title/${id}/`}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-2 inline-block text-xs text-amber-400"
                >
                  Ver en IMDb
                </a>
              </div>
            </div>
            <div className="clear-both" />
          </section>

          {type === 'series' ? (
            <>
              <div className="no-scrollbar sticky top-[calc(3.5rem+env(safe-area-inset-top))] z-10 flex gap-2 overflow-x-auto bg-zinc-950/90 px-4 py-3 backdrop-blur">
                {seasons.map((s) => (
                  <Chip key={s} active={s === season} onClick={() => setSE(s)}>
                    T{s}
                  </Chip>
                ))}
              </div>
              {episode ? (
                <EpisodeHeader
                  ep={episodes.find((e) => e.episode === episode)}
                  season={season}
                  episode={episode}
                  onBack={() => setSE(season, 0, true)}
                  inLibrary={libraryEpisodes.get(`${season}:${episode}`)}
                  onPlay={() => playEpisode(episode, libraryEpisodes.get(`${season}:${episode}`)!)}
                />
              ) : (
                <EpisodeList
                  episodes={episodes}
                  season={season}
                  onPick={(e) => setSE(season, e, true)}
                  casted={(e) => castedEpisodes.has(`${season}:${e}`)}
                  files={(e) => episodeFiles.get(`${season}:${e}`) ?? []}
                  onPlay={(e, lib) => playEpisode(e, lib)}
                  onOpen={(lib) => navigate(`/torrent/${lib.torrentId}`, { state: { from: location.pathname + location.search } })}
                />
              )}
            </>
          ) : null}

          {streamId ? (
            <Streams
              type={type}
              streamId={streamId}
              name={type === 'movie' ? m.name : `${m.name} S${pad(season)}E${pad(episode)}`}
              isEpisode={type === 'series'}
              imdbId={id}
              title={type === 'movie' ? m.name : `${m.name} T${season}E${episode}`}
            />
          ) : null}
        </>
      )}
    </>
  )
}

const pad = (n: number) => String(n).padStart(2, '0')

const EP_RE = /s\d{1,2}[ ._-]?e\d{1,3}/i
/** Pack: el addon devuelve el episodio buscado dentro de un torrent con más episodios. Devuelve el nombre del pack. */
function packName(r: TorrentResult, isEpisode: boolean): string | null {
  if (!isEpisode || !r.filename) return null
  const name = r.title.split(' · ')[0]
  return !EP_RE.test(name) && EP_RE.test(r.filename) ? name : null
}

function Description({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  return (
    <button onClick={() => setOpen(!open)} className="mt-3 block text-left">
      <p className={cn('text-sm leading-relaxed text-zinc-300', !open && 'line-clamp-3')}>{text}</p>
    </button>
  )
}

/** Calidad según el nombre del archivo. */
const qualityOf = (name: string) =>
  /2160|(?<![a-z0-9])(?:4k|uhd)(?![a-z0-9])/i.test(name) ? '4K' : /1080/.test(name) ? '1080p' : /720/.test(name) ? '720p' : /480|576|\bsd\b|dvd/i.test(name) ? 'SD' : null

/**
 * Lista de capítulos: miniatura, título y sinopsis de cada uno y, debajo, una fila por archivo que tienes
 * de ese capítulo con Reproducir. Tocar el capítulo abre su detalle (los torrents disponibles).
 */
function EpisodeList({
  episodes,
  season,
  onPick,
  casted,
  files,
  onPlay,
  onOpen,
}: {
  episodes: MetaVideo[]
  season: number
  /** Abrir el detalle del torrent de un archivo. */
  onOpen: (lib: LibraryEpisode) => void
  onPick: (ep: number) => void
  /** Episodio enviado a DMM Cast (según sus claves tt:temporada:episodio). */
  casted: (ep: number) => boolean
  /** Archivos del episodio en tu biblioteca (uno por torrent que lo contenga). */
  files: (ep: number) => LibraryEpisode[]
  onPlay: (ep: number, lib: LibraryEpisode) => void
}) {
  const offline = useSettings((st) => st.offline)
  const castHistory = useSettings((st) => st.castHistory)
  const active = useOfflineProgress((st) => st.active)
  // El archivo enviado a Cast: el envío de su torrent lleva la clave de este capítulo o el nombre del archivo.
  // Si el envío no dice qué capítulo es (sin claves de episodio), cuenta el torrent entero.
  const fileCasted = (ep: number, f: LibraryEpisode) => {
    const records = castHistory.filter((c) => c.hash.toLowerCase() === f.hash)
    if (!records.length) return false
    const isEpisodeKey = (k: string) => k.split(':').length >= 3
    const suffix = `:${season}:${ep}`
    if (records.some((c) => c.file === f.name || c.keys.some((k) => isEpisodeKey(k) && k.endsWith(suffix)))) return true
    return !records.some((c) => c.keys.some(isEpisodeKey))
  }
  if (!episodes.length) return <EmptyState icon={<ListVideo className="size-10" />} title="Sin episodios" />
  const now = Date.now()
  return (
    <ul className="divide-y divide-white/5">
      {episodes.map((e) => {
        const future = e.released ? new Date(e.released).getTime() > now : false
        const mine = files(e.episode)
        const anyFileCasted = mine.some((f) => fileCasted(e.episode, f))
        return (
          <li key={e.id} className="space-y-2 px-4 py-3">
            <button
              onClick={() => onPick(e.episode)}
              className={cn('flex w-full gap-3 text-left active:opacity-70', future && !mine.length && 'opacity-50')}
            >
              <div className="relative h-[68px] w-[120px] shrink-0 overflow-hidden rounded-md bg-zinc-800">
                {e.thumbnail ? (
                  <img
                    src={e.thumbnail}
                    alt=""
                    loading="lazy"
                    className="absolute inset-0 size-full object-cover"
                    onError={(ev) => (ev.currentTarget.style.display = 'none')}
                  />
                ) : null}
              </div>
              <div className="min-w-0 flex-1">
                <p className="line-clamp-2 text-[15px] leading-snug font-semibold">
                  {e.episode}. {e.name ?? e.title ?? `Episodio ${e.episode}`}
                </p>
                <div className="mt-0.5 flex items-center gap-2">
                  {e.released ? (
                    <p className="text-xs text-zinc-500">{new Date(e.released).toLocaleDateString('es')}</p>
                  ) : null}
                  {/* La marca va en el archivo enviado; aquí solo si el envío no es de ninguno de tus archivos */}
                  {casted(e.episode) && !anyFileCasted ? <CastBadge /> : null}
                  {mine.length > 1 ? <p className="text-xs text-zinc-500">{mine.length} versiones</p> : null}
                </div>
                {e.overview ? <p className="mt-1 line-clamp-3 text-xs text-zinc-400">{e.overview}</p> : null}
              </div>
            </button>
            {mine.map((f, i) => {
              const key = `${f.hash}|${f.fileId}`
              const quality = qualityOf(f.name)
              const down = active[key]
              return (
                // Fondo alterno muy suave para distinguir las versiones de un mismo capítulo
                <div key={key} className={cn('flex items-center gap-3 rounded-xl px-2.5 py-2', i % 2 === 0 ? 'bg-white/[0.06]' : 'bg-white/[0.025]')}>
                  {/* Tocar el archivo (fuera del play) abre el detalle de su torrent */}
                  <div className="min-w-0 flex-1 cursor-pointer active:opacity-70" onClick={() => onOpen(f)}>
                    <p className="truncate text-[13px] text-zinc-200">{f.name}</p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-400">
                      {quality ? <span className="rounded border border-zinc-500 px-1 py-px font-bold">{quality}</span> : null}
                      <span>{formatBytes(f.bytes)}</span>
                      {offline[key] ? <HardDrive className="size-3.5 text-emerald-400" aria-label="Disponible sin conexión" /> : null}
                      {fileCasted(e.episode, f) ? <CastBadge /> : null}
                      {down ? (
                        <span className="font-medium tabular-nums text-emerald-400">
                          {down.paused ? 'En pausa' : down.error ? 'Parada' : 'Descargando'} {down.size ? Math.round((down.received / down.size) * 100) : 0}%
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <button
                    onClick={() => onPlay(e.episode, f)}
                    aria-label="Reproducir"
                    className="flex size-[38px] shrink-0 items-center justify-center rounded-full bg-emerald-500 text-zinc-950 active:bg-emerald-400"
                  >
                    <Play className="size-4 fill-current" />
                  </button>
                </div>
              )
            })}
          </li>
        )
      })}
    </ul>
  )
}

function EpisodeHeader({
  ep,
  season,
  episode,
  onBack,
  inLibrary,
  onPlay,
}: {
  ep?: MetaVideo
  season: number
  episode: number
  onBack: () => void
  inLibrary?: LibraryEpisode
  onPlay: () => void
}) {
  return (
    <div className="mx-4 mb-1 flex items-center gap-3 rounded-2xl bg-zinc-900 p-3">
      <div className="min-w-0 flex-1">
        <p className="text-xs text-emerald-400">
          T{season} · E{episode}
        </p>
        <p className="truncate font-medium">{ep?.name ?? ep?.title ?? `Episodio ${episode}`}</p>
      </div>
      {inLibrary ? (
        <button onClick={onPlay} className="flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-2 text-sm font-medium text-zinc-950 active:bg-emerald-400">
          <Play className="size-4" /> Reproducir
        </button>
      ) : null}
      <button onClick={onBack} className="rounded-lg bg-zinc-800 px-3 py-2 text-sm active:bg-zinc-700">
        Episodios
      </button>
    </div>
  )
}

function Streams({
  type,
  streamId,
  name,
  isEpisode,
  imdbId,
  title,
}: {
  type: MediaType
  streamId: string
  name: string
  isEpisode: boolean
  imdbId: string
  title: string
}) {
  const { data, isPending, error, refetch } = useStreams(type, streamId)
  // Torrents de tu Real-Debrid con el hash de algún resultado. Un mismo pack puede estar añadido varias veces,
  // cada vez con un capítulo distinto seleccionado: se miran todos.
  const allTorrents = useTorrents().data
  const libraryMatches = useMemo(() => {
    const hashes = new Set((data ?? []).map((r) => r.hash.toLowerCase()))
    return (allTorrents ?? []).filter((t) => hashes.has(t.hash.toLowerCase()))
  }, [data, allTorrents])
  const libraryInfos = useQueries({
    queries: libraryMatches.map((t) => ({
      queryKey: ['library', 'torrent-info', t.id],
      queryFn: () => rd.torrentInfo(t.id),
      staleTime: 10 * 60_000,
    })),
  })
  const infoById = new Map<string, RdTorrentInfo>()
  libraryMatches.forEach((t, i) => {
    const info = libraryInfos[i]?.data
    if (info) infoById.set(t.id, info)
  })
  /**
   * El torrent de tu biblioteca que corresponde a un resultado. En un pack solo cuenta si tiene seleccionado
   * el archivo de este capítulo: tener el pack con otro capítulo no es tener este.
   */
  const libOf = (r: TorrentResult): RdTorrent | undefined => {
    const same = libraryMatches.filter((t) => t.hash.toLowerCase() === r.hash.toLowerCase())
    if (!same.length) return undefined
    const target = isEpisode ? r.filename?.toLowerCase() : undefined
    if (!target) return same[0]
    for (const t of same) {
      const info = infoById.get(t.id)
      // Sin el detalle no se sabe qué tiene seleccionado: no se da por tuyo (ver `checking`)
      if (info && (info.files.length <= 1 || info.files.some((f) => f.selected && f.path.toLowerCase().endsWith(target)))) return t
    }
    return undefined
  }
  /** Aún se está consultando qué archivos tiene seleccionados alguna copia de este torrent. */
  const checking = (r: TorrentResult) =>
    libraryMatches.some((t, i) => t.hash.toLowerCase() === r.hash.toLowerCase() && libraryInfos[i]?.isPending)
  const fileCounts = new Map<string, string>()
  const librarySizes = new Map<string, string>()
  for (const [id, info] of infoById) {
    const selected = info.files.filter((f) => f.selected)
    fileCounts.set(id, `${selected.length}/${info.files.length}`)
    librarySizes.set(id, formatBytes(selected.reduce((a, f) => a + f.bytes, 0)))
  }
  /** El torrent está en tu biblioteca, aunque sea con otros archivos seleccionados. */
  const hasHash = (r: TorrentResult) => libraryMatches.some((t) => t.hash.toLowerCase() === r.hash.toLowerCase())
  const add = useAddHash()
  const cast = useCastHash()
  const navigate = useNavigate()
  const location = useLocation()
  const play = (r: TorrentResult) => {
    const p = new URLSearchParams({ name, imdb: streamId })
    if (isEpisode && r.filename) p.set('f', r.filename)
    navigate(`/play/${r.hash.toLowerCase()}?${p}`)
  }
  const castEnabled = useSettings((s) => s.castEnabled)
  const castHistory = useSettings((s) => s.castHistory)
  const castHashes = useMemo(() => new Set(castHistory.map((c) => c.hash)), [castHistory])
  const uncast = useUncast()
  // Calidad y orden se guardan en los ajustes para no perderlos al volver
  const savedQuality = useSettings((s) => s.streamQuality)
  const sort = useSettings((s) => s.streamSort)
  const updateSettings = useSettings((s) => s.update)
  const setQuality = (q: string | null) => updateSettings({ streamQuality: q })
  const setSort = (v: SortKey) => updateSettings({ streamSort: v })
  const [picked, setPicked] = useState<TorrentResult | null>(null)
  // Eliminar cancela las descargas sin conexión sin terminar de ese torrent (clave "hash|archivo") y borra directamente
  const offlineActive = useOfflineProgress((st) => st.active)
  const deleteNow = async (t: RdTorrent) => {
    // También las paradas o con error: sin el torrent ya no se podrían reanudar
    const keys = Object.keys(offlineActive).filter((k) => k.toLowerCase().startsWith(`${t.hash.toLowerCase()}|`))
    await Promise.all(keys.map((k) => cancelOfflineDownload(k).catch(() => undefined)))
    del.mutate([t.id])
  }
  const del = useDeleteTorrents()
  const available = useMemo(() => QUALITIES.filter((q) => data?.some((r) => r.quality === q)), [data])
  // Si este título no tiene la calidad guardada, se muestran todas (sin olvidar la preferencia)
  const quality = savedQuality && available.includes(savedQuality) ? savedQuality : null

  // Filtro de texto (se guarda en la URL para conservarlo al volver)
  const [params, setParams] = useSearchParams()
  const text = params.get('q') ?? ''
  const setText = (v: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        if (v) next.set('q', v)
        else next.delete('q')
        return next
      },
      { replace: true },
    )
  const words = useMemo(() => text.toLowerCase().split(/\s+/).filter(Boolean), [text])

  // Fuente de los torrents: todos, en caché de RD, o solo los que ya tienes en tu Real-Debrid
  // El filtro de fuente se recuerda al volver a entrar
  const [sourceFilter, setSourceFilterState] = useState<'all' | 'rd' | 'lib'>(
    () => (localStorage.getItem('rdmm-source-filter') as 'all' | 'rd' | 'lib' | null) ?? 'all',
  )
  const setSourceFilter = (v: 'all' | 'rd' | 'lib') => {
    localStorage.setItem('rdmm-source-filter', v)
    setSourceFilterState(v)
  }
  // Torrents de tu Real-Debrid de esta serie (de la temporada elegida), para el filtro En biblioteca
  const seasonOfStream = isEpisode ? Number(streamId.split(':')[1]) : undefined
  const episodeOfStream = isEpisode ? Number(streamId.split(':')[2]) : undefined
  const seriesRows: TorrentResult[] = useSeriesTorrents(imdbId)
    // En la pantalla de un episodio, solo los torrents que contienen ese episodio
    .filter((st) =>
      seasonOfStream === undefined ||
      (episodeOfStream !== undefined
        ? st.files.has(`${seasonOfStream}:${episodeOfStream}`)
        : [...st.files.keys()].some((k) => k.startsWith(`${seasonOfStream}:`))),
    )
    .map((st) => {
      const text = st.torrent.filename
      const quality = /2160|(?<![a-z0-9])(?:4k|uhd)(?![a-z0-9])/i.test(text) ? '4K' : /1080/.test(text) ? '1080p' : /720/.test(text) ? '720p' : /480|576|sd\b|dvd/i.test(text) ? 'SD' : '?'
      const rankOf: Record<string, number> = { '4K': 4, '1080p': 3, '720p': 2, SD: 1 }
      const qualityRank = rankOf[quality] ?? 0
      const bytes = st.info ? st.info.files.filter((f) => f.selected).reduce((a, f) => a + f.bytes, 0) : st.torrent.bytes
      return {
        hash: st.torrent.hash.toLowerCase(),
        title: text,
        filename: undefined,
        quality,
        qualityRank,
        seeders: 0,
        size: bytes,
        sizeLabel: formatBytes(bytes),
        source: '',
        languages: '',
        cachedHint: false,
      }
    })
  const shown = useMemo(() => {
    if (sourceFilter === 'rd') return (data ?? []).filter((r) => r.cachedHint)
    if (sourceFilter === 'lib') {
      const inSources = (data ?? []).filter((r) => libOf(r))
      const hashes = new Set(inSources.map((r) => r.hash.toLowerCase()))
      return [...inSources, ...seriesRows.filter((r) => !hashes.has(r.hash))]
    }
    return data ?? []
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, sourceFilter, libraryMatches, libraryInfos, seriesRows])
  const list = useMemo(() => {
    const out = shown.filter((r) => {
      if (quality && r.quality !== quality) return false
      if (!words.length) return true
      const hay = `${r.title} ${r.filename ?? ''} ${r.source} ${r.languages}`.toLowerCase()
      return words.every((w) => hay.includes(w))
    })
    out.sort((a, b) =>
      sort === 'seeders'
        ? b.seeders - a.seeders
        : sort === 'size'
          ? b.size - a.size
          : Number(b.cachedHint) - Number(a.cachedHint) || b.qualityRank - a.qualityRank || b.seeders - a.seeders,
    )
    return out
  }, [shown, quality, sort, words])

  const pendingHash = add.isPending ? add.variables?.hash : undefined
  const castingHash = cast.isPending ? cast.variables?.hash : undefined
  const doCast = (r: TorrentResult, onlyFilename?: string) =>
    cast.mutate({ hash: r.hash, imdbId, title, name, onlyFilename })

  return (
    <section className="pt-3">
      <div className="flex items-center justify-between px-4 pb-2">
        <div className="flex items-center gap-5">
          <select
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value as 'all' | 'rd' | 'lib')}
              aria-label="Fuente de los torrents"
              className="h-9 rounded-lg bg-zinc-900 px-2.5 text-xs text-zinc-300 outline-none active:bg-zinc-800"
            >
              <option value="all">Todos</option>
              <option value="rd">En RD</option>
              <option value="lib">En biblioteca</option>
            </select>
          <h3 className="text-xs font-medium text-zinc-400">
            Torrents{' '}
            {data ? (
              <span className="text-zinc-600">
                ({list.length !== shown.length ? `${list.length} de ${shown.length}` : list.length})
              </span>
            ) : null}
          </h3>
        </div>
        <div className="flex items-center gap-2">
        <SortSelect
          value={sort}
          options={(Object.keys(SORT_LABEL) as SortKey[]).map((id) => ({ id, label: SORT_LABEL[id] }))}
          onChange={setSort}
        />
        </div>
      </div>
      {available.length > 1 ? (
        <div className="flex items-center gap-3 px-4 pb-3">
          <div className="no-scrollbar flex min-w-0 flex-1 gap-2 overflow-x-auto">
          <Chip active={!quality} onClick={() => setQuality(null)}>
            Todas
          </Chip>
          {available.map((q) => (
            <Chip key={q} active={quality === q} onClick={() => setQuality(q)}>
              {q}
            </Chip>
          ))}
          </div>
        </div>
      ) : null}
      {data?.length ? (
        <div className="px-4 pb-3">
          <div className="flex h-11 items-center gap-2 rounded-xl bg-zinc-900 px-3">
            <Search className="size-4 shrink-0 text-zinc-500" />
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Filtrar: castellano, x265, multi…"
              className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-zinc-600"
              type="search"
              enterKeyHint="search"
              autoCorrect="off"
              autoCapitalize="off"
            />
            {text ? (
              <button onClick={() => setText('')} aria-label="Borrar filtro">
                <X className="size-4 text-zinc-500" />
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {isPending ? (
        <CenterSpinner />
      ) : error ? (
        <ErrorBox error={error} onRetry={() => refetch()} />
      ) : list.length === 0 ? (
        <EmptyState
          icon={<PackageOpen className="size-10" />}
          title={data?.length ? 'Ningún torrent coincide con los filtros' : 'No se encontraron torrents'}
        >
          {data?.length ? 'Prueba con otro texto o con otra calidad.' : 'Los buscadores no han devuelto ningún torrent para este título.'}
        </EmptyState>
      ) : (
        <ul className="space-y-2 px-4 pb-6">
          {list.map((r) => {
            const inLib = libOf(r)
            const loading = pendingHash === r.hash
            const pack = packName(r, isEpisode)
            return (
              <li key={r.hash} className="rounded-2xl bg-zinc-900 p-3">
                <div className="flex items-start gap-2">
                  <div
                    className={cn('block min-w-0 flex-1 text-left', inLib && 'cursor-pointer')}
                    onClick={() =>
                      inLib && navigate(`/torrent/${inLib.id}`, { state: { from: location.pathname + location.search } })
                    }
                  >
                  <p
                    className="line-clamp-3 text-[13px] leading-snug break-words text-zinc-200"
                  >
                    {breakable(pack ?? r.title)}
                  </p>
                  {pack ? (
                    <p className="mt-0.5 break-words text-xs text-zinc-400">
                      Episodio: {breakable(r.filename ?? '')} · {r.sizeLabel}
                    </p>
                  ) : null}
                  {inLib && fileCounts.get(inLib.id) ? (
                    <p className="mt-0.5 text-xs text-zinc-400">
                      {fileCounts.get(inLib.id)} ficheros seleccionados
                    </p>
                  ) : null}
                  </div>
                  {/* El menú solo tiene opciones si lo tienes (eliminar) o si es un pack (solo este episodio) */}
                  {inLib || pack ? (
                    <button
                      onClick={() => setPicked(r)}
                      aria-label="Más opciones"
                      className="flex size-7 shrink-0 items-center justify-center rounded-lg text-zinc-400 active:bg-zinc-800"
                    >
                      <EllipsisVertical className="size-4" />
                    </button>
                  ) : null}
                </div>
                <div className="mt-2 flex items-center justify-between gap-2">
                <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-500">
                <span className="rounded-md bg-zinc-800 px-1.5 py-0.5 text-[11px] font-semibold text-zinc-200">
                {r.quality}
                </span>
                {r.sizeLabel && !pack ? (
                <span className="flex items-center gap-1">
                <HardDrive className="size-3" /> {(inLib && librarySizes.get(inLib.id)) ?? r.sizeLabel}
                </span>
                ) : null}
                <span className="flex items-center gap-1">
                <Users className="size-3" /> {r.seeders}
                </span>
                {r.source ? <span>{r.source}</span> : null}
                {r.languages ? <span>{r.languages}</span> : null}
                </p>
                {r.cachedHint || inLib || castHashes.has(r.hash) ? (
                <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
                {inLib && inLib.status !== 'downloaded' ? (
                isActiveStatus(inLib.status) ? (
                <span className="rounded-md bg-sky-500/15 px-1.5 py-0.5 text-[11px] font-medium text-sky-400">
                {STATUS_LABEL[inLib.status]} {Math.round(inLib.progress)}%
                </span>
                ) : (
                <StatusBadge status={inLib.status} />
                )
                ) : null}
                {castHashes.has(r.hash) ? <CastBadge /> : null}
                {r.cachedHint ? (
                <span className="flex items-center gap-1 rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[11px] font-medium text-emerald-400">
                <Zap className="size-3" /> En RD
                </span>
                ) : null}
                </div>
                ) : null}
                </div>
                <div className="mt-3 flex gap-2 border-t border-white/5 pt-3">
                  <CardAction icon={<Play className="size-4" />} label="Ver" onClick={() => play(r)} />
                  {castHashes.has(r.hash) ? (
                    <CardAction
                      tone="violetSoft"
                      icon={<Cast className="size-4" />}
                      label="Quitar"
                      disabled={uncast.isPending}
                      onClick={() => {
                        const record = castHistory.find((c) => c.hash === r.hash)
                        if (record) uncast.mutate(record)
                      }}
                    />
                  ) : castEnabled ? (
                    <CardAction
                      tone="violet"
                      icon={castingHash === r.hash ? <Spinner className="size-4 text-violet-300" /> : <Cast className="size-4" />}
                      label="Cast"
                      disabled={cast.isPending}
                      onClick={() => doCast(r)}
                    />
                  ) : null}
                  {inLib ? (
                    <>
                      <CardAction
                        tone="red"
                        icon={<Trash2 className="size-4" />}
                        label="Eliminar"
                        onClick={() => void deleteNow(inLib)}
                      />
                    </>
                  ) : (
                    <CardAction
                      tone="green"
                      solid
                      icon={loading ? <Spinner className="size-4 text-zinc-950" /> : <Plus className="size-4" />}
                      label="Añadir"
                      disabled={add.isPending || checking(r)}
                      // Un pack que ya tienes con otro capítulo: se añade solo el archivo de este
                      onClick={() => add.mutate({ hash: r.hash, name, onlyFilename: pack && hasHash(r) ? r.filename : undefined })}
                    />
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}

      <Sheet open={!!picked} onClose={() => setPicked(null)} title={<span className="line-clamp-2 break-words">{picked?.title}</span>}>
        {picked ? (
          <div className="pb-2">
            {/* "Solo este episodio" solo tiene sentido en un pack: en un torrent de un capítulo es lo mismo que Cast o Añadir */}
            {packName(picked, isEpisode) && castEnabled ? (
              <SheetAction
                icon={<Cast className="size-5" />}
                onClick={() => {
                  doCast(picked, picked.filename)
                  setPicked(null)
                }}
              >
                Enviar solo este episodio a DMM Cast
              </SheetAction>
            ) : null}
            {packName(picked, isEpisode) ? (
              <SheetAction
                icon={<ListVideo className="size-5" />}
                onClick={() => {
                  add.mutate({ hash: picked.hash, name, onlyFilename: picked.filename })
                  setPicked(null)
                }}
              >
                Añadir solo este episodio
              </SheetAction>
            ) : null}
            {libOf(picked) ? (
              <SheetAction
                icon={<Trash2 className="size-5" />}
                danger
                onClick={() => {
                  const t = libOf(picked)
                  setPicked(null)
                  if (t) void deleteNow(t)
                }}
              >
                Eliminar de Real-Debrid
              </SheetAction>
            ) : null}
          </div>
        ) : null}
      </Sheet>
    </section>
  )
}

const TONES = {
  zinc: 'bg-zinc-800 text-zinc-100 active:bg-zinc-700',
  violet: 'bg-violet-500/15 text-violet-300 active:bg-violet-500/25',
  green: 'bg-emerald-500/15 text-emerald-400 active:bg-emerald-500/25',
  red: 'bg-red-500/10 text-red-400 active:bg-red-500/20',
  redStrong: 'bg-red-500/25 text-red-300 active:bg-red-500/35',
  violetSoft: 'border border-red-500/30 bg-violet-500/15 text-red-400 active:bg-violet-500/25',
}

function CardAction({
  icon,
  label,
  onClick,
  tone = 'zinc',
  solid,
  disabled,
}: {
  icon: React.ReactNode
  label: string
  onClick: () => void
  tone?: keyof typeof TONES
  solid?: boolean
  disabled?: boolean
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={cn(
        'flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl text-[13px] font-medium disabled:opacity-50',
        solid ? 'bg-emerald-500 text-zinc-950 active:bg-emerald-400' : TONES[tone],
      )}
    >
      {icon}
      {label}
    </button>
  )
}
