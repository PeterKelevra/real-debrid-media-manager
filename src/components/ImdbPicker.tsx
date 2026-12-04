import { useEffect, useState } from 'react'
import { Search, Star } from 'lucide-react'
import { useCatalogSearch } from '../hooks/rd'
import { Sheet, Spinner } from './ui'

/** Limpia un nombre de torrent para usarlo como búsqueda ("The.Bear.S03.1080p…" → "The Bear"). */
export function guessTitle(name: string) {
  const clean = name.replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[._]+/g, ' ')
  const cut = clean.split(/\b(?:19|20)\d{2}\b|\bS\d{1,2}(?:E\d+)?\b|\b\d{3,4}p\b|\bseason\b|\btemporada\b|[[(]/i)[0]
  return cut.trim() || clean.trim()
}

/** Hoja para elegir a qué película/serie (IMDb) corresponde un torrent. */
export function ImdbPicker({
  open,
  initialQuery,
  onClose,
  onPick,
  loading,
}: {
  open: boolean
  initialQuery: string
  onClose: () => void
  onPick: (imdbId: string, name: string) => void
  loading?: boolean
}) {
  const [q, setQ] = useState(initialQuery)
  useEffect(() => {
    if (open) setQ(initialQuery)
  }, [open, initialQuery])

  const direct = q.trim().match(/^(tt\d{5,})$/i)?.[1]
  const search = useCatalogSearch(open && !direct ? q : '')

  return (
    <Sheet open={open} onClose={onClose} title="¿Qué título es?">
      <p className="mb-3 text-sm text-zinc-400">
        DMM no reconoce este torrent. Elige la película o serie para que aparezca en su ficha de Stremio.
      </p>
      <div className="flex h-11 items-center gap-2 rounded-xl bg-zinc-950 px-3">
        <Search className="size-4 shrink-0 text-zinc-500" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Título o IMDb id (tt…)"
          className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-zinc-600"
          autoCorrect="off"
        />
        {loading || search.isFetching ? <Spinner className="size-4" /> : null}
      </div>
      <ul className="mt-2 pb-2">
        {direct ? (
          <li>
            <button
              disabled={loading}
              onClick={() => onPick(direct, direct)}
              className="w-full rounded-xl px-2 py-3 text-left active:bg-zinc-800"
            >
              Usar <span className="font-mono">{direct}</span>
            </button>
          </li>
        ) : (
          search.data?.slice(0, 12).map((m) => (
            <li key={`${m.type}-${m.id}`}>
              <button
                disabled={loading}
                onClick={() => onPick(m.id, m.name)}
                className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left active:bg-zinc-800 disabled:opacity-50"
              >
                <div className="h-15 w-10 shrink-0 overflow-hidden rounded-md bg-zinc-800">
                  {m.poster ? <img src={m.poster} alt="" loading="lazy" className="size-full object-cover" /> : null}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate">{m.name}</p>
                  <p className="flex items-center gap-1 text-xs text-zinc-500">
                    {m.type === 'movie' ? 'Película' : 'Serie'} · {m.releaseInfo}
                    {m.imdbRating ? (
                      <>
                        {' '}
                        · <Star className="size-3 fill-amber-400 text-amber-400" /> {m.imdbRating}
                      </>
                    ) : null}
                  </p>
                </div>
              </button>
            </li>
          ))
        )}
      </ul>
    </Sheet>
  )
}
