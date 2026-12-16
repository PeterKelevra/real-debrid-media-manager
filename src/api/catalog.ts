/**
 * Metadatos (Cinemeta) y fuentes de torrents (addon tipo Torrentio).
 * Ambos son APIs públicas de Stremio con CORS abierto, no requieren clave.
 */

const CINEMETA = 'https://v3-cinemeta.strem.io'

export type MediaType = 'movie' | 'series'

export interface MetaPreview {
  id: string // imdb id (tt...)
  type: MediaType
  name: string
  poster?: string
  releaseInfo?: string
  imdbRating?: string
}

export interface MetaVideo {
  id: string
  season: number
  episode: number
  name?: string
  title?: string
  released?: string
  thumbnail?: string
  overview?: string
}

export interface MetaDetail extends MetaPreview {
  description?: string
  background?: string
  logo?: string
  genres?: string[]
  runtime?: string
  year?: string
  videos?: MetaVideo[]
}

async function getJson<T>(url: string): Promise<T> {
  let res: Response
  try {
    res = await fetch(url)
  } catch {
    throw new Error('Error de red')
  }
  if (!res.ok) throw new Error(`Error ${res.status} al consultar ${new URL(url).host}`)
  return res.json() as Promise<T>
}

export async function searchCatalog(query: string): Promise<MetaPreview[]> {
  const q = encodeURIComponent(query.trim())
  const [movies, series] = await Promise.all(
    (['movie', 'series'] as const).map((type) =>
      getJson<{ metas?: MetaPreview[] }>(`${CINEMETA}/catalog/${type}/top/search=${q}.json`)
        .then((r) => (r.metas ?? []).map((m) => ({ ...m, type })))
        .catch(() => [] as MetaPreview[]),
    ),
  )
  // Intercalar para que no queden todas las series al final
  const out: MetaPreview[] = []
  for (let i = 0; i < Math.max(movies.length, series.length); i++) {
    if (movies[i]) out.push(movies[i])
    if (series[i]) out.push(series[i])
  }
  return out
}

// ---------- Catálogos para explorar ----------

export type CatalogId = 'top' | 'imdbRating' | 'year'

export const CATALOGS: Record<CatalogId, { label: string; hint: string }> = {
  top: { label: 'Populares', hint: 'Lo más visto ahora' },
  imdbRating: { label: 'Mejor valoradas', hint: 'Destacadas en IMDb' },
  year: { label: 'Novedades', hint: 'Estrenos por año' },
}

const GENRES_MOVIE = ['Action', 'Adventure', 'Animation', 'Biography', 'Comedy', 'Crime', 'Documentary', 'Drama', 'Family', 'Fantasy', 'History', 'Horror', 'Mystery', 'Romance', 'Sci-Fi', 'Sport', 'Thriller', 'War', 'Western']
const GENRES_SERIES = [...GENRES_MOVIE, 'Reality-TV', 'Talk-Show', 'Game-Show']

export const genresFor = (type: MediaType) => (type === 'movie' ? GENRES_MOVIE : GENRES_SERIES)

export const GENRE_LABEL: Record<string, string> = {
  Action: 'Acción', Adventure: 'Aventura', Animation: 'Animación', Biography: 'Biografía', Comedy: 'Comedia',
  Crime: 'Crimen', Documentary: 'Documental', Drama: 'Drama', Family: 'Familia', Fantasy: 'Fantasía',
  History: 'Historia', Horror: 'Terror', Mystery: 'Misterio', Romance: 'Romance', 'Sci-Fi': 'Ciencia ficción',
  Sport: 'Deporte', Thriller: 'Suspense', War: 'Bélica', Western: 'Western', 'Reality-TV': 'Reality',
  'Talk-Show': 'Talk show', 'Game-Show': 'Concursos',
}

/** Años disponibles en el catálogo "Novedades" (Cinemeta los exige). */
export const catalogYears = () => {
  const now = new Date().getFullYear()
  return Array.from({ length: 40 }, (_, i) => String(now - i))
}

