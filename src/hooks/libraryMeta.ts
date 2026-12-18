import { useQueries } from '@tanstack/react-query'
import { getMeta, identifyTorrentName, type MetaPreview } from '../api/catalog'
import { rd, type RdTorrent } from '../api/realdebrid'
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
        // v3: los "sin identificar" guardados se descartan para que se reintenten con las reglas nuevas
        // (títulos con un número tipo año, como "Blade Runner 2099") sin esperar a que caduquen
        queryKey: ['catalog', 'libmeta', 'v3', hash, cast?.imdbId ?? '', mapped?.id ?? ''],
        queryFn: async (): Promise<MetaPreview | null> => {
          if (mapped) {
            try {
              const m = await getMeta(mapped.type, mapped.id)
              // Sin nombre no hay carátula útil: se trata como no identificado
              if (!m.name) throw new Error('sin nombre')
              return { ...m, id: mapped.id, type: mapped.type }
            } catch {
              /* sin metadatos: se intenta por el resto de fuentes */
            }
          }
          if (cast) {
            const type = cast.keys.some((k) => k.includes(':')) ? 'series' : 'movie'
            try {
              const m = await getMeta(type, cast.imdbId)
              if (!m.name) throw new Error('sin nombre')
              return { ...m, id: cast.imdbId, type }
            } catch {
              /* sin metadatos: se intenta por nombre */
            }
          }
          // Por nombre; si no basta, también por los nombres de los archivos del torrent
          const byName = await identifyTorrentName(t.filename)
          if (byName) return byName
          const files = await rd.torrentInfo(t.id).then((i) => i.files.map((f) => f.path)).catch(() => [])
          return identifyTorrentName(t.filename, files)
        },
        // Las identificaciones se guardan 7 días. Los "sin identificar" se reintentan cada 6 horas, no en cada
        // pantalla: este hook se usa también en la ficha de cada serie, y reintentar ahí lanzaba búsquedas en
        // Cinemeta (y consultas a Real-Debrid) por torrents que no tienen nada que ver con esa serie.
        // Asociar un título a mano cambia la clave de la consulta, así que eso sigue aplicándose al momento.
        staleTime: (q: { state: { data: unknown } }) => (q.state.data ? 7 * 24 * 60 * 60_000 : 6 * 60 * 60_000),
        retry: false,
      }
    }),
  })
  return torrents.map((torrent, i) => {
    // Sin nombre no hay carátula útil (también en las respuestas guardadas en caché): no identificado
    const meta = queries[i]?.data?.name ? queries[i].data ?? null : null
    return { torrent, meta, pending: !!queries[i]?.isPending }
  })
}
