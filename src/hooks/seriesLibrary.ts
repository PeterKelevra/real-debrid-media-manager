import { useQueries } from '@tanstack/react-query'
import { rd, type RdTorrent, type RdTorrentInfo } from '../api/realdebrid'
import { isVideo } from '../lib/utils'
import { useSettings } from '../store/settings'
import { useTorrents } from './rd'
import { useLibraryMeta } from './libraryMeta'

/** Archivo de un episodio que está en tu biblioteca (torrent y archivo para reproducirlo). */
export interface LibraryEpisode {
  hash: string
  fileId: number
  torrentId: string
}

/** Temporada y episodio según el nombre del archivo (SxxExx o 1x02). */
export function parseEpisode(path: string): { season: number; episode: number } | null {
  const m =
    path.match(/s(\d{1,2})[ ._-]?e(\d{1,3})/i) ??
    path.match(/\b(\d{1,2})x(\d{2,3})\b/i) ??
    // Formato "Cap.101": temporada 1, episodio 01 (SSEE)
    path.match(/\bcap[ ._-]?(\d{1,2})(\d{2})\b/i)
  return m ? { season: Number(m[1]), episode: Number(m[2]) } : null
}

/** Torrent de tu Real-Debrid de esta serie: identificado como ella o enviado a DMM Cast. */
export interface SeriesTorrent {
  torrent: RdTorrent
  info?: RdTorrentInfo
  /** Episodios que contiene ("temporada:episodio") y su archivo */
  files: Map<string, LibraryEpisode>
  isCast: boolean
}

/** Torrents de tu Real-Debrid que pertenecen a la serie, con los episodios que contienen. */
export function useSeriesTorrents(imdbId: string): SeriesTorrent[] {
  const torrents = useTorrents().data ?? []
  const items = useLibraryMeta(torrents)
  const castHistory = useSettings((st) => st.castHistory)
  // Un envío a Cast cuenta para esta serie si su torrent está identificado como ella o su envío lleva su id
  const castHashesAny = new Set(castHistory.map((c) => c.hash.toLowerCase()))
  const castHashesForSeries = new Set(
    castHistory.filter((c) => c.imdbId.split(':')[0] === imdbId).map((c) => c.hash.toLowerCase()),
  )
  const mine = torrents.filter((t) => {
    const identified = items.find((it) => it.torrent.id === t.id)?.meta
    return (identified?.id === imdbId && identified?.type === 'series') || castHashesForSeries.has(t.hash.toLowerCase())
  })
  const infos = useQueries({
    queries: mine.map((t) => ({
      queryKey: ['library', 'torrent-info', t.id],
      queryFn: () => rd.torrentInfo(t.id),
      staleTime: 10 * 60_000,
    })),
  })
  return mine.map((t, i) => {
    const info = infos[i]?.data as RdTorrentInfo | undefined
    const hash = t.hash.toLowerCase()
    const files = new Map<string, LibraryEpisode>()
    if (info) {
      const videos = info.files.filter((f) => f.selected && isVideo(f.path))
      for (const f of videos) {
        const ep = parseEpisode(f.path)
        if (!ep) continue
        const key = `${ep.season}:${ep.episode}`
        if (!files.has(key)) files.set(key, { hash, fileId: f.id, torrentId: info.id })
      }
      // Torrent de un solo episodio enviado a Cast sin SxxExx en el nombre: se usa la clave del envío
      const cast = castHistory.find((c) => c.hash.toLowerCase() === hash && c.keys.length === 1)
      if (files.size === 0 && videos.length === 1 && cast) {
        const p = cast.keys[0].split(':')
        if (p.length >= 3) files.set(`${Number(p[p.length - 2])}:${Number(p[p.length - 1])}`, { hash, fileId: videos[0].id, torrentId: info.id })
      }
    }
    return { torrent: t, info, files, isCast: castHashesAny.has(hash) }
  })
}

/** Episodios de la serie que tienes en tu biblioteca, por "temporada:episodio". */
export function useSeriesLibrary(imdbId: string): Map<string, LibraryEpisode> {
  const map = new Map<string, LibraryEpisode>()
  for (const st of useSeriesTorrents(imdbId)) {
    for (const [key, ref] of st.files) if (!map.has(key)) map.set(key, ref)
  }
  return map
}

/**
 * Episodios enviados a Cast: los que contienen los torrents enviados que tienes (aunque el id de IMDb
 * guardado en el envío sea otro), y los de las claves de los envíos del título.
 */
export function useSeriesCastEpisodes(imdbId: string): Set<string> {
  const castHistory = useSettings((st) => st.castHistory)
  const set = new Set<string>()
  for (const c of castHistory) {
    if (c.imdbId.split(':')[0] !== imdbId) continue
    for (const k of c.keys) {
      const p = k.split(':')
      if (p.length >= 3) set.add(`${Number(p[p.length - 2])}:${Number(p[p.length - 1])}`)
    }
  }
  for (const st of useSeriesTorrents(imdbId)) {
    if (st.isCast) for (const key of st.files.keys()) set.add(key)
  }
  return set
}
