import { streamProxyUrl } from '../api/realdebrid'
import { formatBytes } from '../lib/utils'
import { freeBytes, startOfflineDownload } from './store'

/** Clave de una descarga: hash del torrent y archivo de vídeo elegido dentro de él. */
export const offlinePrefix = (hash: string) => `${hash.toLowerCase()}|`

/**
 * Guarda para ver sin conexión un archivo concreto de un torrent (cada episodio, por separado).
 * El torrent tiene que estar descargado en Real-Debrid. El enlace `u` viene de rd.unrestrict.
 */
export async function startFileOffline(
  hash: string,
  fileId: number,
  u: { download: string; filename: string; filesize: number },
  poster?: string,
) {
  const free = await freeBytes()
  if (free !== null && free < u.filesize) {
    throw new Error(`No hay espacio: hacen falta ${formatBytes(u.filesize)} y quedan ${formatBytes(free)}`)
  }
  startOfflineDownload({
    key: `${offlinePrefix(hash)}${fileId}`,
    filename: u.filename,
    title: u.filename,
    size: u.filesize,
    poster,
    url: streamProxyUrl(u.download),
  })
}
