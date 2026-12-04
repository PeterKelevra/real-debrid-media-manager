import { useDeferredValue, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import {
  Plus,
  Search,
  X,
  RefreshCw,
  CheckSquare,
  Square,
  Trash2,
  Library as LibraryIcon,
  FileUp,
  Magnet,
} from 'lucide-react'
import type { RdTorrent } from '../api/realdebrid'
import { useAddMagnet, useDeleteTorrents, useTorrents } from '../hooks/rd'
import { useSettings, type LibraryFilter, type LibrarySort } from '../store/settings'
import { rdDate, formatBytes, formatSpeed, isActiveStatus, statusTone, timeAgo, cn } from '../lib/utils'
import {
  Button,
  CastBadge,
  CenterSpinner,
  Chip,
  EmptyState,
  ErrorBox,
  ProgressBar,
  Sheet,
  SortSelect,
  StatusBadge,
  TopBar,
} from '../components/ui'

const FILTERS: { id: LibraryFilter; label: string }[] = [
  { id: 'all', label: 'Todos' },
  { id: 'downloaded', label: 'Listos' },
  { id: 'active', label: 'En curso' },
  { id: 'error', label: 'Con error' },
]

const SORTS: { id: LibrarySort; label: string }[] = [
  { id: 'added', label: 'Recientes' },
  { id: 'name', label: 'Nombre' },
  { id: 'size', label: 'Tamaño' },
]

const PAGE = 80

function matchesFilter(t: RdTorrent, f: LibraryFilter) {
  if (f === 'all') return true
  const tone = statusTone(t.status)
  if (f === 'downloaded') return tone === 'ok'
  if (f === 'active') return tone === 'active' || tone === 'warn'
  return tone === 'error'
}

export default function LibraryPage() {
  const { data, isPending, error, refetch, isFetching } = useTorrents()
  const { libraryFilter, librarySort, update } = useSettings()
  const [query, setQuery] = useState('')
  const deferredQuery = useDeferredValue(query)
  const [limit, setLimit] = useState(PAGE)
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  const del = useDeleteTorrents()
  const castHistory = useSettings((s) => s.castHistory)
  const castedHashes = useMemo(() => new Set(castHistory.map((c) => c.hash)), [castHistory])

  const counts = useMemo(() => {
    const c: Record<LibraryFilter, number> = { all: 0, downloaded: 0, active: 0, error: 0 }
    for (const t of data ?? []) for (const f of FILTERS) if (matchesFilter(t, f.id)) c[f.id]++
    return c
  }, [data])

  const list = useMemo(() => {
    const words = deferredQuery.toLowerCase().split(/\s+/).filter(Boolean)
    const out = (data ?? []).filter(
      (t) =>
        matchesFilter(t, libraryFilter) &&
        words.every((w) => t.filename.toLowerCase().includes(w) || t.hash.startsWith(w)),
    )
    out.sort((a, b) =>
      librarySort === 'name'
        ? a.filename.localeCompare(b.filename)
        : librarySort === 'size'
          ? b.bytes - a.bytes
          : b.added.localeCompare(a.added),
    )
    return out
  }, [data, deferredQuery, libraryFilter, librarySort])

  const totalSize = useMemo(() => list.reduce((s, t) => s + t.bytes, 0), [list])

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function exitSelect() {
    setSelecting(false)
    setSelected(new Set())
  }

  return (
    <>
      <TopBar
        title={selecting ? `${selected.size} seleccionados` : 'Biblioteca'}
        right={
          selecting ? (
            <Button variant="ghost" onClick={exitSelect}>
              Cancelar
            </Button>
          ) : (
            <>
              <button
                onClick={() => refetch()}
                className="flex size-11 items-center justify-center rounded-full active:bg-zinc-800"
                aria-label="Actualizar"
              >
                <RefreshCw className={cn('size-5', isFetching && 'animate-spin')} />
              </button>
              <button
                onClick={() => setSelecting(true)}
                className="flex size-11 items-center justify-center rounded-full active:bg-zinc-800"
                aria-label="Seleccionar"
              >
                <CheckSquare className="size-5" />
              </button>
            </>
          )
        }
      >
        <div className="px-4 pb-2">
          <div className="flex h-11 items-center gap-2 rounded-xl bg-zinc-900 px-3">
            <Search className="size-4 shrink-0 text-zinc-500" />
            <input
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setLimit(PAGE)
              }}
              placeholder="Filtrar por nombre o hash"
              className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-zinc-600"
              enterKeyHint="search"
            />
            {query ? (
              <button onClick={() => setQuery('')} aria-label="Borrar">
                <X className="size-4 text-zinc-500" />
              </button>
            ) : null}
          </div>
        </div>
        <div className="no-scrollbar flex gap-2 overflow-x-auto px-4 pb-3">
          {FILTERS.map((f) => (
            <Chip key={f.id} active={libraryFilter === f.id} onClick={() => update({ libraryFilter: f.id })}>
              {f.label} <span className="opacity-60">{counts[f.id]}</span>
            </Chip>
          ))}
        </div>
      </TopBar>

      {isPending ? (
        <CenterSpinner />
      ) : error && !data ? (
        <ErrorBox error={error} onRetry={() => refetch()} />
      ) : (
        <>
          <div className="flex items-center justify-between px-4 py-2 text-xs text-zinc-500">
            <span>
              {list.length} torrents · {formatBytes(totalSize)}
            </span>
            <SortSelect value={librarySort} options={SORTS} onChange={(v) => update({ librarySort: v })} />
          </div>

          {list.length === 0 ? (
            <EmptyState icon={<LibraryIcon className="size-12" />} title="No hay torrents">
              {data?.length ? 'Prueba con otro filtro.' : 'Busca algo o añade un magnet con el botón +.'}
            </EmptyState>
          ) : (
            <ul className="divide-y divide-white/5">
              {list.slice(0, limit).map((t) => (
                <TorrentRow
                  key={t.id}
                  t={t}
                  selecting={selecting}
                  checked={selected.has(t.id)}
                  casted={castedHashes.has(t.hash.toLowerCase())}
                  onToggle={() => toggle(t.id)}
                />
              ))}
            </ul>
          )}

          {list.length > limit ? (
            <div className="p-4">
              <Button className="w-full" onClick={() => setLimit((l) => l + PAGE)}>
                Mostrar más ({list.length - limit})
              </Button>
            </div>
          ) : null}
        </>
      )}

      {selecting ? (
        <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-30 mx-auto flex max-w-3xl gap-2 border-t border-white/5 bg-zinc-900/95 p-3 backdrop-blur">
          <Button
            className="flex-1"
            onClick={() =>
              setSelected(selected.size === list.length ? new Set() : new Set(list.map((t) => t.id)))
            }
          >
            {selected.size === list.length ? 'Ninguno' : 'Todos'}
          </Button>
          <Button
            variant="danger"
            className="flex-1"
            disabled={selected.size === 0}
            onClick={() => setConfirmOpen(true)}
          >
            <Trash2 className="size-4" /> Borrar ({selected.size})
          </Button>
        </div>
      ) : (
        <button
          onClick={() => setAddOpen(true)}
          className="fixed right-4 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-30 flex size-14 items-center justify-center rounded-2xl bg-emerald-500 text-zinc-950 shadow-lg shadow-emerald-500/20 active:scale-95"
          aria-label="Añadir torrent"
        >
          <Plus className="size-7" />
        </button>
      )}

      <Sheet open={confirmOpen} onClose={() => setConfirmOpen(false)} title="¿Borrar torrents?">
        <p className="text-sm text-zinc-400">
          Se eliminarán {selected.size} torrents de tu cuenta de Real-Debrid. Esta acción no se puede deshacer.
        </p>
        <div className="mt-5 flex gap-2">
          <Button className="flex-1" onClick={() => setConfirmOpen(false)}>
            Cancelar
          </Button>
          <Button
            variant="danger"
            className="flex-1"
            loading={del.isPending}
            onClick={() =>
              del.mutate([...selected], {
                onSuccess: () => {
                  setConfirmOpen(false)
                  exitSelect()
                },
              })
            }
          >
            Borrar
          </Button>
        </div>
      </Sheet>

      <AddSheet open={addOpen} onClose={() => setAddOpen(false)} />
    </>
  )
}

