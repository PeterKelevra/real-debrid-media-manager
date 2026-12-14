import { useQueries } from '@tanstack/react-query'
import { rd, type RdTorrentInfo } from '../api/realdebrid'
import { isVideo } from '../lib/utils'
import { useTorrents } from './rd'
import { useLibraryMeta } from './libraryMeta'
import { useSettings } from '../store/settings'

/** Archivo de un episodio que está en tu biblioteca (torrent y archivo para reproducirlo). */
export interface LibraryEpisode {
  hash: string
  fileId: number
  torrentId: string
}

/** Temporada y episodio según el nombre del archivo (SxxExx o 1x02). */
export function parseEpisode(path: string): { season: number; episode: number } | null {
  const m = path.match(/s(\d{1,2})[ ._-]?e(\d{1,3})/i) ?? path.match(/\b(\d{1,2})x(\d{2,3})\b/i)
  return m ? { season: Number(m[1]), episode: Number(m[2]) } : null
}

/**
 * Episodios de una serie que tienes en tu biblioteca, por "temporada:episodio".
 * Sirve tanto para un torrent por episodio como para un pack con todos los capítulos.
 */
export function useSeriesLibrary(imdbId: string): Map<string, LibraryEpisode> {
  const torrents = useTorrents().data ?? []
  const items = useLibraryMeta(torrents)
  const castHistory = useSettings((st) => st.castHistory)
  // Episodios enviados a DMM Cast por hash: su torrent está en tu Real-Debrid, así que también hay enlace
  const castKeysByHash = new Map<string, string[]>()
  for (const c of castHistory) {
    if (c.imdbId !== imdbId) continue
    castKeysByHash.set(c.hash.toLowerCase(), c.keys)
  }
  const mine = torrents.filter((t) => {
    const h = t.hash.toLowerCase()
    const identified = items.find((it) => it.torrent.id === t.id)?.meta
    return (identified?.id === imdbId && identified?.type === 'series') || castKeysByHash.has(h)
  })
  const infos = useQueries({
    queries: mine.map((t) => ({
      queryKey: ['library', 'torrent-info', t.id],
      queryFn: () => rd.torrentInfo(t.id),
      staleTime: 10 * 60_000,
    })),
  })
  const map = new Map<string, LibraryEpisode>()
  for (const q of infos) {
    const info = q.data as RdTorrentInfo | undefined
    if (!info) continue
    const hash = info.hash.toLowerCase()
    const videos = info.files.filter((f) => f.selected && isVideo(f.path))
    for (const f of videos) {
      const ep = parseEpisode(f.path)
      if (!ep) continue
      const key = `${ep.season}:${ep.episode}`
      if (!map.has(key)) map.set(key, { hash, fileId: f.id, torrentId: info.id })
    }
    // Torrent de un solo episodio enviado a Cast sin SxxExx en el nombre: se usa la clave del envío
    const keys = castKeysByHash.get(hash) ?? []
    if (videos.length === 1 && keys.length === 1) {
      const [, s, e] = keys[0].split(':')
      if (s && e) {
        const key = `${Number(s)}:${Number(e)}`
        if (!map.has(key)) map.set(key, { hash, fileId: videos[0].id, torrentId: info.id })
      }
    }
  }
  return map
}
