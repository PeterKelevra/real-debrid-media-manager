import { useMutation, useQueryClient } from '@tanstack/react-query'
import { castLibraryTorrent, deleteCast, guessCastKeys } from '../api/dmmcast'
import { rd, type RdTorrent, type RdTorrentInfo } from '../api/realdebrid'
import { useSettings, type CastRecord } from '../store/settings'
import { toast } from '../store/toast'
import { addAndSelect, qk } from './rd'

export type CastOutcome =
  | { kind: 'done'; record: CastRecord }
  | { kind: 'need_imdb'; info: RdTorrentInfo }

async function castInfo(info: RdTorrentInfo, imdbId?: string, title?: string): Promise<CastOutcome> {
  if (info.status !== 'downloaded')
    throw new Error('Real-Debrid aún lo está descargando. Envíalo a DMM Cast cuando esté listo.')
  const res = await castLibraryTorrent(info.id, info.hash, imdbId)
  if (res.status === 'need_imdb_id') return { kind: 'need_imdb', info }
  const paths = info.files.filter((f) => f.selected).map((f) => f.path)
  const record: CastRecord = {
    hash: info.hash.toLowerCase(),
    imdbId: res.imdbId,
    title: title ?? info.filename,
    keys: res.mediaType === 'movie' ? [res.imdbId] : guessCastKeys(res.imdbId, paths, res),
    stremioUrl: res.redirectUrl,
    at: new Date().toISOString(),
  }
  useSettings.getState().addCast(record)
  return { kind: 'done', record }
}

function onCastSuccess(out: CastOutcome) {
  if (out.kind === 'done') toast.success('Enviado a DMM Cast. Ya aparece en Stremio ✨')
}

/** Castea un torrent de la biblioteca (opcionalmente con un IMDb id elegido por el usuario). */
export function useCastTorrent() {
  return useMutation({
    mutationFn: async (v: { id: string; imdbId?: string; title?: string }) => {
      const info = await rd.torrentInfo(v.id)
      return castInfo(info, v.imdbId, v.title)
    },
    onSuccess: onCastSuccess,
    onError: (e) => toast.error((e as Error).message),
  })
}

/** Desde un resultado de búsqueda: lo añade a RD si hace falta y lo castea con el IMDb id de la ficha. */
export function useCastHash() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (v: { hash: string; imdbId: string; title: string; name?: string; onlyFilename?: string }) => {
      const existing = qc.getQueryData<RdTorrent[]>(qk.torrents)?.find((t) => t.hash.toLowerCase() === v.hash)
      const info =
        existing && !v.onlyFilename
          ? await rd.torrentInfo(existing.id)
          : await addAndSelect(`magnet:?xt=urn:btih:${v.hash}`, { onlyFilename: v.onlyFilename })
      qc.invalidateQueries({ queryKey: qk.torrents })
      return castInfo(info, v.imdbId, v.title)
    },
    onSuccess: onCastSuccess,
    onError: (e) => toast.error((e as Error).message),
  })
}

export function useUncast() {
  return useMutation({
    mutationFn: async (c: CastRecord) => {
      let any = false
      for (const key of c.keys) any = (await deleteCast(key, c.hash)) || any
      useSettings.getState().removeCast(c.hash, c.imdbId)
      return any
    },
    onSuccess: (any) => toast.success(any ? 'Quitado de DMM Cast' : 'Quitado de la lista (no estaba en DMM)'),
    onError: (e) => toast.error((e as Error).message),
  })
}