function TorrentRow({
  t,
  selecting,
  checked,
  onToggle,
  casted,
}: {
  casted: boolean
  t: RdTorrent
  selecting: boolean
  checked: boolean
  onToggle: () => void
}) {
  const active = isActiveStatus(t.status)
  const content = (
    <>
      {selecting ? (
        checked ? (
          <CheckSquare className="mt-0.5 size-5 shrink-0 text-emerald-400" />
        ) : (
          <Square className="mt-0.5 size-5 shrink-0 text-zinc-600" />
        )
      ) : null}
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 text-[15px] leading-snug break-all text-zinc-100">{t.filename}</p>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-500">
          <StatusBadge status={t.status} />
          {casted ? <CastBadge /> : null}
          <span>{formatBytes(t.bytes)}</span>
          <span>·</span>
          <span>{timeAgo(rdDate(t.added))}</span>
          {active && t.speed ? <span className="text-sky-400">{formatSpeed(t.speed)}</span> : null}
        </div>
        {active ? (
          <div className="mt-2 flex items-center gap-2">
            <ProgressBar value={t.progress} />
            <span className="w-9 text-right text-[11px] text-zinc-400">{Math.round(t.progress)}%</span>
          </div>
        ) : null}
      </div>
    </>
  )

  const cls = 'flex w-full gap-3 px-4 py-3 text-left active:bg-zinc-900'
  return (
    <li>
      {selecting ? (
        <button onClick={onToggle} className={cls}>
          {content}
        </button>
      ) : (
        <Link to={`/torrent/${t.id}`} className={cls}>
          {content}
        </Link>
      )}
    </li>
  )
}

function AddSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [text, setText] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const add = useAddMagnet()

  const magnets = text
    .split(/\s+/)
    .map((s) => s.trim())
    .filter((s) => s.startsWith('magnet:') || /^[a-f0-9]{40}$/i.test(s))

  const done = () => {
    setText('')
    onClose()
  }

  return (
    <Sheet open={open} onClose={onClose} title="Añadir a Real-Debrid">
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={4}
        placeholder="Pega uno o varios magnets o hashes (uno por línea)"
        className="w-full resize-none rounded-xl border border-white/10 bg-zinc-950 p-3 outline-none placeholder:text-zinc-600 focus:border-emerald-500/60"
      />
      <div className="mt-3 flex gap-2">
        <Button
          className="flex-1"
          onClick={async () => {
            try {
              const clip = await navigator.clipboard.readText()
              setText((t) => (t ? `${t}\n${clip}` : clip))
            } catch {
              /* permiso denegado */
            }
          }}
        >
          Pegar
        </Button>
        <Button className="flex-1" onClick={() => fileRef.current?.click()}>
          <FileUp className="size-4" /> .torrent
        </Button>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept=".torrent,application/x-bittorrent"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) add.mutate({ file }, { onSuccess: done })
        }}
      />
      <Button
        variant="primary"
        className="mt-3 w-full"
        disabled={magnets.length === 0}
        loading={add.isPending}
        onClick={() => add.mutate({ magnets }, { onSuccess: done })}
      >
        <Magnet className="size-4" /> Añadir {magnets.length > 1 ? `${magnets.length} magnets` : ''}
      </Button>
    </Sheet>
  )
}
