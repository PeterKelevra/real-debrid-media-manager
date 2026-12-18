import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { rd, magnetFromHash, type RdTorrent, type RdTorrentInfo } from '../api/realdebrid'
import { getCatalog, getMeta, searchCatalog, type CatalogId, type MediaType } from '../api/catalog'
import { fetchAllStreams, getMediafusionId } from '../api/sources'
import { deleteCast } from '../api/dmmcast'
import { useSettings } from '../store/settings'
import { toast } from '../store/toast'
import { isActiveStatus, pickFiles, sleep } from '../lib/utils'

export const qk = {
  user: ['rd', 'user'] as const,
  torrents: ['rd', 'torrents'] as const,
  torrent: (id: string) => ['rd', 'torrent', id] as const,
  downloads: ['rd', 'downloads'] as const,
  search: (q: string) => ['catalog', 'search', q] as const,
  catalog: (type: MediaType, catalog: CatalogId, genre?: string) => ['catalog', 'list', type, catalog, genre ?? ''] as const,
  meta: (type: MediaType, id: string) => ['catalog', 'meta', type, id] as const,
  streams: (base: string, type: MediaType, id: string) => ['streams', base, type, id] as const,
}

// ---------- Queries ----------

export const useUser = () => useQuery({ queryKey: qk.user, queryFn: () => rd.user(), staleTime: 5 * 60_000 })

/** Quita del historial de Cast los envíos cuyo torrent ya no está en Real-Debrid (solo con una lista cargada). */
function pruneCastHistory(list: RdTorrent[]) {
  const st = useSettings.getState()
  const hashes = new Set(list.map((t) => t.hash.toLowerCase()))
  const kept = st.castHistory.filter((c) => hashes.has(c.hash.toLowerCase()))
  if (kept.length !== st.castHistory.length) st.update({ castHistory: kept })
}

export const useTorrents = () =>
  useQuery({
    queryKey: qk.torrents,
    queryFn: async () => {
      const list = await rd.torrents()
      pruneCastHistory(list)
      return list
    },
    staleTime: 30_000,
    // Refresco automático mientras haya algo descargándose
    refetchInterval: (q) => (q.state.data?.some((t) => isActiveStatus(t.status)) ? 5_000 : false),
  })

export const useTorrentInfo = (id: string) =>
  useQuery({
    queryKey: qk.torrent(id),
    queryFn: () => rd.torrentInfo(id),
    enabled: !!id,
    refetchInterval: (q) => {
      const s = q.state.data?.status
      return s && s !== 'downloaded' && statusIsLive(s) ? 3_000 : false
    },
  })

const statusIsLive = (s: RdTorrent['status']) => isActiveStatus(s) || s === 'waiting_files_selection'

export const useDownloads = () => useQuery({ queryKey: qk.downloads, queryFn: rd.downloads, staleTime: 30_000 })

export const useCatalogSearch = (q: string) =>
  useQuery({
    queryKey: qk.search(q.trim().toLowerCase()),
    queryFn: () => searchCatalog(q),
    enabled: q.trim().length >= 2,
    staleTime: 10 * 60_000,
  })

/** Catálogo completo con paginación infinita. */
export const useCatalogInfinite = (type: MediaType, catalog: CatalogId, genre?: string) =>
  useInfiniteQuery({
    queryKey: [...qk.catalog(type, catalog, genre), 'all'],
    queryFn: ({ pageParam }) => getCatalog(type, catalog, { genre, skip: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => (last.length ? pages.reduce((n, p) => n + p.length, 0) : undefined),
    staleTime: 60 * 60_000,
  })

export const useMeta = (type: MediaType, id: string) =>
  useQuery({ queryKey: qk.meta(type, id), queryFn: () => getMeta(type, id), staleTime: 60 * 60_000 })

export const useStreams = (type: MediaType, id: string | null) => {
  const token = useSettings((s) => s.token)
  return useQuery({
    queryKey: qk.streams('all', type, id ?? ''),
    queryFn: async () => {
      let mediafusionId = useSettings.getState().mediafusionId
      if (!mediafusionId) {
        try {
          mediafusionId = await getMediafusionId()
          useSettings.getState().update({ mediafusionId })
        } catch {
          mediafusionId = ''
        }
      }
      return fetchAllStreams(type, id!, { token, mediafusionId: mediafusionId || null })
    },
    enabled: !!id,
    staleTime: 15 * 60_000,
    // Sin reintentos automáticos: con los buscadores caídos se triplicaría la espera (hay botón Reintentar)
    retry: false,
  })
}

/** Set de hashes presentes en la biblioteca, para marcar resultados. */
export function useLibraryHashes() {
  const { data } = useTorrents()
  const map = new Map<string, RdTorrent>()
  for (const t of data ?? []) map.set(t.hash.toLowerCase(), t)
  return map
}

// ---------- Lógica de añadir ----------

async function waitForFiles(id: string): Promise<RdTorrentInfo> {
  let info = await rd.torrentInfo(id)
  for (let i = 0; i < 20 && info.status === 'magnet_conversion'; i++) {
    await sleep(1000)
    info = await rd.torrentInfo(id)
  }
  return info
}

async function settle(id: string): Promise<RdTorrentInfo> {
  let info = await rd.torrentInfo(id)
  for (let i = 0; i < 4 && info.status !== 'downloaded' && isActiveStatus(info.status); i++) {
    await sleep(1000)
    info = await rd.torrentInfo(id)
  }
  return info
}

interface AddOptions {
  /** Si se indica, solo se selecciona el archivo cuyo nombre coincida (episodio de un pack). */
  onlyFilename?: string
  fileIds?: number[]
}

export async function addAndSelect(magnet: string, opts: AddOptions = {}): Promise<RdTorrentInfo> {
  const { fileSelection, instantOnly } = useSettings.getState()
  const { id } = await rd.addMagnet(magnet)
  const info = await waitForFiles(id)

  if (info.status === 'waiting_files_selection') {
    let files: number[] | 'all' = pickFiles(info.files, fileSelection)
    if (opts.fileIds?.length) files = opts.fileIds
    else if (opts.onlyFilename) {
      const target = opts.onlyFilename.toLowerCase()
      const match = info.files.find((f) => f.path.toLowerCase().endsWith(target))
      if (match) files = [match.id]
    }
    await rd.selectFiles(id, files)
  }

  const final = await settle(id)
  if (instantOnly && final.status !== 'downloaded') {
    await rd.deleteTorrent(id).catch(() => undefined)
    throw new Error('No está en la caché de Real-Debrid (borrado)')
  }
  return final
}

function invalidateLibrary(qc: QueryClient) {
  return qc.invalidateQueries({ queryKey: qk.torrents })
}

export function useAddHash() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (v: { hash: string; name?: string; onlyFilename?: string }) => {
      const existing = qc.getQueryData<RdTorrent[]>(qk.torrents)?.find((t) => t.hash.toLowerCase() === v.hash)
      if (existing && !v.onlyFilename) return { info: existing, existed: true }
      const info = await addAndSelect(magnetFromHash(v.hash, v.name), { onlyFilename: v.onlyFilename })
      return { info, existed: false }
    },
    onSuccess: ({ info, existed }) => {
      if (existed) toast.info('Ya estaba en tu biblioteca')
      else if (info.status === 'downloaded') toast.success('¡Disponible al instante! ⚡')
      else toast.info('Añadido. Real-Debrid lo está descargando')
      qc.setQueryData(qk.torrent(info.id), info)
      return invalidateLibrary(qc)
    },
    onError: (e) => toast.error((e as Error).message),
  })
}

