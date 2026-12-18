import { useMemo, useState } from 'react'
import { useQueries } from '@tanstack/react-query'
import { Link, useLocation } from 'react-router'
import { Cast, FileQuestion, Film, HardDrive, Library, Pencil, Search, Star, Tv, X } from 'lucide-react'
import { getMeta, type MediaType, type MetaPreview } from '../api/catalog'
import { rd, type RdTorrent } from '../api/realdebrid'
import { useCatalogSearch, useTorrentInfo, useTorrents } from '../hooks/rd'
import { useLibraryMeta } from '../hooks/libraryMeta'
import { parseEpisode } from '../hooks/seriesLibrary'
import { guessTitle } from '../components/ImdbPicker'
import { useSettings, type LibraryMetaSort } from '../store/settings'
import { fileName, isVideo } from '../lib/utils'
import { useOfflineProgress } from '../offline/store'
import ContinueWatching from '../components/ContinueWatching'
import { CenterSpinner, EmptyState, ErrorBox, MediaTypeToggle, Sheet, SortSelect, TopBar } from '../components/ui'

const SORTS: { id: LibraryMetaSort; label: string }[] = [
  { id: 'name', label: 'Nombre' },
  { id: 'year', label: 'Año' },
  { id: 'rating', label: 'Valoración' },
]

/** Un título de la biblioteca: carátula y enlace al torrent (y archivo) donde está. */
interface Entry {
  key: string
  meta: MetaPreview
  link: string
  /** Torrent (y archivo, si es una asociación por archivo) para poder editar el título. */
  torrent: RdTorrent
  fileId?: number
}

function sortEntries(list: Entry[], sort: LibraryMetaSort): Entry[] {
  const arr = [...list]
  if (sort === 'name') return arr.sort((a, b) => (a.meta.name ?? '').localeCompare(b.meta.name ?? '', 'es'))
  if (sort === 'rating')
    return arr.sort((a, b) => (parseFloat(b.meta.imdbRating ?? '') || 0) - (parseFloat(a.meta.imdbRating ?? '') || 0))
  const year = (e: Entry) => parseInt(e.meta.releaseInfo ?? '', 10) || 0
  return arr.sort((a, b) => year(b) - year(a))
}

function LibraryCard({
  entry,
  onEdit,
  casted,
  offline,
  downloading,
}: {
  entry: Entry
  onEdit: (e: Entry) => void
  casted: boolean
  offline: boolean
  /** Porcentaje de una descarga sin conexión en curso de este torrent. */
  downloading?: number
}) {
  const m = entry.meta
  const here = useLocation()
  return (
    <div>
      <div className="relative aspect-[2/3] overflow-hidden rounded-xl bg-zinc-800">
        {m.poster ? <img src={m.poster} alt="" loading="lazy" className="size-full object-cover" /> : null}
        <Link to={entry.link} state={{ from: here.pathname + here.search }} aria-label={m.name} className="absolute inset-0 active:opacity-80" />
        {casted ? (
          <span
            title="Enviado a DMM Cast"
            aria-label="Enviado a DMM Cast"
            className="pointer-events-none absolute top-1 right-1 flex size-7 items-center justify-center rounded-full bg-violet-500/80 text-white"
          >
            <Cast className="size-3.5" />
          </span>
        ) : null}
        <button
          onClick={() => onEdit(entry)}
          aria-label="Editar título"
          className="absolute bottom-1 right-1 flex size-7 items-center justify-center rounded-full bg-black/60 text-zinc-200"
        >
          <Pencil className="size-3.5" />
        </button>
      </div>
      <Link to={entry.link} state={{ from: here.pathname + here.search }} className="block">
        <p className="mt-1.5 line-clamp-2 text-[13px] leading-snug text-zinc-100">{m.name}</p>
        {/* Estado sin conexión antes del año; la valoración, a la derecha */}
        <p className="mt-0.5 flex items-center gap-1 text-[11px] text-zinc-500">
          {downloading !== undefined ? (
            <span aria-label={`Descargando ${downloading}%`} className="font-semibold tabular-nums text-emerald-400">
              {downloading}%
            </span>
          ) : offline ? (
            <span title="Disponible sin conexión" aria-label="Disponible sin conexión" className="text-emerald-400">
              <HardDrive className="size-3" />
            </span>
          ) : null}
          {m.releaseInfo}
          {m.imdbRating ? (
            <span className="ml-auto flex shrink-0 items-center gap-1">
              <Star className="size-3 fill-amber-400 text-amber-400" /> {m.imdbRating}
            </span>
          ) : null}
        </p>
      </Link>
    </div>
  )
}

