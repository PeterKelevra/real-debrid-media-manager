import { streamProxyUrl } from '../api/realdebrid'
import { getMeta } from '../api/catalog'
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

/** Nombre y carátula de Cinemeta si el archivo está asociado a un título; si no, el nombre del archivo. */
async function titleFor(hash: string, fileId: number, filename: string): Promise<{ title: string; poster?: string }> {
  const lib = useSettings.getState().libraryMap
  const mp = lib[`${hash.toLowerCase()}|${fileId}`] ?? lib[hash.toLowerCase()]
  if (!mp) return { title: filename }
  try {
    const m = await getMeta(mp.type, mp.id)
    const ep = mp.type === 'series' ? episodeTag(filename) : ''
    return { title: ep ? `${m.name} · ${ep}` : m.name, poster: m.poster }
  } catch {
    return { title: mp.label ?? filename }
  }
}

export async function startFileOffline(
  hash: string,
  fileId: number,
  u: { download: string; filename: string; filesize: number },
) {
  const free = await freeBytes()
  if (free !== null && free < u.filesize) {
    throw new Error(`No hay espacio: hacen falta ${formatBytes(u.filesize)} y quedan ${formatBytes(free)}`)
  }
  const { title, poster } = await titleFor(hash, fileId, u.filename)
  startOfflineDownload({
    key: `${offlinePrefix(hash)}${fileId}`,
    filename: u.filename,
    title,
    size: u.filesize,
    poster,
    url: streamProxyUrl(u.download),
  })
}
