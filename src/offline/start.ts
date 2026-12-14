import { rd, streamProxyUrl, type RdTorrentInfo } from '../api/realdebrid'
import { pickPlayableFile, formatBytes } from '../lib/utils'
import { freeBytes, startOfflineDownload } from './store'

/** Clave de una descarga: hash del torrent y archivo de vídeo elegido dentro de él. */
export const offlinePrefix = (hash: string) => `${hash.toLowerCase()}|`

/**
 * Descarga el vídeo de un torrent para verlo sin conexión.
 * Requiere que Real-Debrid ya lo tenga descargado. Lanza un Error con el motivo si no se puede.
 */
export async function startTorrentOffline(info: RdTorrentInfo, title?: string, poster?: string) {
  if (info.status !== 'downloaded') throw new Error('Real-Debrid todavía lo está descargando')
  const target = pickPlayableFile(info)
  if (!target) throw new Error('No hay un archivo de vídeo en este torrent')
  const u = await rd.unrestrict(target.link)
  const free = await freeBytes()
  if (free !== null && free < u.filesize) {
    throw new Error(`No hay espacio: hacen falta ${formatBytes(u.filesize)} y quedan ${formatBytes(free)}`)
  }
  startOfflineDownload({
    key: `${offlinePrefix(info.hash)}${target.file.id}`,
    filename: u.filename,
    title: title ?? u.filename,
    size: u.filesize,
    poster,
    url: streamProxyUrl(u.download),
  })
}
