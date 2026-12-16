import { useMemo } from 'react'
import { useQueries } from '@tanstack/react-query'
import { Link, useLocation } from 'react-router'
import { Play, X } from 'lucide-react'
import { getMeta, type MediaType } from '../api/catalog'
import type { LibraryItem } from '../hooks/libraryMeta'
import { parseEpisode } from '../hooks/seriesLibrary'
import { useSettings, type WatchItem } from '../store/settings'

/** Tiempo que queda: "quedan 23 min" o "quedan 1 h 05 min". */
function remaining(w: WatchItem): string {
  const min = Math.max(1, Math.round((w.total - w.ms) / 60_000))
  if (!w.total) return ''
  return min < 60 ? `quedan ${min} min` : `quedan ${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`
}

/**
 * "Seguir viendo": lo que se dejó a medias, lo más reciente primero. Un toque abre el reproductor
 * en el mismo archivo, que continúa donde se quedó. Solo se muestra lo que sigue en Real-Debrid
 * o está descargado en el dispositivo, y del tipo elegido en la Biblioteca (películas o series).
 */
export default function ContinueWatching({ items, type }: { items: LibraryItem[]; type: MediaType }) {
  const watching = useSettings((st) => st.watching)
  const libraryMap = useSettings((st) => st.libraryMap)
  const offline = useSettings((st) => st.offline)
  const here = useLocation()

  const list = useMemo(() => {
    const seen = new Set<string>()
    return Object.entries(watching)
      .sort((a, b) => b[1].at - a[1].at)
      .flatMap(([key, w]) => {
        // La copia local y la remota de un archivo pueden tener claves distintas: se muestra la más reciente
        const fileKey = `${w.hash}|${w.fileId ?? w.name}`
        if (seen.has(fileKey)) return []
        const item = items.find((it) => it.torrent.hash.toLowerCase() === w.hash)
        const local = w.fileId != null ? offline[`${w.hash}|${w.fileId}`] : undefined
        if (!item && !local) return []
        // Título: el id con el que se abrió, la asociación del archivo o la identificación del torrent
        const mapped = w.fileId != null ? libraryMap[`${w.hash}|${w.fileId}`] : undefined
        const ref: { id: string; type: MediaType } | undefined = w.imdb
          ? { id: w.imdb.split(':')[0], type: w.imdb.includes(':') ? 'series' : 'movie' }
          : mapped
            ? { id: mapped.id, type: mapped.type }
            : item?.meta
              ? { id: item.meta.id, type: item.meta.type }
              : undefined
        // Sin título identificado, el tipo sale del nombre del archivo (con episodio = serie)
        if ((ref?.type ?? (parseEpisode(w.name) ? 'series' : 'movie')) !== type) return []
        seen.add(fileKey)
        return [{ key, w, ref, known: item?.meta?.id === ref?.id ? item?.meta : undefined, local }]
      })
  }, [watching, items, offline, libraryMap, type])

  const metas = useQueries({
    queries: list.map(({ ref }) => ({
      queryKey: ['catalog', 'meta', ref?.type ?? '', ref?.id ?? ''],
      queryFn: () => getMeta(ref!.type, ref!.id),
      enabled: !!ref,
      staleTime: 24 * 60 * 60_000,
      retry: false,
    })),
  })

  function forget(key: string) {
    const st = useSettings.getState()
    const nextWatching = { ...st.watching }
    const nextProgress = { ...st.playProgress }
    delete nextWatching[key]
    delete nextProgress[key]
    st.update({ watching: nextWatching, playProgress: nextProgress })
  }

  if (list.length === 0) return null
  return (
    <section className="pb-4">
      <h3 className="px-4 pb-2 text-sm font-medium text-zinc-400">Seguir viendo</h3>
      <ul className="flex gap-3 overflow-x-auto px-4 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {list.map(({ key, w, ref, known, local }, i) => {
          const m = metas[i]?.data
          const name = m?.name ?? known?.name ?? local?.title ?? w.name
          const poster =
            m?.poster ?? known?.poster ?? local?.poster ?? (ref ? `https://images.metahub.space/poster/small/${ref.id}/img` : undefined)
          // Episodio: el del id con el que se abrió o, si no, el del nombre del archivo
          const p = w.imdb?.split(':') ?? []
          const ep =
            p.length >= 3
              ? { season: Number(p[p.length - 2]), episode: Number(p[p.length - 1]) }
              : ref?.type === 'series'
                ? parseEpisode(w.name)
                : null
          const detail = [ep ? `T${ep.season} · E${ep.episode}` : '', remaining(w)].filter(Boolean).join(' · ')
          const pct = w.total ? Math.min(100, (w.ms / w.total) * 100) : 0
          return (
            <li key={key} className="w-28 shrink-0">
              <div className="relative aspect-[2/3] overflow-hidden rounded-xl bg-zinc-800">
                {poster ? <img src={poster} alt="" loading="lazy" className="size-full object-cover" /> : null}
                <Link
                  to={w.to}
                  state={{ from: here.pathname + here.search }}
                  aria-label={`Seguir viendo ${name}${detail ? `, ${detail}` : ''}`}
                  className="absolute inset-0 flex items-center justify-center bg-black/25 active:bg-black/40"
                >
                  <span className="flex size-10 items-center justify-center rounded-full bg-black/60 text-white">
                    <Play className="size-5 translate-x-0.5 fill-current" />
                  </span>
                </Link>
                <button
                  onClick={() => forget(key)}
                  aria-label={`Quitar ${name} de Seguir viendo`}
                  className="absolute top-1 right-1 flex size-7 items-center justify-center rounded-full bg-black/60 text-zinc-200"
                >
                  <X className="size-3.5" />
                </button>
                {/* Barra con lo que ya se ha visto */}
                <div
                  role="progressbar"
                  aria-label="Visto"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(pct)}
                  className="pointer-events-none absolute inset-x-2 bottom-2 h-1.5 overflow-hidden rounded-full bg-black/70 ring-1 ring-white/20"
                >
                  <div className="h-full rounded-full bg-emerald-500" style={{ width: `${pct}%` }} />
                </div>
              </div>
              <Link to={w.to} state={{ from: here.pathname + here.search }} className="block">
                <p className="mt-1.5 line-clamp-2 text-[13px] leading-snug break-words text-zinc-100">{name}</p>
                {detail ? <p className="mt-0.5 text-[11px] text-zinc-500">{detail}</p> : null}
              </Link>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
