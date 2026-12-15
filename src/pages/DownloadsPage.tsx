import { useDeferredValue, useMemo, useState, type ReactNode } from 'react'
import { Download, Search, X, RefreshCw, Trash2, Play, Copy, Share2, Tv } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { rd, type RdDownload } from '../api/realdebrid'
import { useClearDownloads, useDeleteDownload, useDownloads } from '../hooks/rd'
import { toast } from '../store/toast'
import { rdDate, copyText, formatBytes, shareOrCopy, timeAgo, cn } from '../lib/utils'
import { Button, CenterSpinner, EmptyState, ErrorBox, Sheet, SheetAction, Spinner, TopBar } from '../components/ui'
import { SwipeRow } from '../components/SwipeRow'

export default function DownloadsPage({ header }: { header?: ReactNode } = {}) {
  const { data, isPending, error, refetch, isFetching } = useDownloads()
  const [query, setQuery] = useState('')
  const dq = useDeferredValue(query)
  const [picked, setPicked] = useState<RdDownload | null>(null)
  const [confirmClear, setConfirmClear] = useState(false)
  const clear = useClearDownloads()
  const del = useDeleteDownload()

  const list = useMemo(() => {
    const words = dq.toLowerCase().split(/\s+/).filter(Boolean)
    return (data ?? []).filter((d) => words.every((w) => d.filename.toLowerCase().includes(w)))
  }, [data, dq])

  return (
    <>
      <TopBar
        title="Descargas"
        right={
          <>
          {data?.length ? (
            <button
              onClick={() => setConfirmClear(true)}
              className="flex size-11 items-center justify-center rounded-full active:bg-zinc-800"
              aria-label="Vaciar historial"
            >
              <Trash2 className="size-5" />
            </button>
          ) : null}
          <button
            onClick={() => refetch()}
            className="flex size-11 items-center justify-center rounded-full active:bg-zinc-800"
            aria-label="Actualizar"
          >
            <RefreshCw className={cn('size-5', isFetching && 'animate-spin')} />
          </button>
          </>
        }
      >
        {header}
        <div className="px-4 pb-3">
          <div className="flex h-11 items-center gap-2 rounded-xl bg-zinc-900 px-3">
            <Search className="size-4 shrink-0 text-zinc-500" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filtrar descargas"
              className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-zinc-600"
            />
            {query ? (
              <button onClick={() => setQuery('')} aria-label="Borrar">
                <X className="size-4 text-zinc-500" />
              </button>
            ) : null}
          </div>
        </div>
      </TopBar>

      {isPending ? (
        <CenterSpinner />
      ) : error ? (
        <ErrorBox error={error} onRetry={() => refetch()} />
      ) : list.length === 0 ? (
        <EmptyState icon={<Download className="size-12" />} title="No hay enlaces generados">
          Aquí aparecen los enlaces que desrestringes desde tus torrents.
        </EmptyState>
      ) : (
        <ul className="divide-y divide-white/5">
          {list.map((d) => (
            <SwipeRow key={d.id} onOpen={() => setPicked(d)} onDelete={(onError) => del.mutate(d.id, { onError })}>
              <div className="min-w-0 flex-1">
                <p className="line-clamp-2 text-[15px] leading-snug break-words">{d.filename}</p>
                <p className="mt-1 text-xs text-zinc-500">
                  {formatBytes(d.filesize)} · {d.host} · {timeAgo(rdDate(d.generated))}
                </p>
              </div>
            </SwipeRow>
          ))}
        </ul>
      )}

      <DownloadSheet d={picked} onClose={() => setPicked(null)} />

      <Sheet open={confirmClear} onClose={() => setConfirmClear(false)} title="¿Vaciar el historial?">
        <p className="text-sm text-zinc-400">
          {query
            ? `Se borrarán los ${list.length} enlaces que coinciden con el filtro.`
            : `Se borrarán los ${data?.length ?? 0} enlaces del historial.`}{' '}
          Tus torrents no se tocan: podrás volver a generar los enlaces cuando quieras.
        </p>
        <div className="mt-5 flex gap-2">
          <Button className="flex-1" onClick={() => setConfirmClear(false)}>
            Cancelar
          </Button>
          <Button
            variant="danger"
            className="flex-1"
            loading={clear.isPending}
            onClick={() => clear.mutate(list.map((d) => d.id), { onSettled: () => setConfirmClear(false) })}
          >
            Vaciar
          </Button>
        </div>
      </Sheet>
    </>
  )
}

function DownloadSheet({ d, onClose }: { d: RdDownload | null; onClose: () => void }) {
  const navigate = useNavigate()
  const del = useDeleteDownload()
  const transcode = useQuery({
    queryKey: ['transcode', d?.id],
    queryFn: () => rd.transcode(d!.id),
    enabled: !!d?.streamable,
    staleTime: 60 * 60_000,
    retry: false,
  })
  const hls = transcode.data?.apple?.full
  const linkCls = 'flex w-full items-center gap-4 rounded-xl px-2 py-3 text-zinc-100 active:bg-zinc-800'

  return (
    <Sheet open={!!d} onClose={onClose} title={<span className="line-clamp-2 break-words">{d?.filename}</span>}>
      {d ? (
        <div className="pb-2">
          <button
            onClick={() => {
              onClose()
              navigate(`/reproducir?u=${encodeURIComponent(d.download)}&name=${encodeURIComponent(d.filename)}`)
            }}
            className={linkCls}
          >
            <Play className="size-5" /> Reproducir
          </button>
          {d.streamable ? (
            <a
              href={hls}
              target="_blank"
              rel="noreferrer"
              className={cn(linkCls, !hls && 'pointer-events-none opacity-40')}
            >
              {transcode.isPending ? <Spinner /> : <Tv className="size-5" />} Streaming RD
            </a>
          ) : null}
          <a href={d.download} download className={linkCls}>
            <Download className="size-5" /> Descargar
          </a>
          <SheetAction
            icon={<Copy className="size-5" />}
            onClick={async () => {
              if (await copyText(d.download)) toast.success('Enlace copiado')
            }}
          >
            Copiar enlace
          </SheetAction>
          <SheetAction
            icon={<Share2 className="size-5" />}
            onClick={async () => {
              if ((await shareOrCopy({ title: d.filename, url: d.download })) === 'copied') toast.success('Enlace copiado')
            }}
          >
            Compartir
          </SheetAction>
          <div className="mt-2 border-t border-white/5 pt-3">
            <Button
              variant="danger"
              className="w-full"
              loading={del.isPending}
              onClick={() => del.mutate(d.id, { onSuccess: onClose })}
            >
              <Trash2 className="size-4" /> Quitar del historial
            </Button>
          </div>
        </div>
      ) : null}
    </Sheet>
  )
}
