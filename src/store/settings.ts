import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type FileSelection = 'videos' | 'all'
export type Player = 'browser' | 'vlc' | 'infuse' | 'outplayer' | 'mx' | 'nplayer'
export type LibrarySort = 'added' | 'name' | 'size'
export type LibraryFilter = 'all' | 'downloaded' | 'active' | 'error'
export type StreamSort = 'quality' | 'seeders' | 'size'
export type LibraryMetaSort = 'name' | 'year' | 'rating'

/** Título descargado para ver sin conexión. */
export interface OfflineItem {
  /** Clave del título (imdb:tt123). */
  key: string
  /** Nombre del archivo original (con extensión, para libmedia). */
  filename: string
  /** Título a mostrar. */
  title: string
  /** Tamaño en bytes. */
  size: number
  /** Carátula, si se conoce. */
  poster?: string
  createdAt: number
}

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

interface SettingsState {
  token: string | null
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
  /** Id de configuración de MediaFusion (se obtiene una vez). */
  mediafusionId: string
  /** Último idioma de subtítulos elegido (código de OpenSubtitles, p. ej. spa). */
  subtitleLang: string
  /** Pista concreta elegida en el reproductor libmedia (clave de la pista, o 'none'). */
  subtitleKey: string
  /** Punto donde se dejó cada archivo (clave nombre|tamaño → milisegundos). */
  playProgress: Record<string, number>
  /** Títulos descargados para verlos sin conexión (clave → datos). */
  offline: Record<string, OfflineItem>
  /** Orden de la biblioteca de carátulas. */
  libraryMetaSort: LibraryMetaSort
  /** Tipo compartido por Biblioteca y Explorar (películas o series). */
  mediaType: 'movie' | 'series'
  /** Último texto de búsqueda en la biblioteca de carátulas. */
  libraryMetaQuery: string
  /** Asociaciones manuales hash -> título (para torrents sin identificar). */
  libraryMap: Record<string, { id: string; type: 'movie' | 'series'; label?: string }>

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
      mediafusionId: '',
      subtitleLang: '',
      subtitleKey: '',
      playProgress: {},
      offline: {},
      libraryMetaSort: 'name',
      mediaType: 'movie',
      libraryMetaQuery: '',
      libraryMap: {},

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
    {
      name: 'rdmm-settings',
      version: 2,
    },
  ),
)

/** Acceso no reactivo para la capa de API. */
export const getToken = () => useSettings.getState().token
