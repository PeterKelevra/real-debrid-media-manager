import { create } from 'zustand'
import { useSettings, type OfflineItem } from '../store/settings'
import DownloadWorker from './download.worker.ts?worker'
import type { ImportMessage, StartMessage, WorkerOut } from './download.worker'

/** Progreso de las descargas en curso (solo en memoria). */
export interface ActiveDownload {
  title: string
  received: number
  size: number
  error?: string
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

/** Workers de las descargas en curso, para poder cancelarlas. */
const workers = new Map<string, Worker>()

/** Inicia una descarga en el worker. */
export function startOfflineDownload(item: Omit<OfflineItem, 'createdAt'> & { url: string }) {
  const progress = useOfflineProgress.getState()
  progress.set(item.key, { title: item.title, received: 0, size: item.size })
  const worker = new DownloadWorker()
  workers.set(item.key, worker)
  const finish = () => {
    worker.terminate()
    workers.delete(item.key)
  }
  worker.onmessage = (e: MessageEvent<WorkerOut>) => {
    const m = e.data
    if (m.type === 'progress') {
      progress.set(item.key, { title: item.title, received: m.received, size: item.size })
    } else if (m.type === 'done') {
      progress.set(item.key, null)
      useSettings.getState().update({
        offline: { ...useSettings.getState().offline, [item.key]: { ...stripUrl(item), createdAt: Date.now() } },
      })
      finish()
    } else {
      progress.set(item.key, { title: item.title, received: 0, size: item.size, error: m.message })
      finish()
    }
  }
  worker.onerror = () => {
    progress.set(item.key, { title: item.title, received: 0, size: item.size, error: 'Error en la descarga' })
    finish()
  }
  const start: StartMessage = { type: 'start', name: offlineFileName(item.key), url: item.url, size: item.size }
  worker.postMessage(start)
}

/**
 * Importa un archivo elegido por el usuario (p. ej. desde Archivos) y lo guarda en la app.
 * El original no se toca: sigue donde estaba.
 */
export function importOfflineFile(file: File) {
  const key = `local:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
  const title = file.name.replace(/\.[a-z0-9]{2,4}$/i, '')
  const progress = useOfflineProgress.getState()
  progress.set(key, { title, received: 0, size: file.size })
  const worker = new DownloadWorker()
  workers.set(key, worker)
  const finish = () => {
    worker.terminate()
    workers.delete(key)
  }
  worker.onmessage = (e: MessageEvent<WorkerOut>) => {
    const m = e.data
    if (m.type === 'progress') {
      progress.set(key, { title, received: m.received, size: file.size })
    } else if (m.type === 'done') {
      progress.set(key, null)
      useSettings.getState().update({
        offline: {
          ...useSettings.getState().offline,
          [key]: { key, filename: file.name, title, size: file.size, createdAt: Date.now() },
        },
      })
      finish()
    } else {
      progress.set(key, { title, received: 0, size: file.size, error: m.message })
      finish()
    }
  }
  worker.onerror = () => {
    progress.set(key, { title, received: 0, size: file.size, error: 'Error al importar' })
    finish()
  }
  const msg: ImportMessage = { type: 'import', name: offlineFileName(key), file }
  worker.postMessage(msg)
}

/** Cancela una descarga en curso (el archivo a medias se borra). */
export async function cancelOfflineDownload(key: string) {
  workers.get(key)?.terminate()
  workers.delete(key)
  useOfflineProgress.getState().set(key, null)
  await removeOffline(key)
}

function stripUrl(item: Omit<OfflineItem, 'createdAt'> & { url: string }): Omit<OfflineItem, 'createdAt'> {
  const { url: _url, ...rest } = item
  return rest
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
