import { Cast, ChevronRight, ExternalLink, RefreshCw } from 'lucide-react'
import { Link } from 'react-router'
import { DMM_CAST_SETUP_URL } from '../api/dmmcast'
import { useSettings } from '../store/settings'
import { useSyncCasts } from '../hooks/cast'
import { Button } from './ui'

export function CastSection({ toggle }: { toggle: React.ReactNode }) {
  const { castEnabled, castHistory } = useSettings()
  const sync = useSyncCasts()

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
        <>
          <Button className="w-full" disabled={sync.isPending} onClick={() => sync.mutate()}>
            <RefreshCw className={`size-4 ${sync.isPending ? 'animate-spin' : ''}`} /> Sincronizar con DMM
          </Button>
          <Link
            to="/cast"
            className="flex min-h-11 items-center justify-between rounded-xl bg-zinc-800/60 px-4 text-sm active:bg-zinc-800"
          >
            <span>Enviados a DMM Cast</span>
            <span className="flex items-center gap-1 text-zinc-400">
              {castHistory.length}
              <ChevronRight className="size-4" />
            </span>
          </Link>
        </>
      ) : null}
    </>
  )
}
