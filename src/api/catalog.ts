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

export async function getTopCatalog(type: MediaType): Promise<MetaPreview[]> {
  const r = await getJson<{ metas?: MetaPreview[] }>(`${CINEMETA}/catalog/${type}/top.json`)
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
    const titleLines = lines.filter((l) => l !== meta && !/^[\p{Regional_Indicator}\s/]+$/u.test(l))
    const langLine = lines.find((l) => /\p{Regional_Indicator}/u.test(l) && l !== meta) ?? ''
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
