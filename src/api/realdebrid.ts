import { getToken, useSettings } from '../store/settings'

const DIRECT = 'https://api.real-debrid.com'
/** Proxy definido al compilar (GitHub Actions → variable RD_PROXY_URL). */
export const BUILD_PROXY = (import.meta.env.VITE_RD_PROXY_URL as string | undefined)?.trim() ?? ''

const isLocalhost = () => /^(localhost|127\.0\.0\.1)$/.test(location.hostname)

/**
 * Real-Debrid solo permite CORS desde localhost. Fuera de ahí hay que pasar por
 * el proxy (worker/). Devuelve la base sin barra final, p. ej. https://rd-proxy.x.workers.dev
 */
export function rdOrigin(): string {
  const custom = useSettings.getState().rdProxyUrl.trim() || BUILD_PROXY
  return (custom || DIRECT).replace(/\/+$/, '')
}

const base = () => `${rdOrigin()}/rest/1.0`

const DEFAULT_STREAM_PROXY = 'https://rd-proxy.peterkelevra.workers.dev'

/**
 * URL para reproducir un archivo descargado con libmedia: los enlaces de Real-Debrid
 * no dan CORS, así que se pasa por /stream del worker (que añade las cabeceras).
 */
export function streamProxyUrl(link: string): string {
  const custom = useSettings.getState().rdProxyUrl.trim() || BUILD_PROXY
  const origin = (custom || DEFAULT_STREAM_PROXY).replace(/\/+$/, '')
  return `${origin}/stream?u=${encodeURIComponent(link)}`
}

// ---------- Tipos ----------

export interface RdUser {
  id: number
  username: string
  email: string
  points: number
  locale: string
  avatar: string
  type: 'premium' | 'free'
  premium: number // segundos restantes
  expiration: string
}

export type TorrentStatus =
  | 'magnet_error'
  | 'magnet_conversion'
  | 'waiting_files_selection'
  | 'queued'
  | 'downloading'
  | 'downloaded'
  | 'error'
  | 'virus'
  | 'compressing'
  | 'uploading'
  | 'dead'

export interface RdTorrent {
  id: string
  filename: string
  hash: string
  bytes: number
  host: string
  split: number
  progress: number
  status: TorrentStatus
  added: string
  links: string[]
  ended?: string
  speed?: number
  seeders?: number
}

export interface RdTorrentFile {
  id: number
  path: string
  bytes: number
  selected: 0 | 1
}

export interface RdTorrentInfo extends RdTorrent {
  original_filename: string
  original_bytes: number
  files: RdTorrentFile[]
}

export interface RdUnrestricted {
  id: string
  filename: string
  mimeType: string
  filesize: number
  link: string
  host: string
  chunks: number
  crc: number
  download: string
  streamable: 0 | 1
}

export interface RdDownload {
  id: string
  filename: string
  mimeType: string
  filesize: number
  link: string
  host: string
  chunks: number
  download: string
  streamable: 0 | 1
  generated: string
}

export interface RdTranscode {
  apple?: Record<string, string>
  dash?: Record<string, string>
  liveMP4?: Record<string, string>
  h264WebM?: Record<string, string>
}

export class RdError extends Error {
  status: number
  code?: number
  constructor(message: string, status: number, code?: number) {
    super(message)
    this.status = status
    this.code = code
  }
}

const ERROR_MESSAGES: Record<number, string> = {
  8: 'Token inválido o caducado',
  9: 'Permiso denegado (¿cuenta premium?)',
  20: 'Hoster no disponible',
  21: 'Demasiadas descargas activas',
  23: 'Límite de tráfico superado',
  24: 'Archivo no disponible',
  29: 'Torrent demasiado grande',
  30: 'Archivo torrent no válido',
  33: 'Torrent ya activo',
  34: 'Demasiadas peticiones, espera un momento',
  35: 'Real-Debrid ha bloqueado este archivo por derechos de autor. Prueba con otro torrent.',
  36: 'Límite de fair use alcanzado',
}

