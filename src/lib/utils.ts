import type { Player } from '../store/settings'
import type { RdTorrentFile, RdTorrentInfo, TorrentStatus } from '../api/realdebrid'

export function formatBytes(bytes: number): string {
  if (!bytes) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
  const v = bytes / 1024 ** i
  return `${v >= 100 || i === 0 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`
}

const rtf = new Intl.RelativeTimeFormat('es', { numeric: 'auto' })

export function timeAgo(date: string | number | Date): string {
  const diff = (new Date(date).getTime() - Date.now()) / 1000
  const steps: [number, Intl.RelativeTimeFormatUnit][] = [
    [60, 'second'],
    [3600, 'minute'],
    [86400, 'hour'],
    [86400 * 30, 'day'],
    [86400 * 365, 'month'],
    [Infinity, 'year'],
  ]
  let prev = 1
  for (const [limit, unit] of steps) {
    if (Math.abs(diff) < limit) return rtf.format(Math.round(diff / prev), unit)
    prev = limit
  }
  return ''
}

export function formatDate(date: string | Date) {
  return new Date(date).toLocaleDateString('es', { day: 'numeric', month: 'short', year: 'numeric' })
}

export function formatSpeed(bps?: number) {
  return bps ? `${formatBytes(bps)}/s` : ''
}

export const STATUS_LABEL: Record<TorrentStatus, string> = {
  magnet_error: 'Error de magnet',
  magnet_conversion: 'Convirtiendo',
  waiting_files_selection: 'Elegir archivos',
  queued: 'En cola',
  downloading: 'Descargando',
  downloaded: 'Listo',
  error: 'Error',
  virus: 'Virus',
  compressing: 'Comprimiendo',
  uploading: 'Subiendo',
  dead: 'Muerto',
}

export type StatusTone = 'ok' | 'active' | 'warn' | 'error'

export function statusTone(s: TorrentStatus): StatusTone {
  if (s === 'downloaded') return 'ok'
  if (s === 'waiting_files_selection') return 'warn'
  if (s === 'magnet_error' || s === 'error' || s === 'virus' || s === 'dead') return 'error'
  return 'active'
}

export const isActiveStatus = (s: TorrentStatus) => statusTone(s) === 'active'

const VIDEO_EXT = /\.(mkv|mp4|avi|m4v|mov|webm|ts|m2ts|wmv|flv|mpg|mpeg|iso)$/i
const SUB_EXT = /\.(srt|ass|ssa|sub|idx|vtt)$/i
const SAMPLE = /(^|[\W_])sample([\W_]|$)/i

export const isVideo = (path: string) => VIDEO_EXT.test(path)

export function pickFiles(files: RdTorrentFile[], mode: 'videos' | 'all'): number[] | 'all' {
  if (mode === 'all') return 'all'
  const vids = files.filter((f) => isVideo(f.path) && !SAMPLE.test(f.path))
  if (vids.length === 0) return 'all'
  const subs = files.filter((f) => SUB_EXT.test(f.path))
  return [...vids, ...subs].map((f) => f.id)
}

export const fileName = (path: string) => path.split('/').pop() || path

/** Sistema en el que se usa la web: los esquemas de reproductores dependen de él. */
export function platform(): 'ios' | 'android' | 'desktop' {
  const ua = navigator.userAgent
  if (/iPad|iPhone|iPod/.test(ua)) return 'ios'
  if (/Android/.test(ua)) return 'android'
  return 'desktop'
}

/**
 * Enlace para abrir el archivo en un reproductor externo.
 * `subUrl`: subtítulo de búsqueda elegido (SRT). Solo VLC en iOS lo recibe (parámetro `sub`, no oficial).
 */
