import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type FileSelection = 'videos' | 'all'
export type Player = 'browser' | 'vlc' | 'infuse' | 'outplayer' | 'mx' | 'nplayer'
export type LibrarySort = 'added' | 'name' | 'size'
export type LibraryFilter = 'all' | 'downloaded' | 'active' | 'error'
export type StreamSort = 'quality' | 'seeders' | 'size'

export interface CastRecord {
  hash: string
  imdbId: string
  title: string
  /** Claves guardadas en DMM (tt123 o tt123:S:E), para poder borrarlas. */
  keys: string[]
  stremioUrl: string
  at: string
  /** Tamaño en bytes (torrent al enviar, o el que devuelve DMM al sincronizar). */
  size?: number
  /** Nombre del archivo enviado (película o episodio único), para diferenciar casts. */
  file?: string
}

export const DEFAULT_TORRENTIO_URL = 'https://torrentio.strem.fun'

interface SettingsState {
  token: string | null
  /** Base URL de un addon de Stremio compatible (Torrentio por defecto). */
  torrentioUrl: string
  fileSelection: FileSelection
  /** Si tras añadir el torrent no está cacheado en RD, se borra automáticamente. */
  instantOnly: boolean
  player: Player
  librarySort: LibrarySort
  libraryFilter: LibraryFilter
  recentSearches: string[]
  /** Integración con DMM Cast (envía el token de RD a debridmediamanager.com). */
  castEnabled: boolean
  castHistory: CastRecord[]
  /** URL del proxy CORS de Real-Debrid (vacío = el de la build, o directo en localhost). */
  rdProxyUrl: string
  /** Filtro de calidad y orden de los torrents en la ficha (se recuerdan). */
  streamQuality: string | null
  streamSort: StreamSort
  /** Última vista de Explorar (tipo, listado y género), para volver a ella al entrar. */
  exploreTo: string
  /** Hashes con error en Real-Debrid (bloqueados por derechos de autor o que no se pueden procesar). */
  blockedHashes: string[]
  /** Ocultar en los resultados los torrents con error (blockedHashes). */
  hideBlocked: boolean

  setToken: (token: string | null) => void
  update: (patch: Partial<Omit<SettingsState, 'setToken' | 'update' | 'pushSearch' | 'logout' | 'addCast' | 'removeCast'>>) => void
  pushSearch: (q: string) => void
  addCast: (c: CastRecord) => void
  removeCast: (hash: string, imdbId: string) => void
  logout: () => void
}

export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      token: null,
      torrentioUrl: DEFAULT_TORRENTIO_URL,
      fileSelection: 'videos',
      instantOnly: false,
      player: 'browser',
      librarySort: 'added',
      libraryFilter: 'all',
      recentSearches: [],
      castEnabled: false,
      castHistory: [],
      rdProxyUrl: '',
      streamQuality: null,
      streamSort: 'quality',
      exploreTo: '/explore/movie/top',
      blockedHashes: [],
      hideBlocked: false,

      setToken: (token) => set({ token }),
      update: (patch) => set(patch),
      pushSearch: (q) =>
        set((s) => {
          const term = q.trim()
          if (!term) return s
          const rest = s.recentSearches.filter((x) => x.toLowerCase() !== term.toLowerCase())
          return { recentSearches: [term, ...rest].slice(0, 8) }
        }),
      addCast: (c) =>
        set((s) => ({
          castHistory: [c, ...s.castHistory.filter((x) => !(x.hash === c.hash && x.imdbId === c.imdbId))].slice(0, 200),
        })),
      removeCast: (hash, imdbId) =>
        set((s) => ({ castHistory: s.castHistory.filter((x) => !(x.hash === hash && x.imdbId === imdbId)) })),
      logout: () => set({ token: null, castHistory: [] }),
    }),
    { name: 'rdmm-settings', version: 1 },
  ),
)

/** Acceso no reactivo para la capa de API. */
export const getToken = () => useSettings.getState().token
