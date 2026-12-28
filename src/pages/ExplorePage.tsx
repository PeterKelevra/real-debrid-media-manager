import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useNavigationType, useParams, useSearchParams } from 'react-router'
import { Compass, FilterX, Search, X } from 'lucide-react'
import {
  CATALOGS,
  GENRE_LABEL,
  catalogYears,
  genresFor,
  type CatalogId,
  type MediaType,
} from '../api/catalog'
import { useCatalogInfinite, useCatalogSearch } from '../hooks/rd'
import { useSettings } from '../store/settings'
import { PosterGrid } from '../components/Posters'
import { CenterSpinner, EmptyState, ErrorBox, MediaTypeToggle, Select, Spinner, TopBar } from '../components/ui'

const isCatalog = (c?: string): c is CatalogId => !!c && c in CATALOGS

/** Dónde estaba la lista al entrar en una ficha, para dejarla igual al volver. */
let leftAt: { url: string; y: number } | null = null

/** Explorar: /explore/:type/:catalog?genre=… — catálogo con filtros y scroll infinito. */
export default function ExplorePage() {
  const { type: rawType, catalog: rawCatalog } = useParams()
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const update = useSettings((s) => s.update)
  const type: MediaType = rawType === 'series' ? 'series' : 'movie'
  // El tipo de la URL manda aquí y se guarda en ajustes para que Biblioteca use el mismo
  useEffect(() => {
    if (useSettings.getState().mediaType !== type) update({ mediaType: type })
  }, [type, update])
  const catalog: CatalogId = isCatalog(rawCatalog) ? rawCatalog : 'top'
  const years = catalogYears()
  const genre = params.get('genre') ?? (catalog === 'year' ? years[0] : undefined)

  const q = useCatalogInfinite(type, catalog, genre)
  const items = q.data?.pages.flat() ?? []
  // Cinemeta a veces repite elementos entre páginas
  const unique = items.filter((m, i) => items.findIndex((x) => x.id === m.id) === i)

  // Búsqueda por título en todo el catálogo del tipo actual (mín. 3 caracteres)
  const text = params.get('q') ?? ''
  // Se recuerda la última vista (tipo, listado, género y búsqueda) para volver a ella
  useEffect(() => {
    const sp = new URLSearchParams()
    if (genre) sp.set('genre', genre)
    if (text) sp.set('q', text)
    const qs = sp.toString()
    update({ exploreTo: `/explore/${type}/${catalog}${qs ? `?${qs}` : ''}` })
  }, [type, catalog, genre, text, update])

  // Al volver de una ficha (botón "Volver" o atrás del navegador) se recupera la posición
  const location = useLocation()
  const navType = useNavigationType()
  const url = location.pathname + location.search
  const returning = navType === 'POP' || !!(location.state as { back?: boolean } | null)?.back
  useLayoutEffect(() => {
    if (returning && leftAt?.url === url) window.scrollTo(0, leftAt.y)
    // Solo al entrar en la pantalla
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const remember = () => {
    leftAt = { url, y: window.scrollY }
  }

  // Al cambiar tipo, listado, género o búsqueda (no al entrar), la lista vuelve arriba
  const filters = `${type}|${catalog}|${genre ?? ''}|${text}`
  const lastFilters = useRef(filters)
  useEffect(() => {
    if (lastFilters.current === filters) return
    lastFilters.current = filters
    window.scrollTo(0, 0)
  }, [filters])
  const [input, setInput] = useState(text)
  useEffect(() => setInput(text), [text])
  useEffect(() => {
    if (input === text) return
    const t = setTimeout(
      () =>
        setParams(
          (p) => {
            const n = new URLSearchParams(p)
            if (input) n.set('q', input)
            else n.delete('q')
            return n
          },
          { replace: true },
        ),
      350,
    )
    return () => clearTimeout(t)
  }, [input, text, setParams])
  const filtering = text.trim().length >= 3
  const search = useCatalogSearch(filtering ? text : '')
  const results = (search.data ?? []).filter((m) => m.type === type)

  const sentinel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = sentinel.current
    if (!el) return
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && !filtering && q.hasNextPage && !q.isFetchingNextPage) q.fetchNextPage()
      },
      { rootMargin: '600px' },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [filtering, q.hasNextPage, q.isFetchingNextPage, q.fetchNextPage])

  const go = (next: { type?: MediaType; catalog?: CatalogId; genre?: string | null }) => {
    const t = next.type ?? type
    const c = next.catalog ?? catalog
    let g = next.genre === undefined ? genre : next.genre
    if (c === 'year' && (!g || !years.includes(g))) g = years[0]
    if (c !== 'year' && g && years.includes(g)) g = null
    if (g && c !== 'year' && !genresFor(t).includes(g)) g = null
    const sp = new URLSearchParams()
    if (g) sp.set('genre', g)
    if (text) sp.set('q', text)
    const qs = sp.toString()
    navigate(`/explore/${t}/${c}${qs ? `?${qs}` : ''}`, { replace: true })
  }

  const isDefault = type === 'movie' && catalog === 'top' && !genre && !input
  const reset = () => {
    setInput('')
    navigate('/explore/movie/top', { replace: true })
  }


  return (
    <>
      <TopBar
        title="Explorar"
        right={
          <div className="mr-2">
            <MediaTypeToggle value={type} onChange={(t) => go({ type: t })} />
          </div>
        }
      >
        <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-2 px-4 pt-1 pb-3">
          <Select
            label="Listado"
            value={catalog}
            options={(Object.keys(CATALOGS) as CatalogId[]).map((c) => ({ value: c, label: CATALOGS[c].label }))}
            onChange={(c) => go({ catalog: c })}
          />
          {catalog === 'year' ? (
            <Select
              label="Año"
              value={genre ?? years[0]}
              options={years.map((y) => ({ value: y, label: y }))}
              onChange={(y) => go({ genre: y })}
            />
          ) : (
            <Select
              label="Género"
              value={genre ?? ''}
              options={[
                { value: '', label: 'Todos' },
                ...genresFor(type).map((g) => ({ value: g, label: GENRE_LABEL[g] ?? g })),
              ]}
              onChange={(g) => go({ genre: g || null })}
            />
          )}
          <button
            onClick={reset}
            disabled={isDefault}
            title="Restablecer filtros"
            aria-label="Restablecer filtros"
            className="flex size-11 items-center justify-center rounded-xl border border-white/10 bg-zinc-900 text-emerald-400 active:bg-zinc-800 disabled:text-zinc-600 disabled:opacity-60"
          >
            <FilterX className="size-4" />
          </button>
        </div>
        <div className="px-4 pb-3">
          <div className="flex h-11 items-center gap-2 rounded-xl bg-zinc-900 px-3">
            <Search className="size-4 shrink-0 text-zinc-500" />
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={type === 'movie' ? 'Buscar películas…' : 'Buscar series…'}
              className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-zinc-600"
              type="search"
              enterKeyHint="search"
              autoCorrect="off"
              autoCapitalize="off"
            />
            {input ? (
              <button onClick={() => setInput('')} aria-label="Borrar búsqueda">
                <X className="size-4 text-zinc-500" />
              </button>
            ) : null}
          </div>
        </div>
      </TopBar>

      {filtering ? (
        search.isPending ? (
          <CenterSpinner />
        ) : search.error ? (
          <ErrorBox error={search.error} onRetry={() => search.refetch()} />
        ) : results.length === 0 ? (
          <EmptyState icon={<Search className="size-12" />} title="Sin resultados">
            No hay {type === 'movie' ? 'películas' : 'series'} que coincidan con «{text}».
          </EmptyState>
        ) : (
          <div className="pt-3">
            <PosterGrid items={results} showType={false} onPick={remember} />
          </div>
        )
      ) : (
        <>
          {input.trim().length > 0 ? (
            <p className="px-4 pt-3 text-xs text-zinc-500">Escribe al menos 3 caracteres para buscar.</p>
          ) : null}
          {q.isPending ? (
            <CenterSpinner />
          ) : q.error && !unique.length ? (
            <ErrorBox error={q.error} onRetry={() => q.refetch()} />
          ) : unique.length === 0 ? (
            <EmptyState icon={<Compass className="size-12" />} title="No hay títulos en este listado" />
          ) : (
            <div className="pt-3">
              <PosterGrid items={unique} showType={false} onPick={remember} />
            </div>
          )}
          <div ref={sentinel} className="flex h-16 items-center justify-center">
            {q.isFetchingNextPage ? <Spinner /> : null}
          </div>
        </>
      )}
    </>
  )
}