/**
 * Página de un catálogo de Cinemeta. `genre` es un género (top/imdbRating, opcional)
 * o un año (year, obligatorio). `skip` = elementos ya cargados.
 */
export async function getCatalog(
  type: MediaType,
  catalog: CatalogId,
  { genre, skip = 0 }: { genre?: string; skip?: number } = {},
): Promise<MetaPreview[]> {
  const extras = [genre ? `genre=${encodeURIComponent(genre)}` : '', skip ? `skip=${skip}` : '']
    .filter(Boolean)
    .join('&')
  const r = await getJson<{ metas?: MetaPreview[] }>(
    `${CINEMETA}/catalog/${type}/${catalog}${extras ? `/${extras}` : ''}.json`,
  )
  return (r.metas ?? []).map((m) => ({ ...m, type }))
}

export async function getMeta(type: MediaType, id: string): Promise<MetaDetail> {
  const r = await getJson<{ meta: MetaDetail }>(`${CINEMETA}/meta/${type}/${id}.json`)
  return { ...r.meta, type }
}

// ---------- Torrentio ----------

interface RawStream {
  name?: string
  title?: string
  description?: string
  infoHash?: string
  fileIdx?: number
  url?: string
  behaviorHints?: { filename?: string; bingeGroup?: string }
}

export interface TorrentResult {
  hash: string
  title: string
  filename?: string
  quality: string
  qualityRank: number
  seeders: number
  size: number
  sizeLabel: string
  source: string
  languages: string
  /** El addon indica que ya está cacheado en RD (solo si configuraste Torrentio con tu RD). */
  cachedHint: boolean
}

const QUALITY_RANK: [RegExp, string, number][] = [
  [/2160|4k|uhd/i, '4K', 4],
  [/1080/i, '1080p', 3],
  [/720/i, '720p', 2],
  [/480|576|sd\b|dvd/i, 'SD', 1],
]

function parseQuality(text: string): { quality: string; rank: number } {
  for (const [re, label, rank] of QUALITY_RANK) if (re.test(text)) return { quality: label, rank }
  return { quality: '?', rank: 0 }
}

function parseSize(text: string): { size: number; label: string } {
  const m = text.match(/💾\s*([\d.,]+)\s*([KMGT]B)/i) ?? text.match(/([\d.,]+)\s*([KMGT]B)\b/i)
  if (!m) return { size: 0, label: '' }
  const n = parseFloat(m[1].replace(',', '.'))
  const mult = { KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12 }[m[2].toUpperCase() as 'KB'] ?? 1
  return { size: n * mult, label: `${m[1]} ${m[2].toUpperCase()}` }
}

function hashFromUrl(url?: string): string | undefined {
  return url?.match(/\b([a-f0-9]{40})\b/i)?.[1]
}

export function normalizeAddonUrl(url: string) {
  return url.trim().replace(/\/manifest\.json$/, '').replace(/\/+$/, '')
}

export async function getStreams(
  baseUrl: string,
  type: MediaType,
  id: string, // tt123 o tt123:1:2
): Promise<TorrentResult[]> {
  const base = normalizeAddonUrl(baseUrl)
  const r = await getJson<{ streams?: RawStream[] }>(`${base}/stream/${type}/${id}.json`)
  const seen = new Set<string>()
  const out: TorrentResult[] = []
  for (const s of r.streams ?? []) {
    const hash = (s.infoHash ?? hashFromUrl(s.url))?.toLowerCase()
    if (!hash || seen.has(hash)) continue
    seen.add(hash)
    const text = s.title ?? s.description ?? ''
    const lines = text.split('\n')
    const meta = lines.find((l) => l.includes('👤') || l.includes('💾')) ?? ''
    const langLine = lines.find((l) => /\p{Regional_Indicator}/u.test(l) && l !== meta) ?? ''
    const titleLines = lines.filter((l) => l !== meta && l !== langLine)
    const { quality, rank } = parseQuality(`${s.name ?? ''} ${text}`)
    const { size, label } = parseSize(meta || text)
    out.push({
      hash,
      title: titleLines.join(' · ') || s.behaviorHints?.filename || hash,
      filename: s.behaviorHints?.filename,
      quality,
      qualityRank: rank,
      seeders: Number(meta.match(/👤\s*(\d+)/)?.[1] ?? 0),
      size,
      sizeLabel: label,
      source: meta.match(/⚙️\s*(.+)$/)?.[1]?.trim() ?? '',
      languages: langLine.trim(),
      cachedHint: /\[RD\+\]|⚡/.test(s.name ?? ''),
    })
  }
  return out
}

