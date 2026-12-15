import { useMemo, useState } from 'react'
import { useQueries } from '@tanstack/react-query'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router'
import { Star, Users, HardDrive, Plus, Zap, ListVideo, PackageOpen, Cast, Play, Trash2, Search, X, EllipsisVertical } from 'lucide-react'
import type { MediaType, MetaVideo, TorrentResult } from '../api/catalog'
import { rd, type RdTorrent } from '../api/realdebrid'
import { useAddHash, useDeleteTorrents, useLibraryHashes, useMeta, useStreams } from '../hooks/rd'
import { useSettings, type StreamSort } from '../store/settings'
import { useSeriesLibrary, useSeriesCastEpisodes, useSeriesTorrents, type LibraryEpisode } from '../hooks/seriesLibrary'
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
  const offlineItems = useSettings((st) => st.offline)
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
      navigate((location.state as { from?: string } | null)?.from ?? '/')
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
                  onPick={(e) => setSE(season, e, true)}
                  casted={(e) => castedEpisodes.has(`${season}:${e}`)}
                  downloaded={(e) => {
                    const lib = libraryEpisodes.get(`${season}:${e}`)
                    return !!lib && !!offlineItems[`${lib.hash}|${lib.fileId}`]
                  }}
                  inLibrary={(e) => libraryEpisodes.get(`${season}:${e}`)}
                  onPlay={(e, lib) => playEpisode(e, lib)}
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

function EpisodeList({
  episodes,
  onPick,
  casted,
  downloaded,
  inLibrary,
  onPlay,
}: {
  episodes: MetaVideo[]
  onPick: (ep: number) => void
  /** Episodio enviado a DMM Cast (según sus claves tt:temporada:episodio). */
  casted: (ep: number) => boolean
  /** Episodio descargado para ver sin conexión. */
  downloaded: (ep: number) => boolean
  /** Archivo del episodio en tu biblioteca, si lo tienes. */
  inLibrary: (ep: number) => LibraryEpisode | undefined
  onPlay: (ep: number, lib: LibraryEpisode) => void
}) {
  if (!episodes.length) return <EmptyState icon={<ListVideo className="size-10" />} title="Sin episodios" />
  const now = Date.now()
  return (
    <ul className="divide-y divide-white/5">
      {episodes.map((e) => {
        const future = e.released ? new Date(e.released).getTime() > now : false
        return (
          <li key={e.id} className="flex items-center">
            <button
              onClick={() => onPick(e.episode)}
              className={cn('flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left active:bg-zinc-900', future && 'opacity-50')}
            >
              <span className="w-8 shrink-0 text-center text-sm font-semibold text-zinc-500">{e.episode}</span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px]">{e.name ?? e.title ?? `Episodio ${e.episode}`}</p>
                <div className="flex items-center gap-2">
                  {e.released ? (
                    <p className="text-xs text-zinc-500">{new Date(e.released).toLocaleDateString('es')}</p>
                  ) : null}
                  {casted(e.episode) ? <CastBadge /> : null}
                  {downloaded(e.episode) ? (
                    <HardDrive className="size-3.5 text-emerald-400" aria-label="Disponible sin conexión" />
                  ) : null}
                </div>
              </div>
            </button>
            {inLibrary(e.episode) ? (
              <button
                onClick={() => onPlay(e.episode, inLibrary(e.episode)!)}
                aria-label="Reproducir"
                className="mr-4 flex size-9 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-400 active:bg-emerald-500/25"
              >
                <Play className="size-4" />
              </button>
            ) : null}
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
  const library = useLibraryHashes()
  // Ficheros seleccionados de los torrents que ya tienes (los que aún no tienes no se pueden saber)
  const libraryMatches = useMemo(
    () => (data ?? []).map((r) => library.get(r.hash.toLowerCase())).filter((t): t is RdTorrent => !!t),
    [data, library],
  )
  const libraryInfos = useQueries({
    queries: libraryMatches.map((t) => ({
      queryKey: ['library', 'torrent-info', t.id],
      queryFn: () => rd.torrentInfo(t.id),
      staleTime: 10 * 60_000,
    })),
  })
  const fileCounts = new Map<string, string>()
  const librarySizes = new Map<string, string>()
  libraryMatches.forEach((t, i) => {
    const info = libraryInfos[i]?.data
    if (!info) return
    const selected = info.files.filter((f) => f.selected)
    fileCounts.set(t.hash.toLowerCase(), `${selected.length}/${info.files.length}`)
    librarySizes.set(t.hash.toLowerCase(), formatBytes(selected.reduce((a, f) => a + f.bytes, 0)))
  })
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
  // Eliminar cancela las descargas sin conexión en curso de ese torrent (clave "hash|archivo") y borra directamente
  const offlineActive = useOfflineProgress((st) => st.active)
  const deleteNow = async (t: RdTorrent) => {
    const keys = Object.keys(offlineActive).filter(
      (k) => !offlineActive[k].error && k.toLowerCase().startsWith(`${t.hash.toLowerCase()}|`),
    )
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
      const quality = /2160|4k|uhd/i.test(text) ? '4K' : /1080/.test(text) ? '1080p' : /720/.test(text) ? '720p' : /480|576|sd\b|dvd/i.test(text) ? 'SD' : '?'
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
      const inSources = (data ?? []).filter((r) => library.get(r.hash))
      const hashes = new Set(inSources.map((r) => r.hash.toLowerCase()))
      return [...inSources, ...seriesRows.filter((r) => !hashes.has(r.hash))]
    }
    return data ?? []
  }, [data, sourceFilter, library, seriesRows])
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
          {data?.length ? 'Prueba con otro texto o con otra calidad.' : null}
        </EmptyState>
      ) : (
        <ul className="space-y-2 px-4 pb-6">
          {list.map((r) => {
            const inLib = library.get(r.hash)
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
                  {fileCounts.get(r.hash.toLowerCase()) ? (
                    <p className="mt-0.5 text-xs text-zinc-400">
                      {fileCounts.get(r.hash.toLowerCase())} ficheros seleccionados
                    </p>
                  ) : null}
                  </div>
                  {inLib || (isEpisode && r.filename) ? (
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
                <HardDrive className="size-3" /> {librarySizes.get(r.hash.toLowerCase()) ?? r.sizeLabel}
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
                      disabled={add.isPending}
                      onClick={() => add.mutate({ hash: r.hash, name })}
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
            {isEpisode && picked.filename && castEnabled ? (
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
            {isEpisode && picked.filename ? (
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
            {library.get(picked.hash) ? (
              <SheetAction
                icon={<Trash2 className="size-5" />}
                danger
                onClick={() => {
                  const t = library.get(picked.hash)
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
