import { useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { Download, Loader2, AlertCircle, CheckSquare, Square, Trash2, Pause, Play } from 'lucide-react'
import { SwipeRow } from '../components/SwipeRow'
import { Button, EmptyState, ProgressBar, Sheet, TopBar } from '../components/ui'
import { cancelOfflineDownload, freeBytes, pauseOfflineDownload, removeOffline, resumeOfflineDownload, useOfflineProgress } from '../offline/store'
import { useSettings } from '../store/settings'
import { formatBytes } from '../lib/utils'
import { toast } from '../store/toast'

/**
 * Espacio de las descargas: lo que ocupan en el dispositivo y lo que queda disponible.
 * El disponible es el que el navegador concede a la app (una estimación), no el del disco entero.
 */
function StorageSummary({ used, busy }: { used: number; busy: boolean }) {
  // Se vuelve a medir cuando cambia lo ocupado, y cada pocos segundos mientras hay descargas en curso
  const free = useQuery({
    queryKey: ['offline-free', busy ? 'busy' : used],
    queryFn: freeBytes,
    staleTime: 0,
    gcTime: 0,
    refetchInterval: busy ? 5_000 : false,
  })
  const avail = free.data ?? null
  const pct = avail !== null && used + avail > 0 ? (used / (used + avail)) * 100 : 0
  return (
    <div className="px-4 pt-1 pb-3">
      <div className="flex items-baseline justify-between gap-3 text-xs text-zinc-500">
        <span>
          Ocupado <span className="font-medium text-zinc-200">{formatBytes(used)}</span>
        </span>
        {avail !== null ? (
          <span>
            Disponible <span className="font-medium text-zinc-200">{formatBytes(avail)}</span>
          </span>
        ) : null}
      </div>
      {avail !== null ? (
        <div
          role="progressbar"
          aria-label="Espacio ocupado por las descargas"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(pct)}
          className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-zinc-800"
        >
          {/* Con algo ocupado la barra siempre se ve, aunque sea una fracción mínima */}
          <div className="h-full rounded-full bg-emerald-500" style={{ width: `${used ? Math.max(1, pct) : 0}%` }} />
        </div>
      ) : null}
    </div>
  )
}

/**
 * Descargas para ver sin conexión: en curso y ya guardadas. Tocar una en curso la pausa o la reanuda
 * (también las que fallaron o quedaron a medias al cerrar la app). Deslizar una fila la borra;
 * con el botón de seleccionar de la barra se marcan varias y se borran a la vez (como en Fuentes).
 */
