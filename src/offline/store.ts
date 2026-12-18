import { create } from 'zustand'
import { useSettings, type PendingOffline } from '../store/settings'
import DownloadWorker from './download.worker.ts?worker'
import type { StartMessage, WorkerIn, WorkerOut } from './download.worker'

/** Estado de las descargas sin terminar (solo en memoria; lo que permite reanudarlas está en los ajustes). */
export interface ActiveDownload {
  title: string
  received: number
  size: number
  error?: string
  /** En pausa: no hay nada descargando; se puede reanudar desde donde se quedó. */
  paused?: boolean
}

export const useOfflineProgress = create<{
  active: Record<string, ActiveDownload>
  set: (key: string, v: ActiveDownload | null) => void
}>()((set) => ({
  active: {},
  set: (key, v) =>
    set((s) => {
      const next = { ...s.active }
      if (v) next[key] = v
      else delete next[key]
      return { active: next }
    }),
}))

/** Nombre seguro para OPFS a partir de la clave del título. */
export const offlineFileName = (key: string) => key.replace(/[^a-zA-Z0-9_.-]/g, '_')

async function offlineDir(create: boolean) {
  const root = await navigator.storage.getDirectory()
  return root.getDirectoryHandle('offline', { create })
}

/** Workers de las descargas en curso, para poder pausarlas o cancelarlas. */
const workers = new Map<string, Worker>()

function setPending(key: string, job: PendingOffline | null) {
  const offlinePending = { ...useSettings.getState().offlinePending }
  if (job) offlinePending[key] = job
  else delete offlinePending[key]
  useSettings.getState().update({ offlinePending })
}

/**
 * Inicia una descarga en el worker. Con `resume` continúa desde lo que ya hay en disco
 * (`received` es solo lo que se muestra hasta que llega el primer progreso).
 */
export function startOfflineDownload(item: PendingOffline, resume = false, received = 0) {
  const progress = useOfflineProgress.getState()
  const state = (v: Partial<ActiveDownload>) => progress.set(item.key, { title: item.title, received: 0, size: item.size, ...v })
  let last = received
  setPending(item.key, { ...item, paused: false })
  state({ received })
  const worker = new DownloadWorker()
  workers.set(item.key, worker)
  // En pausa o con error: se recuerda para no reanudarla sola al volver a abrir la app
  const stopped = () => {
    if (useSettings.getState().offlinePending[item.key]) setPending(item.key, { ...item, paused: true })
  }
  const finish = () => {
    worker.terminate()
    workers.delete(item.key)
  }
  worker.onmessage = (e: MessageEvent<WorkerOut>) => {
    const m = e.data
    if (m.type === 'progress') {
      last = m.received
      state({ received: m.received })
    } else if (m.type === 'done') {
      progress.set(item.key, null)
      const { url: _url, paused: _paused, ...rest } = item
      const st = useSettings.getState()
      const offlinePending = { ...st.offlinePending }
      delete offlinePending[item.key]
      st.update({ offline: { ...st.offline, [item.key]: { ...rest, createdAt: Date.now() } }, offlinePending })
      finish()
    } else if (m.type === 'paused') {
      state({ received: m.received, paused: true })
      stopped()
      finish()
    } else {
      // Lo descargado se conserva: se puede reanudar desde ahí
      state({ received: m.received, error: m.message })
      stopped()
      finish()
    }
  }
  worker.onerror = () => {
    state({ received: last, error: 'Error en la descarga' })
    stopped()
    finish()
  }
  const start: StartMessage = { type: 'start', name: offlineFileName(item.key), url: item.url, size: item.size, resume }
  worker.postMessage(start)
}

/** Pausa una descarga en curso: lo ya descargado se queda en disco. */
export function pauseOfflineDownload(key: string) {
  const pause: WorkerIn = { type: 'pause' }
  workers.get(key)?.postMessage(pause)
}

/** Reanuda una descarga en pausa o que falló, desde donde se quedó. */
export function resumeOfflineDownload(key: string) {
  const job = useSettings.getState().offlinePending[key]
  if (!job || workers.has(key)) return
  startOfflineDownload(job, true, useOfflineProgress.getState().active[key]?.received ?? 0)
}

/**
 * Al abrir la app: las descargas que estaban en curso continúan desde lo que ya hay en disco;
 * las que estaban en pausa o con error siguen paradas hasta que se pulse en ellas.
 */
export async function restorePendingDownloads() {
  const pending = Object.values(useSettings.getState().offlinePending ?? {})
  if (!pending.length || !navigator.storage?.getDirectory) return
  for (const job of pending) {
    if (workers.has(job.key)) continue
    let received = 0
    try {
      const dir = await offlineDir(false)
      received = (await (await dir.getFileHandle(offlineFileName(job.key))).getFile()).size
    } catch {
      /* aún no había nada en disco */
    }
    received = Math.min(received, job.size)
    if (job.paused) useOfflineProgress.getState().set(job.key, { title: job.title, received, size: job.size, paused: true })
    else startOfflineDownload(job, true, received)
  }
}

/** Cancela una descarga sin terminar (el archivo a medias se borra). */
export async function cancelOfflineDownload(key: string) {
  workers.get(key)?.terminate()
  workers.delete(key)
  useOfflineProgress.getState().set(key, null)
  setPending(key, null)
  await removeOffline(key)
}

/** El archivo guardado en OPFS, como File (para reproducirlo con libmedia). */
export async function offlineFile(key: string): Promise<File> {
  const dir = await offlineDir(false)
  const fh = await dir.getFileHandle(offlineFileName(key))
  return fh.getFile()
}

/** Borra el archivo de OPFS y lo quita de la lista. */
export async function removeOffline(key: string) {
  try {
    const dir = await offlineDir(false)
    await dir.removeEntry(offlineFileName(key))
  } catch {
    /* ya no estaba en disco */
  }
  const offline = { ...useSettings.getState().offline }
  delete offline[key]
  useSettings.getState().update({ offline })
}

/** Espacio libre estimado (bytes), o null si el navegador no lo informa. */
export async function freeBytes(): Promise<number | null> {
  const est = await navigator.storage?.estimate?.()
  if (!est || est.quota === undefined || est.usage === undefined) return null
  return est.quota - est.usage
}
