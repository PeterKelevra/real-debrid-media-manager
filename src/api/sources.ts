/**
 * Fuentes de streams como DMM (debridmediamanager.com): Torrentio y Peerflix con tu
 * clave de RD en la URL, y MediaFusion con su configuración cifrada. Se consultan en
 * paralelo, se deduplican por hash y se marca "en caché" si cualquiera lo indica.
 */
import { getStreams, type MediaType, type TorrentResult } from './catalog'

const TORRENTIO = 'https://torrentio.strem.fun'
const MEDIAFUSION = 'https://mediafusion.elfhosted.com'
const PEERFLIX = 'https://addon.peerflix.mov'

/** Configuración de MediaFusion copiada de debridmediamanager.com (sin clave de RD). */
const MEDIAFUSION_CONFIG = {
  "streaming_provider": null,
  "selected_catalogs": [],
  "selected_resolutions": [
    "4k",
    "2160p",
    "1440p",
    "1080p",
    "720p",
    "576p",
    "480p",
    "360p",
    "240p",
    null
  ],
  "enable_catalogs": true,
  "enable_imdb_metadata": false,
  "max_size": "inf",
  "max_streams_per_resolution": 10,
  "torrent_sorting_priority": [
    {
      "key": "language",
      "direction": "desc"
    },
    {
      "key": "cached",
      "direction": "desc"
    },
    {
      "key": "resolution",
      "direction": "desc"
    },
    {
      "key": "quality",
      "direction": "desc"
    },
    {
      "key": "size",
      "direction": "desc"
    },
    {
      "key": "seeders",
      "direction": "desc"
    },
    {
      "key": "created_at",
      "direction": "desc"
    }
  ],
  "show_full_torrent_name": true,
  "show_language_country_flag": false,
  "nudity_filter": [
    "Disable"
  ],
  "certification_filter": [
    "Disable"
  ],
  "language_sorting": [
    "English",
    "Tamil",
    "Hindi",
    "Malayalam",
    "Kannada",
    "Telugu",
    "Chinese",
    "Russian",
    "Arabic",
    "Japanese",
    "Korean",
    "Taiwanese",
    "Latino",
    "French",
    "Spanish",
    "Portuguese",
    "Italian",
    "German",
    "Ukrainian",
    "Polish",
    "Czech",
    "Thai",
    "Indonesian",
    "Vietnamese",
    "Dutch",
    "Bengali",
    "Turkish",
    "Greek",
    "Swedish",
    "Romanian",
    "Hungarian",
    "Finnish",
    "Norwegian",
    "Danish",
    "Hebrew",
    "Lithuanian",
    "Punjabi",
    "Marathi",
    "Gujarati",
    "Bhojpuri",
    "Nepali",
    "Urdu",
    "Tagalog",
    "Filipino",
    "Malay",
    "Mongolian",
    "Armenian",
    "Georgian",
    null
  ],
  "quality_filter": [
    "BluRay/UHD",
    "WEB/HD",
    "DVD/TV/SAT",
    "CAM/Screener",
    "Unknown"
  ],
  "api_password": null,
  "mediaflow_config": null,
  "rpdb_config": null,
  "live_search_streams": false,
  "contribution_streams": false,
  "mdblist_config": null
}

/** Obtiene el id de configuración de MediaFusion (se reutiliza una vez obtenido). */
export async function getMediafusionId(): Promise<string> {
  const res = await fetch(`${MEDIAFUSION}/encrypt-user-data`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(MEDIAFUSION_CONFIG),
  })
  if (!res.ok) throw new Error(`MediaFusion ${res.status}`)
  const json = (await res.json()) as { encrypted_str?: string }
  if (!json.encrypted_str) throw new Error('MediaFusion sin id')
  return json.encrypted_str
}

/** Títulos de release que Real-Debrid suele bloquear (regla de DMM: WEB-DL, rips web/bd/hd/dvd, hdtv…). */
const RD_BLOCKED_NAME = [/WEB-DL|WEB\.(?:x264|H264)/, /(?:web|bd|hd|dvd)rip|bluray\.x264|p\.bluray\.dts|hdtv\.(?:x264|xvid)/i]
export const isRdBlockedName = (title: string) => RD_BLOCKED_NAME.some((re) => re.test(title))

/** Consulta todas las fuentes y devuelve los resultados unidos (sin duplicados por hash). */
export async function fetchAllStreams(
  type: MediaType,
  id: string,
  opts: { token: string | null; mediafusionId: string | null },
): Promise<TorrentResult[]> {
  const sources: Promise<TorrentResult[]>[] = []
  if (opts.token) {
    sources.push(getStreams(`${TORRENTIO}/realdebrid=${opts.token}`, type, id))
    sources.push(getStreams(`${PEERFLIX}/realdebrid=${opts.token}`, type, id))
  }
  if (opts.mediafusionId) sources.push(getStreams(`${MEDIAFUSION}/${opts.mediafusionId}`, type, id))
  if (sources.length === 0) throw new Error('Falta el token de Real-Debrid')

  const settled = await Promise.allSettled(sources)
  const ok = settled.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []))
  if (ok.length === 0) {
    const first = settled.find((r): r is PromiseRejectedResult => r.status === 'rejected')
    throw first?.reason ?? new Error('Sin resultados')
  }

  const byHash = new Map<string, TorrentResult>()
  for (const list of ok) {
    for (const r of list) {
      const prev = byHash.get(r.hash)
      if (!prev) byHash.set(r.hash, { ...r })
      else prev.cachedHint = prev.cachedHint || r.cachedHint
    }
  }
  return [...byHash.values()]
}
