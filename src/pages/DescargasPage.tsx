import { useRef } from 'react'
import { useNavigate } from 'react-router'
import { Download, Loader2, AlertCircle, Trash2, FileUp } from 'lucide-react'
import { SwipeRow } from '../components/SwipeRow'
import { Button, EmptyState, ProgressBar, Sheet, TopBar } from '../components/ui'
import { useState } from 'react'
import { cancelOfflineDownload, importOfflineFile, removeOffline, useOfflineProgress } from '../offline/store'
import { useSettings } from '../store/settings'
import { formatBytes } from '../lib/utils'
import { toast } from '../store/toast'

/** Descargas para ver sin conexión: en curso y ya guardadas. Deslizar una fila la borra. */
export default function DescargasPage() {
  const navigate = useNavigate()
  const fileRef = useRef<HTMLInputElement>(null)
  // Importar un archivo ya descargado (p. ej. desde Archivos): se copia a la app
  const importButton = (
    <>
      <input
        ref={fileRef}
        type="file"
        accept="video/*,.mkv,.avi,.mp4,.m4v,.webm,.ts"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) importOfflineFile(f)
        }}
      />
      <button
        onClick={() => fileRef.current?.click()}
        aria-label="Importar archivo"
        className="mr-2 flex size-9 items-center justify-center rounded-full text-zinc-200 active:bg-zinc-800"
      >
        <FileUp className="size-5" />
      </button>
    </>
  )
  // Borrar pide confirmación: el swipe solo abre la pregunta y la fila vuelve a su sitio
  const [toRemove, setToRemove] = useState<{ key: string; title: string; running: boolean } | null>(null)
  const confirmRemove = async () => {
    if (!toRemove) return
    const { key, running } = toRemove
    setToRemove(null)
    try {
      if (running) await cancelOfflineDownload(key)
      else await removeOffline(key)
      toast.success(running ? 'Descarga cancelada' : 'Descarga borrada')
    } catch {
      toast.error('No se pudo borrar')
    }
  }
  const offline = useSettings((s) => s.offline)
  const active = useOfflineProgress((s) => s.active)
  const done = Object.values(offline).sort((a, b) => b.createdAt - a.createdAt)
  const running = Object.entries(active)

  if (!done.length && !running.length) {
    return (
      <>
        <TopBar title="Descargas" right={importButton} />
        <EmptyState icon={<Download className="size-12" />} title="Sin descargas">
          Pulsa el icono de descarga de una película para verla sin conexión.
        </EmptyState>
      </>
    )
  }

  return (
    <>
      <TopBar title="Descargas" right={importButton} />
      <ul className="divide-y divide-white/5">
        {running.map(([key, d]) => {
          const pct = d.size ? Math.round((d.received / d.size) * 100) : 0
          return (
            <SwipeRow key={`run:${key}`} onOpen={() => undefined} onDelete={(back) => {
                // Una descarga con error no tiene nada que conservar: se quita sin preguntar
                if (d.error) {
                  cancelOfflineDownload(key).catch(back)
                  return
                }
                setToRemove({ key, title: d.title, running: true })
                back()
              }}>
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  {d.error ? (
                    <AlertCircle className="size-5 shrink-0 text-red-400" />
                  ) : (
                    <Loader2 className="size-5 shrink-0 animate-spin text-emerald-400" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm text-zinc-100">{d.title}</p>
                    {d.error ? (
                      <p className="mt-0.5 text-xs text-red-400">{d.error}</p>
                    ) : (
                      <>
                        <p className="mt-0.5 text-xs text-zinc-500">
                          Descargando {pct}% · {formatBytes(d.received)} de {formatBytes(d.size)}
                        </p>
                        <div className="mt-1.5">
                          <ProgressBar value={pct} />
                        </div>
                      </>
                    )}
                  </div>
                </div>
            </SwipeRow>
          )
        })}
        {done.map((d) => (
            <SwipeRow
              key={d.key}
              onOpen={() => {
                // Clave hash|archivo: se abre igual que cualquier enlace de torrent (la pantalla detecta la copia)
                const [hash, fileId] = d.key.split('|')
                navigate(fileId ? `/play/${hash}/${fileId}` : `/play?offline=${encodeURIComponent(d.key)}`)
              }}
              onDelete={(back) => {
                setToRemove({ key: d.key, title: d.title, running: false })
                back()
              }}
            >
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
            </SwipeRow>
        ))}
      </ul>

      <Sheet open={!!toRemove} onClose={() => setToRemove(null)} title={toRemove?.running ? '¿Cancelar la descarga?' : '¿Borrar la descarga?'}>
        <p className="mb-2 text-sm break-words text-zinc-400">{toRemove?.title}</p>
        <div className="mt-4 flex gap-2">
          <Button variant="danger" className="flex-1" onClick={confirmRemove}>
            <Trash2 className="size-4" /> {toRemove?.running ? 'Cancelar descarga' : 'Borrar'}
          </Button>
          <Button className="flex-1" onClick={() => setToRemove(null)}>
            Cancelar
          </Button>
        </div>
      </Sheet>
    </>
  )
}
