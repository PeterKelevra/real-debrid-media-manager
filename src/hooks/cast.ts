import { useMutation, useQueryClient } from '@tanstack/react-query'
import { castLibraryTorrent, deleteCast, guessCastKeys, listDmmCasts } from '../api/dmmcast'
import { rd, type RdTorrent, type RdTorrentInfo } from '../api/realdebrid'
import { useSettings, type CastRecord } from '../store/settings'
import { toast } from '../store/toast'
import { addAndSelect, qk } from './rd'

export type CastOutcome =
  | { kind: 'done'; record: CastRecord }
  | { kind: 'need_imdb'; info: RdTorrentInfo }

async function castInfo(info: RdTorrentInfo, imdbId?: string, title?: string): Promise<CastOutcome> {
  if (info.status !== 'downloaded')
    throw new Error('Real-Debrid aún lo está descargando. Envíalo a DMM Cast cuando esté listo.')
  const res = await castLibraryTorrent(info.id, info.hash, imdbId)
  if (res.status === 'need_imdb_id') return { kind: 'need_imdb', info }
  // DMM puede devolver el id como tt123:temporada:episodio: el registro usa el id base
  const [baseId, sNum, eNum] = res.imdbId.split(':')
  const season = res.season ?? sNum
  const episode = res.episode ?? eNum
  const paths = info.files.filter((f) => f.selected).map((f) => f.path)
  const onlyFile = paths.length === 1 ? paths[0].split('/').pop() : undefined
  const record: CastRecord = {
    hash: info.hash.toLowerCase(),
    imdbId: baseId,
    title: title ?? info.filename,
    // Claves por episodio según los archivos (un pack tiene varios); sin SxxExx queda solo el id de la película
    keys: guessCastKeys(baseId, paths, { season, episode }),
    stremioUrl: res.redirectUrl,
    at: new Date().toISOString(),
    size: info.bytes,
    file: onlyFile,
  }
  // Si este torrent se envió antes con otro id de IMDb, el envío antiguo se borra (DMM y aquí)
  const st = useSettings.getState()
  for (const old of st.castHistory.filter((c) => c.hash === record.hash && c.imdbId !== record.imdbId)) {
    for (const key of old.keys) await deleteCast(key, old.hash).catch(() => undefined)
    st.removeCast(old.hash, old.imdbId)
  }
  st.addCast(record)
  return { kind: 'done', record }
}

function onCastSuccess(out: CastOutcome) {
  if (out.kind === 'done') toast.success('Enviado a DMM Cast. Ya aparece en Stremio ✨')
}

/** Castea un torrent de la biblioteca (opcionalmente con un IMDb id elegido por el usuario). */
export function useCastTorrent() {
  return useMutation({
    mutationFn: async (v: { id: string; imdbId?: string; title?: string }) => {
      const info = await rd.torrentInfo(v.id)
      return castInfo(info, v.imdbId, v.title)
    },
    onSuccess: onCastSuccess,
    onError: (e) => toast.error((e as Error).message),
  })
}

/** Desde un resultado de búsqueda: lo añade a RD si hace falta y lo castea con el IMDb id de la ficha. */
export function useCastHash() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (v: { hash: string; imdbId: string; title: string; name?: string; onlyFilename?: string }) => {
      const existing = qc.getQueryData<RdTorrent[]>(qk.torrents)?.find((t) => t.hash.toLowerCase() === v.hash)
      const info =
        existing && !v.onlyFilename
          ? await rd.torrentInfo(existing.id)
          : await addAndSelect(`magnet:?xt=urn:btih:${v.hash}`, { onlyFilename: v.onlyFilename })
      qc.invalidateQueries({ queryKey: qk.torrents })
      return castInfo(info, v.imdbId, v.title)
    },
    onSuccess: onCastSuccess,
    onError: (e) => toast.error((e as Error).message),
  })
}

export function useUncast() {
  return useMutation({
    mutationFn: async (c: CastRecord) => {
      let any = false
      for (const key of c.keys) any = (await deleteCast(key, c.hash)) || any
      useSettings.getState().removeCast(c.hash, c.imdbId)
      return any
    },
    onSuccess: (any) => toast.success(any ? 'Quitado de DMM Cast' : 'Quitado de la lista (no estaba en DMM)'),
    onError: (e) => toast.error((e as Error).message),
  })
}

/**
 * Sincroniza el historial local con DMM: DMM pasa a ser la fuente de verdad, así que
 * lo que no esté en su lista se quita de aquí. Se conservan título y fecha conocidos.
 */
export async function syncCastsFromDmm(): Promise<number> {
  const links = await listDmmCasts()
  const local = useSettings.getState().castHistory
  const groups = new Map<string, CastRecord>()
  for (const l of links) {
    const hash = l.hash.toLowerCase()
    const imdbId = l.imdbId.split(':')[0]
    const id = `${hash}|${imdbId}`
    const prev = local.find((c) => c.hash === hash && c.imdbId === imdbId)
    // DMM no devuelve un enlace de Stremio: solo conservamos el que ya tuviéramos.
    // `size` viene en MB y `url` es el nombre del archivo.
    const rec = groups.get(id) ?? {
      hash,
      imdbId,
      title: prev?.title ?? imdbId,
      keys: [],
      stremioUrl: prev?.stremioUrl ?? '',
      at: prev?.at ?? l.updatedAt ?? new Date().toISOString(),
      size: prev?.size ?? (l.size ? l.size * 1024 * 1024 : undefined),
      file: prev?.file ?? l.url.replace(/^\//, ''),
    }
    if (!rec.keys.includes(l.imdbId)) rec.keys.push(l.imdbId)
    groups.set(id, rec)
  }
  // Con varios episodios, un solo nombre de archivo no identifica el cast
  for (const rec of groups.values()) if (rec.keys.length > 1) rec.file = undefined
  const next = [...groups.values()]
  useSettings.getState().update({ castHistory: next })
  return next.length
}

/** Sincronización manual desde Cuenta. */
export function useSyncCasts() {
  return useMutation({
    mutationFn: syncCastsFromDmm,
    onSuccess: (n) => toast.success(n ? `${n} enlaces sincronizados con DMM` : 'No tienes nada en DMM Cast'),
    onError: (e) => toast.error((e as Error).message),
  })
}

let autoSynced = false
/** Al abrir la app: sincroniza en silencio si hay sesión y DMM Cast está activado (una vez por carga). */
export function autoSyncCasts() {
  const st = useSettings.getState()
  if (autoSynced || !st.token || !st.castEnabled) return
  autoSynced = true
  syncCastsFromDmm().catch((e) => console.warn('Sincronización con DMM:', (e as Error).message))
}
