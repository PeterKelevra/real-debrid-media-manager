import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Search, X, Clock, Film, Compass } from 'lucide-react'
import { useCatalogSearch } from '../hooks/rd'
import { PosterGrid } from '../components/Posters'
import { useSettings } from '../store/settings'
import { CenterSpinner, EmptyState, ErrorBox, TopBar } from '../components/ui'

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
          <Link
            to="/explore"
            className="mx-4 mt-5 flex items-center gap-3 rounded-2xl bg-zinc-900 p-4 active:bg-zinc-800"
          >
            <Compass className="size-6 text-emerald-400" />
            <span className="flex-1">
              <span className="block text-sm font-medium">¿No sabes qué ver?</span>
              <span className="block text-xs text-zinc-500">Populares, novedades y géneros en Explorar</span>
            </span>
          </Link>
        </>
      )}
    </>
  )
}