export function playerUrl(player: Player, url: string, subUrl?: string): string {
  const enc = encodeURIComponent(url)
  const os = platform()
  switch (player) {
    case 'vlc':
      if (os === 'ios')
        return `vlc-x-callback://x-callback-url/stream?url=${enc}${subUrl ? `&sub=${encodeURIComponent(subUrl)}` : ''}`
      if (os === 'android') return `intent:${url}#Intent;package=org.videolan.vlc;type=video/*;end`
      return url
    case 'infuse':
      return `infuse://x-callback-url/play?url=${enc}`
    case 'outplayer':
      return `outplayer://${url}`
    case 'nplayer':
      return `nplayer-${url}`
    case 'mx':
      return os === 'android' ? `intent:${url}#Intent;package=com.mxtech.videoplayer.ad;type=video/*;end` : url
    default:
      return url
  }
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    ta.remove()
    return ok
  }
}

export async function shareOrCopy(data: { title?: string; text?: string; url?: string }) {
  if (navigator.share) {
    try {
      await navigator.share(data)
      return 'shared' as const
    } catch (e) {
      if ((e as Error).name === 'AbortError') return 'aborted' as const
    }
  }
  return (await copyText(data.url ?? data.text ?? '')) ? ('copied' as const) : ('failed' as const)
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export function cn(...parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(' ')
}

/** Relaciona cada archivo seleccionado con su enlace de RD (mismo orden). */
export function linkMap(info: RdTorrentInfo): Map<number, string> {
  const map = new Map<number, string>()
  const sel = info.files.filter((f) => f.selected)
  if (info.links.length === sel.length) sel.forEach((f, i) => map.set(f.id, info.links[i]))
  else if (info.links.length === 1) sel.forEach((f) => map.set(f.id, info.links[0]))
  return map
}


/** Elige qué archivo reproducir: por id, por nombre o el vídeo más grande. */
export function pickPlayableFile(info: RdTorrentInfo, opts: { fileId?: number; filename?: string } = {}) {
  const links = linkMap(info)
  const candidates = info.files.filter((f) => links.has(f.id))
  let file =
    (opts.fileId && candidates.find((f) => f.id === opts.fileId)) ||
    (opts.filename && candidates.find((f) => f.path.toLowerCase().endsWith(opts.filename!.toLowerCase()))) ||
    [...candidates].filter((f) => isVideo(f.path)).sort((a, b) => b.bytes - a.bytes)[0] ||
    [...candidates].sort((a, b) => b.bytes - a.bytes)[0]
  return file ? { file, link: links.get(file.id)! } : null
}

const parisOffsetFmt = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Paris', timeZoneName: 'longOffset' })

/** Desfase de París respecto a UTC (en minutos) en un instante dado. */
function parisOffset(ms: number): number {
  const name = parisOffsetFmt.formatToParts(new Date(ms)).find((p) => p.type === 'timeZoneName')?.value ?? ''
  const m = name.match(/GMT([+-])(\d{2}):?(\d{2})?/)
  return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0)) : 0
}

/**
 * Las fechas de la API de Real-Debrid llevan "Z" pero en realidad son hora de París.
 * Las convierte al instante correcto (teniendo en cuenta el horario de verano).
 */
export function rdDate(value: string): Date {
  const naive = Date.parse(value.replace(/(Z|[+-]\d{2}:?\d{2})$/, '') + 'Z')
  if (Number.isNaN(naive)) return new Date(value)
  let ms = naive - parisOffset(naive) * 60_000
  ms = naive - parisOffset(ms) * 60_000 // segunda pasada por si cruza un cambio de hora
  return new Date(ms)
}

/**
 * URL para abrir un cast en Stremio: la ficha del título por su IMDb id. Se usa siempre,
 * porque el enlace que devolvió DMM solo sirve si el envío se hizo desde este dispositivo.
 */
export function castOpenUrl(c: { imdbId: string; keys: string[] }) {
  const type = c.keys.some((k) => k.includes(':')) ? 'series' : 'movie'
  return `stremio:///detail/${type}/${c.imdbId}`
}
