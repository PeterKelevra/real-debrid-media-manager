import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Cast } from 'lucide-react'
import { getMeta } from '../api/catalog'
import { type CastRecord } from '../store/settings'
import { useSettings } from '../store/settings'
import { useUncast } from '../hooks/cast'
import { castOpenUrl, formatBytes, timeAgo } from '../lib/utils'
import { EmptyState, TopBar } from '../components/ui'
import { SwipeRow } from '../components/SwipeRow'

/** Carátula y nombre del título desde Cinemeta (el título guardado es solo el respaldo). */
function CastBody({ c }: { c: CastRecord }) {
  const type = c.keys.some((k) => k.includes(':')) ? 'series' : 'movie'
  const meta = useQuery({
    queryKey: ['castMeta', type, c.imdbId],
    queryFn: () => getMeta(type, c.imdbId),
    staleTime: 24 * 60 * 60_000,
    retry: false,
  })
  const poster = meta.data?.poster
  const name = meta.data?.name ?? c.title
  return (
    <>
      <div className="flex aspect-[2/3] w-11 shrink-0 items-center justify-center overflow-hidden rounded-md bg-zinc-800">
        {poster ? (
          <img src={poster} alt="" loading="lazy" className="size-full object-cover" />
        ) : (
          <Cast className="size-4 text-zinc-600" />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm">{name}</p>
        <p className="text-xs text-zinc-500">
          {c.size ? `${formatBytes(c.size)} · ` : ''}
          {c.keys.length > 1 ? `${c.keys.length} episodios · ` : ''}
          {timeAgo(c.at)}
        </p>
        {c.file ? <p className="truncate text-[11px] text-zinc-600">{c.file}</p> : null}
      </div>
    </>
  )
}

/** Enviados a DMM Cast (historial sincronizado con DMM). Deslizar una fila la quita. */
export default function CastPage() {
  const castHistory = useSettings((s) => s.castHistory)
  const [showAll, setShowAll] = useState(false)
  const uncast = useUncast()
  const list = showAll ? castHistory : castHistory.slice(0, 20)

  return (
    <>
      <TopBar back title={`Enviados a DMM Cast (${castHistory.length})`} />

      {castHistory.length === 0 ? (
        <EmptyState icon={<Cast className="size-12" />} title="Nada enviado todavía">
          Sincroniza con DMM desde Cuenta o envía torrents desde su ficha.
        </EmptyState>
      ) : (
        <ul className="divide-y divide-white/5">
          {list.map((c) => (
            <SwipeRow
              key={`${c.hash}-${c.imdbId}`}
              onOpen={() => (window.location.href = castOpenUrl(c))}
              onDelete={(onError) => uncast.mutate(c, { onError })}
            >
              <CastBody c={c} />
            </SwipeRow>
          ))}
        </ul>
      )}
      {castHistory.length > 20 ? (
        <div className="px-4 py-3">
          <button onClick={() => setShowAll(!showAll)} className="text-sm text-zinc-400">
            {showAll ? 'Ver menos' : `Ver todos (${castHistory.length})`}
          </button>
        </div>
      ) : null}
    </>
  )
}