/** Quita de DMM Cast y del historial local los envíos de ese hash (si los hay). Best effort. */
async function uncastHash(hash: string) {
  const key = hash.toLowerCase()
  for (const c of useSettings.getState().castHistory.filter((x) => x.hash === key)) {
    try {
      for (const k of c.keys) await deleteCast(k, c.hash)
    } catch {
      /* si DMM no responde, igualmente se quita de la lista local */
    }
    useSettings.getState().removeCast(c.hash, c.imdbId)
  }
}

export function useDeleteTorrents() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (ids: string[]) => {
      const list = qc.getQueryData<RdTorrent[]>(qk.torrents) ?? []
      for (const id of ids) {
        const hash = list.find((t) => t.id === id)?.hash
        if (hash) await uncastHash(hash)
        await rd.deleteTorrent(id)
      }
      return ids
    },
    onMutate: async (ids) => {
      await qc.cancelQueries({ queryKey: qk.torrents })
      const prev = qc.getQueryData<RdTorrent[]>(qk.torrents)
      qc.setQueryData<RdTorrent[]>(qk.torrents, (old) => old?.filter((t) => !ids.includes(t.id)))
      return { prev }
    },
    onError: (e, _ids, ctx) => {
      if (ctx?.prev) qc.setQueryData(qk.torrents, ctx.prev)
      toast.error((e as Error).message)
    },
    onSuccess: (ids) => {
      // Quita las cachés de esos torrents: si no, la reproducción reutiliza un id que ya no existe
      for (const id of ids) qc.removeQueries({ queryKey: qk.torrent(id) })
      qc.removeQueries({ queryKey: ['play'] })
      toast.success(ids.length === 1 ? 'Torrent eliminado' : `${ids.length} torrents eliminados`)
    },
    onSettled: () => invalidateLibrary(qc),
  })
}

/** Vuelve a añadir el torrent (opcionalmente con otra selección) y borra el antiguo. */
export function useReinsert() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ info, fileIds }: { info: RdTorrentInfo; fileIds?: number[] }) => {
      if (info.status === 'waiting_files_selection' && fileIds?.length) {
        await rd.selectFiles(info.id, fileIds)
        return await rd.torrentInfo(info.id)
      }
      const ids = fileIds ?? info.files.filter((f) => f.selected).map((f) => f.id)
      const next = await addAndSelect(magnetFromHash(info.hash, info.filename), { fileIds: ids })
      await rd.deleteTorrent(info.id)
      return next
    },
    onSuccess: (next) => {
      qc.setQueryData(qk.torrent(next.id), next)
      toast.success(next.status === 'downloaded' ? 'Reinsertado y listo ⚡' : 'Reinsertado')
      return invalidateLibrary(qc)
    },
    onError: (e) => toast.error((e as Error).message),
  })
}

export function useUnrestrict() {
  return useMutation({
    mutationFn: (link: string) => rd.unrestrict(link),
    onError: (e) => toast.error((e as Error).message),
  })
}

export function useDeleteDownload() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: rd.deleteDownload,
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.downloads }),
    onError: (e) => toast.error((e as Error).message),
  })
}

/** Vacía el historial de enlaces (/downloads) borrando uno a uno. */
export function useClearDownloads() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (ids: string[]) => {
      let done = 0
      for (const id of ids) {
        await rd.deleteDownload(id)
        done++
      }
      return done
    },
    onSuccess: (n) => toast.success(`${n} enlaces borrados del historial`),
    onError: (e) => toast.error((e as Error).message),
    onSettled: () => qc.invalidateQueries({ queryKey: qk.downloads }),
  })
}