export default function DescargasPage() {
  const navigate = useNavigate()
  // Borrar es inmediato, sin confirmación. Si falla, la fila vuelve a su sitio (back).
  const remove = async (key: string, running: boolean, back: () => void) => {
    try {
      if (running) await cancelOfflineDownload(key)
      else await removeOffline(key)
      toast.success(running ? 'Descarga cancelada' : 'Descarga borrada')
    } catch {
      toast.error('No se pudo borrar')
      back()
    }
  }
  const offline = useSettings((s) => s.offline)
  const active = useOfflineProgress((s) => s.active)
  const done = Object.values(offline).sort((a, b) => b.createdAt - a.createdAt)
  const running = Object.entries(active)
  // Ocupado: lo guardado más lo ya recibido de las descargas en curso
  const usedBytes = done.reduce((a, d) => a + d.size, 0) + running.reduce((a, [, d]) => a + (d.received || 0), 0)
  const storage = <StorageSummary used={usedBytes} busy={running.some(([, d]) => !d.error && !d.paused)} />

  // Selección múltiple: las claves llevan prefijo para distinguir en curso (run:) de guardadas (done:)
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const allIds = [...running.map(([key]) => `run:${key}`), ...done.map((d) => `done:${d.key}`)]
  // Solo cuentan las que siguen en la lista (una descarga puede terminar mientras se selecciona)
  const chosen = allIds.filter((id) => selected.has(id))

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

  async function removeSelected() {
    setDeleting(true)
    let failed = 0
    // De una en una: cada borrado reescribe la lista guardada
    for (const id of chosen) {
      try {
        if (id.startsWith('run:')) await cancelOfflineDownload(id.slice(4))
        else await removeOffline(id.slice(5))
      } catch {
        failed++
      }
    }
    setDeleting(false)
    setConfirmOpen(false)
    exitSelect()
    if (failed) toast.error(`No se pudieron borrar ${failed}`)
    else toast.success(chosen.length === 1 ? 'Descarga borrada' : `${chosen.length} descargas borradas`)
  }

  const check = (id: string) =>
    selected.has(id) ? (
      <CheckSquare className="size-5 shrink-0 text-emerald-400" />
    ) : (
      <Square className="size-5 shrink-0 text-zinc-600" />
    )
  const rowCls = 'flex w-full items-center gap-3 px-4 py-3 text-left active:bg-zinc-900'

  if (!done.length && !running.length) {
    return (
      <>
        <TopBar title="Descargas" />
        {storage}
        <EmptyState icon={<Download className="size-12" />} title="Sin descargas">
          Pulsa el icono de descarga de una película para verla sin conexión.
        </EmptyState>
      </>
    )
  }

  return (
    <>
      <TopBar
        title={selecting ? `${chosen.length} seleccionadas` : 'Descargas'}
        right={
          selecting ? (
            <Button variant="ghost" onClick={exitSelect}>
              Cancelar
            </Button>
          ) : (
            <button
              onClick={() => setSelecting(true)}
              className="flex size-11 items-center justify-center rounded-full active:bg-zinc-800"
              aria-label="Seleccionar"
            >
              <CheckSquare className="size-5" />
            </button>
          )
        }
      />
      {storage}
      <ul className="divide-y divide-white/5">
        {running.map(([key, d]) => {
          const pct = d.size ? Math.round((d.received / d.size) * 100) : 0
          const Row = selecting ? SelectRow : SwipeRow
          // Parada (en pausa o con error): un toque la reanuda desde donde se quedó
          const stopped = !!d.error || !!d.paused
          return (
            <Row
              key={`run:${key}`}
              onOpen={() => (stopped ? resumeOfflineDownload(key) : pauseOfflineDownload(key))}
              onDelete={(back) => remove(key, true, back)}
              onToggle={() => toggle(`run:${key}`)}
              className={rowCls}
            >
                {selecting ? check(`run:${key}`) : null}
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  {d.error ? (
                    <AlertCircle className="size-5 shrink-0 text-red-400" />
                  ) : d.paused ? (
                    <Pause className="size-5 shrink-0 text-amber-400" />
                  ) : (
                    <Loader2 className="size-5 shrink-0 animate-spin text-emerald-400" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm text-zinc-100">{d.title}</p>
                    {d.error ? (
                      <p className="mt-0.5 text-xs text-red-400">
                        {d.error} · {pct}% descargado
                      </p>
                    ) : (
                      <>
                        <p className={d.paused ? 'mt-0.5 text-xs text-amber-400' : 'mt-0.5 text-xs text-zinc-500'}>
                          {d.paused ? 'En pausa' : 'Descargando'} {pct}% · {formatBytes(d.received)} de {formatBytes(d.size)}
                        </p>
                        <div className="mt-1.5">
                          <ProgressBar value={pct} />
                        </div>
                      </>
                    )}
                  </div>
                  {/* Lo que hace un toque en la fila: pausar o reanudar */}
                  {selecting ? null : stopped ? (
                    <Play aria-label="Reanudar" className="size-5 shrink-0 text-zinc-300" />
                  ) : (
                    <Pause aria-label="Pausar" className="size-5 shrink-0 text-zinc-300" />
                  )}
                </div>
            </Row>
          )
        })}
        {done.map((d) => {
          const Row = selecting ? SelectRow : SwipeRow
          return (
            <Row
              key={d.key}
              onToggle={() => toggle(`done:${d.key}`)}
              className={rowCls}
              onOpen={() => {
                // Clave hash|archivo: se abre igual que cualquier enlace de torrent (la pantalla detecta la copia)
                const [hash, fileId] = d.key.split('|')
                navigate(fileId ? `/play/${hash}/${fileId}` : `/play?offline=${encodeURIComponent(d.key)}`)
              }}
              onDelete={(back) => remove(d.key, false, back)}
            >
                {selecting ? check(`done:${d.key}`) : null}
                {d.poster ? (
                  <img src={d.poster} alt="" className="aspect-[2/3] w-10 shrink-0 rounded-md object-cover" />
                ) : (
                  <Download className="size-5 shrink-0 text-emerald-400" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-zinc-100">{d.title}</p>
                  <p className="mt-0.5 truncate text-[11px] text-zinc-500">{d.filename}</p>
                  <p className="text-[11px] text-zinc-500">{formatBytes(d.size)}</p>
                </div>
            </Row>
          )
        })}
      </ul>

      {selecting ? (
        <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-30 mx-auto flex max-w-3xl gap-2 border-t border-white/5 bg-zinc-900/95 p-3 backdrop-blur">
          <Button
            className="flex-1"
            onClick={() => setSelected(chosen.length === allIds.length ? new Set() : new Set(allIds))}
          >
            {chosen.length === allIds.length ? 'Ninguna' : 'Todas'}
          </Button>
          <Button variant="danger" className="flex-1" disabled={chosen.length === 0} onClick={() => setConfirmOpen(true)}>
            <Trash2 className="size-4" /> Borrar ({chosen.length})
          </Button>
        </div>
      ) : null}

      <Sheet open={confirmOpen} onClose={() => setConfirmOpen(false)} title="¿Borrar descargas?">
        <p className="text-sm text-zinc-400">
          Se borrarán {chosen.length} descargas de este dispositivo (las que estén en curso se cancelan). Tus torrents de
          Real-Debrid no se tocan.
        </p>
        <div className="mt-5 flex gap-2">
          <Button className="flex-1" onClick={() => setConfirmOpen(false)}>
            Cancelar
          </Button>
          <Button variant="danger" className="flex-1" loading={deleting} onClick={removeSelected}>
            Borrar
          </Button>
        </div>
      </Sheet>
    </>
  )
}

/** Fila en modo selección: tocarla la marca o desmarca (sin deslizar). Mismas props que SwipeRow. */
function SelectRow({
  onToggle,
  className,
  children,
}: {
  onToggle: () => void
  className: string
  children: ReactNode
  onOpen?: () => void
  onDelete?: (back: () => void) => void
}) {
  return (
    <li>
      <button onClick={onToggle} className={className}>
        {children}
      </button>
    </li>
  )
}
