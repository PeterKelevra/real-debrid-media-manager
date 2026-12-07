import { useState } from 'react'
import { Cast, ExternalLink, RefreshCw, Trash2, Play } from 'lucide-react'
import { DMM_CAST_SETUP_URL } from '../api/dmmcast'
import { useSettings, type CastRecord } from '../store/settings'
import { useSyncCasts, useUncast } from '../hooks/cast'
import { timeAgo, cn } from '../lib/utils'
import { Button, Sheet } from './ui'

export function CastSection({ toggle }: { toggle: React.ReactNode }) {
  const { castEnabled, castHistory } = useSettings()
  const [showAll, setShowAll] = useState(false)
  const [confirm, setConfirm] = useState<CastRecord | null>(null)
  const uncast = useUncast()
  const sync = useSyncCasts()
  const list = showAll ? castHistory : castHistory.slice(0, 5)

  return (
    <>
      {toggle}
      <p className="text-xs text-zinc-500">
        Añade un botón <Cast className="inline size-3.5 align-[-2px]" /> para mandar torrents al addon <b>DMM Cast</b>{' '}
        de Stremio. Para ello tu token de Real-Debrid se envía a debridmediamanager.com (como al usar su web). Necesitas
        activar DMM Cast e instalar el addon una vez desde su web.
      </p>
      <a
        href={DMM_CAST_SETUP_URL}
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-1 text-sm text-violet-300"
      >
        Configurar / instalar el addon en DMM <ExternalLink className="size-3.5" />
      </a>

      {castEnabled ? (
        <Button className="w-full" loading={sync.isPending} onClick={() => sync.mutate()}>
          <RefreshCw className="size-4" /> Sincronizar con DMM
        </Button>
      ) : null}

      {castEnabled && castHistory.length ? (
        <div className="border-t border-white/5 pt-3">
          <p className="mb-1 text-xs font-medium text-zinc-400">Enviados</p>
          <ul className="divide-y divide-white/5">
            {list.map((c) => (
              <li key={`${c.hash}-${c.imdbId}`} className="flex items-center gap-2 py-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">{c.title}</p>
                  <p className="text-xs text-zinc-500">
                    {c.imdbId} · {c.keys.length > 1 ? `${c.keys.length} episodios · ` : ''}
                    {timeAgo(c.at)}
                  </p>
                </div>
                <a
                  href={c.stremioUrl}
                  className="flex size-10 items-center justify-center rounded-full text-zinc-300 active:bg-zinc-800"
                  aria-label="Abrir en Stremio"
                >
                  <Play className="size-4" />
                </a>
                <button
                  onClick={() => setConfirm(c)}
                  className="flex size-10 items-center justify-center rounded-full text-red-400 active:bg-zinc-800"
                  aria-label="Quitar de DMM Cast"
                >
                  <Trash2 className="size-4" />
                </button>
              </li>
            ))}
          </ul>
          {castHistory.length > 5 ? (
            <button onClick={() => setShowAll(!showAll)} className={cn('mt-1 text-sm text-zinc-400')}>
              {showAll ? 'Ver menos' : `Ver todos (${castHistory.length})`}
            </button>
          ) : null}
        </div>
      ) : null}

      <Sheet open={!!confirm} onClose={() => setConfirm(null)} title="¿Quitar de DMM Cast?">
        <p className="text-sm break-all text-zinc-400">{confirm?.title}</p>
        <p className="mt-2 text-xs text-zinc-500">
          Dejará de aparecer en Stremio. El torrent sigue en tu biblioteca de Real-Debrid.
        </p>
        <div className="mt-5 flex gap-2">
          <Button className="flex-1" onClick={() => setConfirm(null)}>
            Cancelar
          </Button>
          <Button
            variant="danger"
            className="flex-1"
            loading={uncast.isPending}
            onClick={() => confirm && uncast.mutate(confirm, { onSettled: () => setConfirm(null) })}
          >
            Quitar
          </Button>
        </div>
      </Sheet>
    </>
  )
}
