import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import { ChevronDown, Compass, Film, RotateCcw, Search, Tv, X } from 'lucide-react'
import {
  CATALOGS,
  GENRE_LABEL,
  catalogYears,
  genresFor,
  type CatalogId,
  type MediaType,
  type MetaPreview,
} from '../api/catalog'
import { useCatalogInfinite, useCatalogSearch } from '../hooks/rd'
import { useSettings, type ExploreSort } from '../store/settings'
import { PosterGrid } from '../components/Posters'
import { CenterSpinner, EmptyState, ErrorBox, Select, SortSelect, Spinner, TopBar } from '../components/ui'

const TYPES: { id: MediaType; label: string }[] = [
  { id: 'movie', label: 'Películas' },
  { id: 'series', label: 'Series' },
]

const isCatalog = (c?: string): c is CatalogId => !!c && c in CATALOGS

const SORTS: { id: ExploreSort; label: string }[] = [
  { id: 'default', label: 'Relevancia' },
  { id: 'name', label: 'Nombre A-Z' },
  { id: 'rating', label: 'Valoración' },
  { id: 'year', label: 'Año (nuevos)' },
]

/** Ordena títulos ya cargados. 'default' mantiene el orden del listado. */
function sortItems(items: MetaPreview[], sort: ExploreSort): MetaPreview[] {
  if (sort === 'default') return items
  const arr = [...items]
  if (sort === 'name') return arr.sort((a, b) => a.name.localeCompare(b.name, 'es'))
  if (sort === 'rating') return arr.sort((a, b) => (parseFloat(b.imdbRating ?? '') || 0) - (parseFloat(a.imdbRating ?? '') || 0))
  const year = (m: MetaPreview) => parseInt(m.releaseInfo ?? '', 10) || 0
  return arr.sort((a, b) => year(b) - year(a))
}

/** Selector Películas / Series compacto, con icono, para la cabecera. */
function TypeSelect({ value, onChange }: { value: MediaType; onChange: (t: MediaType) => void }) {
  const Icon = value === 'movie' ? Film : Tv
  return (
    <label className="relative inline-flex h-9 items-center gap-1.5 rounded-xl bg-emerald-500/15 pr-2 pl-2.5 text-sm font-medium text-emerald-300 active:bg-emerald-500/25">
      <Icon className="size-4" />
      {TYPES.find((t) => t.id === value)?.label}
      <ChevronDown className="size-4 opacity-70" />
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as MediaType)}
        aria-label="Tipo"
        className="absolute inset-0 cursor-pointer opacity-0"
      >
        {TYPES.map((t) => (
          <option key={t.id} value={t.id}>
            {t.label}
          </option>
        ))}
      </select>
    </label>
  )
}

/** Explorar: /explore/:type/:catalog?genre=… — catálogo con filtros y scroll infinito. */
export default function ExplorePage() {
  const { type: rawType, catalog: rawCatalog } = useParams()
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const update = useSettings((s) => s.update)
  const sort = useSettings((s) => s.exploreSort)
  const type: MediaType = rawType === 'series' ? 'series' : 'movie'
  const catalog: CatalogId = isCatalog(rawCatalog) ? rawCatalog : 'top'
  const years = catalogYears()
  const genre = params.get('genre') ?? (catalog === 'year' ? years[0] : undefined)

  const q = useCatalogInfinite(type, catalog, genre)
  const items = q.data?.pages.flat() ?? []
  // Cinemeta a veces repite elementos entre páginas
  const unique = items.filter((m, i) => items.findIndex((x) => x.id === m.id) === i)

  // Búsqueda por título en todo el catálogo del tipo actual (mín. 3 caracteres)
  const text = params.get('q') ?? ''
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
    // Se recuerda tipo, listado y género (no el texto buscado)
    const saved = new URLSearchParams()
    if (g) saved.set('genre', g)
    const savedQs = saved.toString()
    update({ exploreTo: `/explore/${t}/${c}${savedQs ? `?${savedQs}` : ''}` })
    navigate(`/explore/${t}/${c}${qs ? `?${qs}` : ''}`, { replace: true })
  }

  const isDefault = type === 'movie' && catalog === 'top' && !genre && !input
  const reset = () => {
    setInput('')
    update({ exploreTo: '/explore/movie/top' })
    navigate('/explore/movie/top', { replace: true })
  }


  return (
    <>
      <TopBar
        title="Explorar"
        right={
          <div className="mr-2">
            <TypeSelect value={type} onChange={(t) => go({ type: t })} />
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
            <RotateCcw className="size-4" />
          </button>
        </div>
        <div className="flex items-center gap-2 px-4 pb-3">
          <div className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-xl bg-zinc-900 px-3">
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
          <SortSelect
            value={sort}
            options={SORTS}
            onChange={(v) => update({ exploreSort: v })}
            className="h-11 rounded-xl px-3 text-sm"
          />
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
            <PosterGrid items={sortItems(results, sort)} showType={false} />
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
              <PosterGrid items={sortItems(unique, sort)} showType={false} />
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
