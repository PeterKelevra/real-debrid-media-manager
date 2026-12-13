import { useQueries } from '@tanstack/react-query'
import { getMeta, identifyTorrentName, type MetaPreview } from '../api/catalog'
import type { RdTorrent } from '../api/realdebrid'
import { useSettings } from '../store/settings'

export interface LibraryItem {
  torrent: RdTorrent
  meta: MetaPreview | null
  pending: boolean
}

/**
 * Identifica cada torrent de la biblioteca: primero por el historial de cast (id de IMDb),
 * y si no, por nombre con coincidencia exacta. Las respuestas se guardan en caché.
 */
export function useLibraryMeta(torrents: RdTorrent[]): LibraryItem[] {
  const castHistory = useSettings((s) => s.castHistory)
  const libraryMap = useSettings((s) => s.libraryMap)
  const queries = useQueries({
    queries: torrents.map((t) => {
      const hash = t.hash.toLowerCase()
      const cast = castHistory.find((c) => c.hash === hash)
      const mapped = libraryMap[hash]
      return {
        queryKey: ['catalog', 'libmeta', hash, cast?.imdbId ?? '', mapped?.id ?? ''],
        queryFn: async (): Promise<MetaPreview | null> => {
          if (mapped) {
            try {
              const m = await getMeta(mapped.type, mapped.id)
              return { ...m, id: mapped.id, type: mapped.type }
            } catch {
              /* sin metadatos: se intenta por el resto de fuentes */
            }
          }
          if (cast) {
            const type = cast.keys.some((k) => k.includes(':')) ? 'series' : 'movie'
            try {
              const m = await getMeta(type, cast.imdbId)
              return { ...m, id: cast.imdbId, type }
            } catch {
              /* sin metadatos: se intenta por nombre */
            }
          }
          return identifyTorrentName(t.filename)
        },
        staleTime: 7 * 24 * 60 * 60_000,
        retry: false,
      }
    }),
  })
  return torrents.map((torrent, i) => ({
    torrent,
    meta: queries[i]?.data ?? null,
    pending: !!queries[i]?.isPending,
  }))
}