/** Biblioteca con carátulas: películas y series identificadas, y los torrents sin identificar. */
export default function BibliotecaPage() {
  const { data, isPending, error, refetch } = useTorrents()
  const type = useSettings((st) => st.mediaType)
  const setType = (v: MediaType) => {
    if (v === 'movie' || v === 'series') useSettings.getState().update({ mediaType: v })
  }
  const query = useSettings((st) => st.libraryMetaQuery)
  const setQuery = (v: string) => useSettings.getState().update({ libraryMetaQuery: v })
  const words = useMemo(() => query.toLowerCase().split(/\s+/).filter(Boolean), [query])
  const sort = useSettings((st) => st.libraryMetaSort)
  const setSort = (v: LibraryMetaSort) => useSettings.getState().update({ libraryMetaSort: v })
  const libraryMap = useSettings((st) => st.libraryMap)
  const castHistory = useSettings((st) => st.castHistory)
  const castedHashes = useMemo(() => new Set(castHistory.map((c) => c.hash)), [castHistory])
  // Series con algún episodio enviado a Cast (puede venir de otro torrent)
  const castedImdbIds = useMemo(() => new Set(castHistory.map((c) => c.imdbId)), [castHistory])
  // Torrents que tienen algún archivo descargado para ver sin conexión (clave = hash|archivo)
  const offline = useSettings((st) => st.offline)
  const offlineHashes = useMemo(() => new Set(Object.keys(offline).map((k) => k.split('|')[0])), [offline])
  // Porcentaje de las descargas en curso, por torrent (hash)
  const active = useOfflineProgress((st) => st.active)
  const downloadingPct = useMemo(() => {
    const m = new Map<string, number>()
    for (const [k, d] of Object.entries(active)) {
      if (d.error || !d.size) continue
      m.set(k.split('|')[0], Math.round((d.received / d.size) * 100))
    }
    return m
  }, [active])
  const items = useLibraryMeta(data ?? [])

  // Asociaciones por archivo (hash|fileId): cada archivo de una colección es un título
  const fileKeys = Object.keys(libraryMap).filter((k) => k.includes('|'))
  const fileMetas = useQueries({
    queries: fileKeys.map((k) => {
      const mp = libraryMap[k]
      return {
        queryKey: ['catalog', 'meta', mp.type, mp.id],
        queryFn: () => getMeta(mp.type, mp.id),
        staleTime: 24 * 60 * 60_000,
        retry: false,
      }
    }),
  })
  const fileEntries: Entry[] = []
  fileKeys.forEach((k, i) => {
    const [hash] = k.split('|')
    const torrent = data?.find((t) => t.hash.toLowerCase() === hash)
    const mp = libraryMap[k]
    const m = fileMetas[i]?.data
    if (torrent && m && m.name) {
      // Una película de una colección abre su detalle (como las demás películas);
      // un episodio se reproduce directamente, con su id de IMDb para los subtítulos
      const fileId = k.split('|')[1]
      const link =
        mp.type === 'movie'
          ? `/torrent/${torrent.id}/file/${fileId}`
          : `/play/${torrent.hash.toLowerCase()}/${fileId}?imdb=${encodeURIComponent(mp.id)}`
      fileEntries.push({ key: `f:${k}`, meta: { ...m, id: mp.id, type: mp.type }, link, torrent, fileId: Number(fileId) })
    }
  })

  const titles = useMemo(() => {
    const seen = new Map<string, Entry>()
    const all: Entry[] = [
      ...items.flatMap((it) =>
        // Una serie abre su ficha con todos sus episodios (también los de un pack); una película, su torrent
        it.meta
          ? [{
              key: `h:${it.torrent.id}`,
              meta: it.meta,
              link: it.meta.type === 'series' ? `/title/series/${it.meta.id}` : `/torrent/${it.torrent.id}`,
              torrent: it.torrent,
            }]
          : [],
      ),
      ...fileEntries,
    ]
    for (const e of all) {
      if (e.meta.type !== type) continue
      if (!words.every((w) => (e.meta.name ?? '').toLowerCase().includes(w))) continue
      const id = `${e.meta.type}:${e.meta.id}`
      if (!seen.has(id)) seen.set(id, e)
    }
    return sortEntries([...seen.values()], sort)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, fileEntries.length, type, sort, words])

  const pending = items.filter((it) => it.pending).length
  const mappedFiles = (hash: string) => fileKeys.filter((k) => k.startsWith(hash + '|')).length
  // Torrents sin identificar que ya tienen archivos asociados: se comprueba si están todos
  const partial = items.filter((it) => !it.pending && !it.meta && mappedFiles(it.torrent.hash.toLowerCase()) > 0)
  const partialInfo = useQueries({
    queries: partial.map((it) => ({
      queryKey: ['library', 'torrent-info', it.torrent.id],
      queryFn: () => rd.torrentInfo(it.torrent.id),
      staleTime: 10 * 60_000,
    })),
  })
  // Si todos sus archivos de vídeo están asociados, el torrent ya no aparece en "Sin identificar"
  const fullyMapped = new Set(
    partial
      .filter((it, i) => {
        const info = partialInfo[i]?.data
        if (!info) return false
        const hash = it.torrent.hash.toLowerCase()
        const videos = info.files.filter((f) => isVideo(f.path))
        return videos.length > 0 && videos.every((v) => libraryMap[`${hash}|${v.id}`])
      })
      .map((it) => it.torrent.id),
  )
  const unidentified = items.filter(
    (it) =>
      !it.pending && !it.meta && !fullyMapped.has(it.torrent.id) && words.every((w) => it.torrent.filename.toLowerCase().includes(w)),
  )

  // Asociar título: al torrent entero o a un archivo concreto de una colección
  const [editing, setEditing] = useState<RdTorrent | null>(null)
  const [fileTarget, setFileTarget] = useState<number | null>(null)
  // «Es una serie» (solo en torrents con varios vídeos): se busca entre series y se asocia el torrent entero.
  // Sin marcar, el torrent es una colección y cada archivo se asocia a su película. null = sin tocar: se deduce.
  const [seriesFlag, setSeriesFlag] = useState<boolean | null>(null)
  const [pickQuery, setPickQuery] = useState('')
  const pick = useCatalogSearch(pickQuery)
  const info = useTorrentInfo(editing?.id ?? '')
  const videos = info.data?.files.filter((f) => isVideo(f.path)) ?? []
  const multi = videos.length > 1
  const editHash = editing?.hash.toLowerCase() ?? ''
  // De entrada se marca si ya está asociado a una serie o si sus archivos tienen pinta de capítulos
  const looksSeries = libraryMap[editHash]
    ? libraryMap[editHash].type === 'series'
    : videos.filter((f) => parseEpisode(f.path)).length >= 2
  const asSeries = multi && fileTarget == null && (seriesFlag ?? looksSeries)
  // En un torrent con varios vídeos solo se ofrecen series (torrent entero) o películas (archivo a archivo)
  const pickResults = (pick.data ?? []).filter((m) => !multi || m.type === (asSeries ? 'series' : 'movie'))

  // Clave de asociación del destino actual: torrent entero (hash) o un archivo (hash|fileId)
  const targetKey = editing
    ? fileTarget != null
      ? `${editing.hash.toLowerCase()}|${fileTarget}`
      : editing.hash.toLowerCase()
    : null
  function openEditor(t: RdTorrent, fileId?: number, initial?: string) {
    setEditing(t)
    setFileTarget(fileId ?? null)
    setSeriesFlag(null)
    setPickQuery(initial ?? guessTitle(t.filename))
  }
  function onEdit(e: Entry) {
    openEditor(e.torrent, e.fileId, e.meta.name)
  }
  function assign(m: MetaPreview) {
    if (!targetKey) return
    const st = useSettings.getState()
    st.update({
      libraryMap: { ...st.libraryMap, [targetKey]: { id: m.id, type: m.type, label: m.name } },
    })
    if (multi && fileTarget != null) {
      setFileTarget(null)
      setPickQuery('')
    } else {
      setEditing(null)
    }
  }
  function unassign() {
    if (!targetKey) return
    const st = useSettings.getState()
    const next = { ...st.libraryMap }
    delete next[targetKey]
    st.update({ libraryMap: next })
    if (multi && fileTarget != null) {
      setFileTarget(null)
      setPickQuery('')
    } else {
      setEditing(null)
    }
  }

  return (
    <>
      <TopBar
        title="Biblioteca"
        right={
          <div className="mr-2">
            <MediaTypeToggle value={type} onChange={setType} />
          </div>
        }
      />

      <div className="flex items-center gap-2 px-4 pb-3">
        <div className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-xl bg-zinc-900 px-3">
          <Search className="size-4 shrink-0 text-zinc-500" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar en la biblioteca"
            type="search"
            enterKeyHint="search"
            autoCorrect="off"
            autoCapitalize="off"
            className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-zinc-600"
          />
          {query ? (
            <button onClick={() => setQuery('')} aria-label="Borrar búsqueda">
              <X className="size-4 text-zinc-500" />
            </button>
          ) : null}
        </div>
        <SortSelect value={sort} options={SORTS} onChange={setSort} className="h-11 rounded-xl px-3 text-sm" />
      </div>

      {isPending ? (
        <CenterSpinner />
      ) : error ? (
        <ErrorBox error={error} onRetry={() => refetch()} />
      ) : (
        <>
          {/* Lo que está a medias del tipo elegido; al buscar se oculta */}
          {query ? null : <ContinueWatching items={items} type={type} />}
          {pending > 0 ? <p className="px-4 pb-2 text-xs text-zinc-500">Identificando {pending}…</p> : null}
          {titles.length === 0 && pending === 0 ? (
            <EmptyState icon={<Library className="size-12" />} title={type === 'movie' ? 'Sin películas' : 'Sin series'}>
              Los torrents identificados aparecen aquí con su carátula.
            </EmptyState>
          ) : (
            <ul className="grid grid-cols-3 gap-x-3 gap-y-4 px-4 pb-6 sm:grid-cols-4 md:grid-cols-5">
              {titles.map((e) => (
                <li key={e.key}>
                  <LibraryCard
                    entry={e}
                    onEdit={onEdit}
                    casted={castedHashes.has(e.torrent.hash.toLowerCase()) || (e.meta.type === 'series' && castedImdbIds.has(e.meta.id))}
                    offline={offlineHashes.has(e.torrent.hash.toLowerCase())}
                    downloading={downloadingPct.get(e.torrent.hash.toLowerCase())}
                  />
                </li>
              ))}
            </ul>
          )}

          {unidentified.length > 0 ? (
            <section className="pt-2">
              <h3 className="flex items-center gap-2 px-4 pb-2 text-sm font-medium text-zinc-400">
                <FileQuestion className="size-4" /> Sin identificar ({unidentified.length})
              </h3>
              <ul className="divide-y divide-white/5">
                {unidentified.map((it) => (
                  <li key={it.torrent.id}>
                    <button
                      onClick={() => openEditor(it.torrent)}
                      className="block w-full px-4 py-3 text-left active:bg-zinc-900"
                    >
                      <p className="line-clamp-2 text-sm break-words text-zinc-200">{it.torrent.filename}</p>
                      <p className="mt-0.5 text-xs text-zinc-500">
                        {mappedFiles(it.torrent.hash.toLowerCase())
                          ? `${mappedFiles(it.torrent.hash.toLowerCase())} archivos asociados · pulsa para seguir`
                          : 'Pulsa para asociar un título'}
                      </p>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}

      <Sheet open={!!editing} onClose={() => setEditing(null)} title="Asociar título">
        <p className="mb-2 break-words text-xs text-zinc-500">{editing?.filename}</p>
        {editing && multi && fileTarget == null ? (
          <label className="mb-2 flex items-center gap-3 rounded-xl bg-white/5 px-3 py-2.5">
            <input
              type="checkbox"
              checked={asSeries}
              onChange={(e) => {
                setSeriesFlag(e.target.checked)
                setPickQuery(guessTitle(editing.filename))
              }}
              className="size-5 accent-emerald-500"
            />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">Es una serie</span>
              <span className="text-xs text-zinc-500">
                {asSeries
                  ? 'Se asocia el torrent entero; los capítulos se reconocen por el nombre de cada archivo'
                  : 'Colección: cada archivo se asocia a su película'}
              </span>
            </span>
          </label>
        ) : null}
        {editing && multi && fileTarget == null && !asSeries ? (
          <ul className="divide-y divide-white/5">
            {videos.map((f) => {
              const label = libraryMap[`${editing.hash.toLowerCase()}|${f.id}`]?.label
              return (
                <li key={f.id}>
                  <button
                    onClick={() => {
                      setFileTarget(f.id)
                      setPickQuery(guessTitle(fileName(f.path)))
                    }}
                    className="block w-full py-2.5 text-left active:bg-zinc-800"
                  >
                    <span className="block break-words text-sm">{fileName(f.path)}</span>
                    <span className="text-xs text-zinc-500">{label ? `→ ${label}` : 'Sin asociar'}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        ) : (
          <>
            {multi && fileTarget != null ? (
              <button onClick={() => setFileTarget(null)} className="mb-2 text-sm text-emerald-400">
                ← Archivos del torrent
              </button>
            ) : null}
            {targetKey && libraryMap[targetKey] ? (
              <button onClick={unassign} className="mb-2 ml-3 text-sm text-red-400">
                Quitar asociación
              </button>
            ) : null}
            <input
              value={pickQuery}
              onChange={(e) => setPickQuery(e.target.value)}
              placeholder={!multi ? 'Título de la película o serie' : asSeries ? 'Título de la serie' : 'Título de la película'}
              autoCorrect="off"
              autoCapitalize="off"
              className="h-11 w-full rounded-xl border border-white/10 bg-zinc-950 px-3 outline-none focus:border-emerald-500/60"
            />
            <ul className="mt-3 max-h-[70vh] divide-y divide-white/5 overflow-y-auto">
              {pickResults.map((m) => (
                <li key={`${m.type}-${m.id}`}>
                  <button onClick={() => assign(m)} className="flex w-full items-center gap-3 py-2.5 text-left active:bg-zinc-800">
                    {m.poster ? (
                      <img src={m.poster} alt="" loading="lazy" className="aspect-[2/3] w-9 shrink-0 rounded-md object-cover" />
                    ) : (
                      <span className="flex aspect-[2/3] w-9 shrink-0 items-center justify-center rounded-md bg-zinc-800 text-zinc-600">
                        {m.type === 'movie' ? <Film className="size-4" /> : <Tv className="size-4" />}
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm">{m.name}</span>
                      <span className="text-xs text-zinc-500">
                        {m.type === 'movie' ? 'Película' : 'Serie'}
                        {m.releaseInfo ? ` · ${m.releaseInfo}` : ''}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {pickQuery.trim().length >= 2 && pick.isSuccess && pickResults.length === 0 ? (
              <p className="mt-3 text-sm text-zinc-500">Sin resultados.</p>
            ) : null}
          </>
        )}
      </Sheet>
    </>
  )
}