// ---------- Cliente HTTP ----------

type Body = Record<string, string | number | undefined> | Blob | File

async function request<T>(
  path: string,
  { method = 'GET', body, token }: { method?: string; body?: Body; token?: string | null } = {},
): Promise<{ data: T; headers: Headers }> {
  const auth = token ?? getToken()
  if (!auth) throw new RdError('Falta el API token de Real-Debrid', 401)

  const headers: Record<string, string> = { Authorization: `Bearer ${auth}` }
  let payload: BodyInit | undefined
  if (body instanceof Blob) {
    payload = body
  } else if (body) {
    const params = new URLSearchParams()
    for (const [k, v] of Object.entries(body)) if (v !== undefined) params.append(k, String(v))
    payload = params
  }

  let res: Response
  try {
    res = await fetch(`${base()}${path}`, { method, headers, body: payload })
  } catch {
    const direct = rdOrigin() === DIRECT
    throw new RdError(
      direct && !isLocalhost()
        ? 'Real-Debrid no permite conexiones directas desde esta web. Configura el proxy en "Conexión avanzada" (o en Cuenta).'
        : 'No se pudo conectar con Real-Debrid',
      0,
    )
  }

  if (res.status === 204) return { data: undefined as T, headers: res.headers }

  const text = await res.text()
  const json = text ? safeJson(text) : undefined

  if (!res.ok) {
    const code = (json as { error_code?: number } | undefined)?.error_code
    const raw = (json as { error?: string } | undefined)?.error
    const msg = (code !== undefined && ERROR_MESSAGES[code]) || raw || `Error ${res.status}`
    throw new RdError(msg, res.status, code)
  }
  return { data: json as T, headers: res.headers }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

// ---------- Endpoints ----------

export const rd = {
  user: (token?: string) => request<RdUser>('/user', { token }).then((r) => r.data),

  /** Descarga toda la biblioteca paginando. */
  async torrents(): Promise<RdTorrent[]> {
    const limit = 500
    const all: RdTorrent[] = []
    for (let page = 1; page < 100; page++) {
      const { data, headers } = await request<RdTorrent[] | undefined>(`/torrents?page=${page}&limit=${limit}`)
      if (!data || data.length === 0) break
      all.push(...data)
      const total = Number(headers.get('X-Total-Count') ?? 0)
      if (data.length < limit || (total && all.length >= total)) break
    }
    return all
  },

  torrentInfo: (id: string) => request<RdTorrentInfo>(`/torrents/info/${id}`).then((r) => r.data),

  addMagnet: (magnet: string) =>
    request<{ id: string; uri: string }>('/torrents/addMagnet', { method: 'POST', body: { magnet } }).then(
      (r) => r.data,
    ),

  selectFiles: (id: string, files: 'all' | number[]) =>
    request<void>(`/torrents/selectFiles/${id}`, {
      method: 'POST',
      body: { files: files === 'all' ? 'all' : files.join(',') },
    }).then(() => undefined),

  deleteTorrent: (id: string) =>
    request<void>(`/torrents/delete/${id}`, { method: 'DELETE' }).then(() => undefined),

  unrestrict: (link: string) =>
    request<RdUnrestricted>('/unrestrict/link', { method: 'POST', body: { link } }).then((r) => r.data),

  transcode: (unrestrictId: string) =>
    request<RdTranscode>(`/streaming/transcode/${unrestrictId}`).then((r) => r.data),

  downloads: async (): Promise<RdDownload[]> => {
    const { data } = await request<RdDownload[] | undefined>('/downloads?page=1&limit=500')
    return data ?? []
  },

  deleteDownload: (id: string) =>
    request<void>(`/downloads/delete/${id}`, { method: 'DELETE' }).then(() => undefined),
}

export const magnetFromHash = (hash: string, name?: string) =>
  `magnet:?xt=urn:btih:${hash}${name ? `&dn=${encodeURIComponent(name)}` : ''}`
