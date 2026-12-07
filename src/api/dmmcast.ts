/**
 * Integración con DMM Cast (servidor de debridmediamanager.com).
 *
 * DMM guarda en su base de datos los enlaces "casteados" y su addon de Stremio
 * los ofrece en la ficha de cada película/episodio.
 *
 * Importante: su API rechaza el preflight CORS (OPTIONS → 405), así que no podemos
 * mandar `Authorization: Bearer`. En su lugar enviamos el token en un cuerpo
 * `application/x-www-form-urlencoded` (petición "simple", sin preflight), que su
 * `extractToken` también acepta. Nunca va en la URL.
 */
import { getToken, useSettings } from '../store/settings'
import { BUILD_PROXY } from './realdebrid'

/** Worker proxy desplegado (worker/), usado si no hay proxy configurado. */
const DEFAULT_PROXY = 'https://rd-proxy.peterkelevra.workers.dev'

export const DMM_BASE = 'https://debridmediamanager.com'
export const DMM_CAST_SETUP_URL = `${DMM_BASE}/stremio`

export type CastResult =
  | {
      status: 'success'
      redirectUrl: string
      imdbId: string
      mediaType: 'movie' | 'series'
      season?: string
      episode?: string
    }
  | {
      status: 'need_imdb_id'
      torrentInfo: { title: string; filename: string; hash: string; files: { path: string; bytes: number }[] }
    }

async function post<T>(path: string, body: Record<string, string> = {}): Promise<T> {
  const token = getToken()
  if (!token) throw new Error('Falta el token de Real-Debrid')
  let res: Response
  try {
    res = await fetch(`${DMM_BASE}${path}`, {
      method: 'POST',
      body: new URLSearchParams({ ...body, token }),
    })
  } catch {
    throw new Error('No se pudo conectar con DMM')
  }
  const json = (await res.json().catch(() => ({}))) as { errorMessage?: string; error?: string }
  if (!res.ok || (json as { status?: string }).status === 'error') {
    throw new Error(`DMM Cast: ${json.errorMessage ?? json.error ?? `error ${res.status}`}`)
  }
  return json as T
}

/**
 * Castea un torrent que ya está descargado en tu biblioteca de RD.
 * Si DMM no conoce el IMDb id del hash, devuelve `need_imdb_id` y hay que reintentar pasándolo.
 */
export function castLibraryTorrent(torrentId: string, hash: string, imdbId?: string) {
  const qs = imdbId ? `?imdbId=${encodeURIComponent(imdbId)}` : ''
  return post<CastResult>(`/api/stremio/cast/library/${torrentId}:${hash}${qs}`)
}

/** Borra una entrada casteada. `castKey` es `tt123` (película) o `tt123:1:2` (episodio). */
export async function deleteCast(castKey: string, hash: string) {
  try {
    await post('/api/stremio/deletelink', { imdbId: castKey, hash })
    return true
  } catch (e) {
    if (/not found|404/i.test((e as Error).message)) return false
    throw e
  }
}

/** Claves de cast probables para los archivos de un torrent (DMM las calcula igual a partir del nombre). */
export function guessCastKeys(imdbId: string, paths: string[], result?: { season?: string; episode?: string }) {
  const keys = new Set<string>()
  if (result?.season && result.episode) keys.add(`${imdbId}:${Number(result.season)}:${Number(result.episode)}`)
  for (const p of paths) {
    const m = p.match(/s(\d{1,2})[ ._-]?e(\d{1,3})/i) ?? p.match(/\b(\d{1,2})x(\d{2,3})\b/i)
    if (m) keys.add(`${imdbId}:${Number(m[1])}:${Number(m[2])}`)
  }
  if (keys.size === 0) keys.add(imdbId)
  return [...keys]
}

/** Entrada de la lista de DMM (`/api/stremio/links`): imdbId puede ser `tt123` o `tt123:temporada:episodio`. */
export interface DmmCastLink {
  imdbId: string
  hash: string
  url: string
  link: string
  size?: number
  /** Fecha ISO de la última vez que se actualizó el cast en DMM. */
  updatedAt?: string
}

/**
 * Lista tus casts en DMM. DMM no admite CORS con cabecera Authorization, así que
 * la petición pasa por el worker proxy (worker/), que solo reenvía esta ruta.
 */
export async function listDmmCasts(): Promise<DmmCastLink[]> {
  const token = getToken()
  if (!token) throw new Error('Falta el token de Real-Debrid')
  // DMM no admite CORS para esta petición desde ningún origen (ni localhost), así que siempre va por el worker.
  const proxy = (useSettings.getState().rdProxyUrl.trim() || BUILD_PROXY || DEFAULT_PROXY).replace(/\/+$/, '')
  let res: Response
  try {
    res = await fetch(`${proxy}/dmm/api/stremio/links`, { headers: { Authorization: `Bearer ${token}` } })
  } catch {
    throw new Error('No se pudo conectar con el proxy')
  }
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string }
    throw new Error(`DMM: ${err.error ?? `error ${res.status}`}`)
  }
  const json = (await res.json()) as DmmCastLink[] | { links?: DmmCastLink[] }
  return Array.isArray(json) ? json : (json.links ?? [])
}