const normTitle = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

/**
 * Id de IMDb a partir del nombre original del torrent ("Título (2026) [1080p]…").
 * Solo acepta una coincidencia exacta de título y año; si hay dudas, no devuelve nada.
 */
export async function imdbFromOriginalName(original: string): Promise<string | null> {
  const m = original.match(/^(.+?)\s*\((\d{4})\)/)
  if (!m) return null
  const [, title, year] = m
  const found = await searchCatalog(title)
  const ids = new Set(
    found
      .filter((x) => normTitle(x.name) === normTitle(title) && (x.releaseInfo ?? '').startsWith(year))
      .map((x) => x.id.split(':')[0]),
  )
  return ids.size === 1 ? [...ids][0] : null
}

/**
 * Título de una biblioteca a partir del nombre del torrent. Solo acepta una coincidencia
 * exacta (título normalizado y año si el nombre lo trae) y única; si no, devuelve null.
 */
/** Distancia de edición entre dos textos (para títulos con una letra distinta, p. ej. Resurreccion / Resurrection). */
function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    prev = cur
  }
  return prev[b.length]
}

/** Mismo título salvo una letra en títulos largos; los cortos deben coincidir exactamente. */
function sameTitle(catalogName: string, wanted: string): boolean {
  const a = normTitle(catalogName)
  const b = normTitle(wanted)
  if (a === b) return true
  return b.length >= 12 && editDistance(a, b) <= 1
}

const VIDEO_EXT = /\.(mkv|mp4|avi|m4v|mov|ts|wmv)$/i
const EPISODE_PATH = /s\d{1,2}[ ._-]?e\d{1,3}|\b\d{1,2}x\d{2,3}\b|\bcap[ ._-]?\d{2,4}\b/i

/**
 * Identifica un torrent por nombre con coincidencia exacta. Si el nombre no basta,
 * prueba con los nombres de sus archivos de vídeo; si esos traen episodios, solo acepta series.
 */
export async function identifyTorrentName(name: string, files: string[] = []): Promise<MetaPreview | null> {
  const titleOf = (n: string) => {
    const clean = n.replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[._]+/g, ' ')
    return clean.split(/\b(?:19|20)\d{2}\b|\bS\d{1,2}(?:E\d+)?\b|\b\d{3,4}p\b|\bseason\b|\btemporada\b|\bcap[ ._-]?\d{3,4}\b|[[(]/i)[0].trim()
  }
  const year = name.replace(/[._]+/g, ' ').match(/\b((?:19|20)\d{2})\b/)?.[1]
  const hasEpisodes = files.some((f) => EPISODE_PATH.test(f))
  const names = [name, ...files.filter((f) => VIDEO_EXT.test(f)).map((f) => f.split('/').pop() ?? f)]
  const titles = [...new Set(names.map(titleOf).filter(Boolean))].slice(0, 3)
  for (const title of titles) {
    const found = await searchCatalog(title)
    const hits = new Map<string, MetaPreview>()
    for (const m of found) {
      if (!sameTitle(m.name, title)) continue
      if (year && !(m.releaseInfo ?? '').startsWith(year)) continue
      if (hasEpisodes && m.type !== 'series') continue
      hits.set(`${m.type}:${m.id}`, m)
    }
    if (hits.size === 1) {
      const hit = [...hits.values()][0]
      // La búsqueda de Cinemeta no trae la valoración: se completa con la ficha del título
      if (!hit.imdbRating) {
        const rating = await getMeta(hit.type, hit.id).then((d) => d.imdbRating).catch(() => undefined)
        if (rating) return { ...hit, imdbRating: rating }
      }
      return hit
    }
  }
  return null
}
