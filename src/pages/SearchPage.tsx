import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Search, X, Clock, Film, Star } from 'lucide-react'
import type { MediaType, MetaPreview } from '../api/catalog'
import { useCatalogSearch, useTopCatalog } from '../hooks/rd'
import { useSettings } from '../store/settings'
import { CenterSpinner, Chip, EmptyState, ErrorBox, TopBar } from '../components/ui'

function useDebounced<T>(value: T, ms = 350) {
  const [v, setV] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return v
}

export default function SearchPage() {
  const [params, setParams] = useSearchParams()
  const [input, setInput] = useState(params.get('q') ?? '')
  const q = useDebounced(input)
  const { recentSearches, pushSearch, update } = useSettings()
  const [browse, setBrowse] = useState<MediaType>('movie')

  useEffect(() => {
    setParams(q ? { q } : {}, { replace: true })
  }, [q, setParams])

  // IMDb id directo (tt1234567)
  const imdb = input.trim().match(/^(tt\d{5,})$/i)?.[1]
  const search = useCatalogSearch(imdb ? '' : q)
  const showResults = q.trim().length >= 2

  return (
    <>
      <TopBar title="Buscar">
        <form
          className="px-4 pb-3"
          onSubmit={(e) => {
            e.preventDefault()
            pushSearch(input)
            ;(document.activeElement as HTMLElement | null)?.blur()
          }}
        >
          <div className="flex h-11 items-center gap-2 rounded-xl bg-zinc-900 px-3">
            <Search className="size-4 shrink-0 text-zinc-500" />
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Película, serie o IMDb id (tt…)"
              className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-zinc-600"
              enterKeyHint="search"
              type="search"
              autoCorrect="off"
            />
            {input ? (
              <button type="button" onClick={() => setInput('')} aria-label="Borrar">
                <X className="size-4 text-zinc-500" />
              </button>
            ) : null}
          </div>
        </form>
      </TopBar>

      {imdb ? (
        <div className="flex gap-2 p-4">
          <Link to={`/title/movie/${imdb}`} className="flex-1 rounded-xl bg-zinc-900 p-4 text-center active:bg-zinc-800">
            Abrir {imdb} como película
          </Link>
          <Link to={`/title/series/${imdb}`} className="flex-1 rounded-xl bg-zinc-900 p-4 text-center active:bg-zinc-800">
            Abrir {imdb} como serie
          </Link>
        </div>
      ) : showResults ? (
        search.isPending ? (
          <CenterSpinner />
        ) : search.error ? (
          <ErrorBox error={search.error} onRetry={() => search.refetch()} />
        ) : search.data?.length ? (
          <PosterGrid items={search.data} onPick={() => pushSearch(q)} />
        ) : (
          <EmptyState icon={<Film className="size-12" />} title="Sin resultados">
            Prueba con otro título o con el id de IMDb.
          </EmptyState>
        )
      ) : (
        <>
          {recentSearches.length ? (
            <section className="px-4 pt-4">
              <div className="mb-2 flex items-center justify-between">
                <h2 className="text-sm font-medium text-zinc-400">Recientes</h2>
                <button onClick={() => update({ recentSearches: [] })} className="text-xs text-zinc-500">
                  Borrar
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {recentSearches.map((s) => (
                  <button
                    key={s}
                    onClick={() => setInput(s)}
                    className="flex items-center gap-1.5 rounded-full bg-zinc-900 px-3 py-1.5 text-sm text-zinc-300 active:bg-zinc-800"
                  >
                    <Clock className="size-3.5 text-zinc-500" /> {s}
                  </button>
                ))}
              </div>
            </section>
          ) : null}
          <section className="pt-5">
            <div className="flex gap-2 px-4 pb-3">
              <Chip active={browse === 'movie'} onClick={() => setBrowse('movie')}>
                Películas populares
              </Chip>
              <Chip active={browse === 'series'} onClick={() => setBrowse('series')}>
                Series populares
              </Chip>
            </div>
            <TopList type={browse} />
          </section>
        </>
      )}
    </>
  )
}

function TopList({ type }: { type: MediaType }) {
  const { data, isPending, error, refetch } = useTopCatalog(type)
  if (isPending) return <CenterSpinner />
  if (error) return <ErrorBox error={error} onRetry={() => refetch()} />
  return <PosterGrid items={data.slice(0, 30)} />
}

function PosterGrid({ items, onPick }: { items: MetaPreview[]; onPick?: () => void }) {
  return (
    <ul className="grid grid-cols-3 gap-x-3 gap-y-4 px-4 pb-6 sm:grid-cols-4 md:grid-cols-5">
      {items.map((m) => (
        <li key={`${m.type}-${m.id}`}>
          <Link to={`/title/${m.type}/${m.id}`} onClick={onPick} className="block active:opacity-70">
            <div className="relative aspect-[2/3] overflow-hidden rounded-xl bg-zinc-900">
              {m.poster ? (
                <img src={m.poster} alt="" loading="lazy" className="size-full object-cover" />
              ) : (
                <div className="flex size-full items-center justify-center p-2 text-center text-xs text-zinc-500">
                  {m.name}
                </div>
              )}
              <span className="absolute top-1.5 left-1.5 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-medium text-zinc-200 backdrop-blur">
                {m.type === 'movie' ? 'Película' : 'Serie'}
              </span>
            </div>
            <p className="mt-1.5 line-clamp-2 text-[13px] leading-tight text-zinc-200">{m.name}</p>
            <p className="mt-0.5 flex items-center gap-1 text-[11px] text-zinc-500">
              {m.releaseInfo}
              {m.imdbRating ? (
                <>
                  <Star className="size-3 fill-amber-400 text-amber-400" /> {m.imdbRating}
                </>
              ) : null}
            </p>
          </Link>
        </li>
      ))}
    </ul>
  )
}
