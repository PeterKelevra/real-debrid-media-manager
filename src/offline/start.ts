import { streamProxyUrl } from '../api/realdebrid'
import { getMeta, identifyTorrentName, type MetaPreview } from '../api/catalog'
import { useSettings } from '../store/settings'
import { formatBytes } from '../lib/utils'
import { freeBytes, startOfflineDownload } from './store'

/** Clave de una descarga: hash del torrent y archivo de vídeo elegido dentro de él. */
export const offlinePrefix = (hash: string) => `${hash.toLowerCase()}|`

/**
 * Guarda para ver sin conexión un archivo concreto de un torrent (cada episodio, por separado).
 * El torrent tiene que estar descargado en Real-Debrid. El enlace `u` viene de rd.unrestrict.
 */
/** Episodio (S01E03) leído del nombre del archivo, si lo tiene. */
function episodeTag(filename: string): string {
  const m = /S(\d{1,2})E(\d{1,3})/i.exec(filename)
  return m ? `S${m[1].padStart(2, '0')}E${m[2].padStart(2, '0')}` : ''
}

/**
 * Título para mostrar, igual que la Biblioteca: asociación manual (por archivo o por torrent),
 * después el historial de DMM Cast, y por último la identificación por nombre del torrent.
 */
async function titleFor(
  hash: string,
  fileId: number,
  filename: string,
  torrentName?: string,
): Promise<{ title: string; poster?: string }> {
  const st = useSettings.getState()
  const h = hash.toLowerCase()
  const mapped = st.libraryMap[`${h}|${fileId}`] ?? st.libraryMap[h]
  const cast = st.castHistory.find((c) => c.hash === h)
  let meta: MetaPreview | null = null
  if (mapped) {
    try {
      const m = await getMeta(mapped.type, mapped.id)
      meta = { ...m, id: mapped.id, type: mapped.type }
    } catch {
      /* se intenta por el resto de fuentes */
    }
  }
  if (!meta && cast) {
    const type = cast.keys.some((k) => k.includes(':')) ? 'series' : 'movie'
    try {
      const m = await getMeta(type, cast.imdbId)
      meta = { ...m, id: cast.imdbId, type }
    } catch {
      /* se intenta por nombre */
    }
  }
  if (!meta) meta = await identifyTorrentName(torrentName ?? filename).catch(() => null)
  if (!meta) return { title: filename }
  const ep = meta.type === 'series' ? episodeTag(filename) : ''
  return { title: ep ? `${meta.name} · ${ep}` : meta.name, poster: meta.poster }
}

export async function startFileOffline(
  hash: string,
  fileId: number,
  u: { download: string; filename: string; filesize: number },
  torrentName?: string,
) {
  const free = await freeBytes()
  if (free !== null && free < u.filesize) {
    throw new Error(`No hay espacio: hacen falta ${formatBytes(u.filesize)} y quedan ${formatBytes(free)}`)
  }
  const { title, poster } = await titleFor(hash, fileId, u.filename, torrentName)
  startOfflineDownload({
    key: `${offlinePrefix(hash)}${fileId}`,
    filename: u.filename,
    title,
    size: u.filesize,
    poster,
    url: streamProxyUrl(u.download),
  })
}
