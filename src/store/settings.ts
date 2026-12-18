import { create } from 'zustand'
import { persist, type PersistStorage, type StorageValue } from 'zustand/middleware'
import { idb } from './idb'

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

/** Descarga sin conexión empezada y no terminada: lo necesario para reanudarla (también tras cerrar la app). */
export type PendingOffline = Omit<OfflineItem, 'createdAt'> & {
  /** Enlace del que se descarga (el proxy /stream). */
  url: string
  /** Parada (en pausa o con error): al abrir la app no se reanuda sola. */
  paused?: boolean
}

/** Archivo a medio ver, para retomarlo desde "Seguir viendo". */
export interface WatchItem {
  /** Ruta de reproducción (/play/…) con la que se abrió. */
  to: string
  /** Torrent y archivo, para buscar su título y carátula. */
  hash: string
  fileId?: number
  /** Id para subtítulos con el que se abrió (tt123 o tt123:temporada:episodio), si se conocía. */
  imdb?: string
  /** Nombre del archivo. */
  name: string
  /** Punto donde se dejó y duración total (milisegundos). */
  ms: number
  total: number
  /** Última vez que se vio. */
  at: number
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
  /** Último idioma de audio elegido en el reproductor libmedia (código del archivo, p. ej. spa). */
  audioLang: string
  /** Pista concreta elegida en el reproductor libmedia (clave de la pista, o 'none'). */
  subtitleKey: string
  /** Punto donde se dejó cada archivo (clave nombre|tamaño → milisegundos). */
  playProgress: Record<string, number>
  /** Archivos a medio ver, con la misma clave que playProgress (se quitan al terminarlos). */
  watching: Record<string, WatchItem>
  /** Títulos descargados para verlos sin conexión (clave → datos). */
  offline: Record<string, OfflineItem>
  /** Descargas sin terminar (en curso, en pausa o con error), para poder reanudarlas. */
  offlinePending: Record<string, PendingOffline>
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

/** Ajustes en IndexedDB como objetos (sin convertir a texto). Migra lo que hubiera en localStorage. */
const idbSettingsStorage: PersistStorage<SettingsState> = {
  getItem: async (name) => {
    const saved = await idb.get<StorageValue<SettingsState> | string>(name)
    if (typeof saved === 'string') {
      // Versión anterior: se guardó como texto JSON. Se convierte a objeto y se reescribe.
      const value = JSON.parse(saved) as StorageValue<SettingsState>
      await idb.set(name, value)
      return value
    }
    if (saved !== undefined) return saved
    const legacy = localStorage.getItem(name)
    if (legacy === null) return null
    const value = JSON.parse(legacy) as StorageValue<SettingsState>
    await idb.set(name, value)
    localStorage.removeItem(name)
    return value
  },
  // El estado incluye funciones (acciones) que IndexedDB no puede clonar: se guardan solo los datos, como objeto
  setItem: (name, value) => idb.set(name, JSON.parse(JSON.stringify(value)) as StorageValue<SettingsState>),
  removeItem: (name) => idb.del(name),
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
      audioLang: '',
      playProgress: {},
      watching: {},
      offline: {},
      offlinePending: {},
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
      storage: idbSettingsStorage,
    },
  ),
)

/** Acceso no reactivo para la capa de API. */
export const getToken = () => useSettings.getState().token
