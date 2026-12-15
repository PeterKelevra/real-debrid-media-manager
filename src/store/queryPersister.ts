import type { PersistedClient, Persister } from '@tanstack/react-query-persist-client'
import { idb } from './idb'

const KEY = 'rdmm-cache'
let timer: number | undefined
let pending: PersistedClient | undefined

/** Persistencia de la caché de React Query en IndexedDB (escritura agrupada cada segundo). */
export const idbQueryPersister: Persister = {
  persistClient: (client) => {
    pending = client
    window.clearTimeout(timer)
    timer = window.setTimeout(() => {
      if (pending) void idb.set(KEY, pending)
      pending = undefined
    }, 1000)
  },
  restoreClient: async () => {
    const saved = await idb.get<PersistedClient>(KEY)
    if (saved !== undefined) return saved
    // Migración: la caché que hubiera en localStorage (guardada como JSON)
    const legacy = localStorage.getItem(KEY)
    if (legacy) {
      localStorage.removeItem(KEY)
      const client = JSON.parse(legacy) as PersistedClient
      await idb.set(KEY, client)
      return client
    }
    return undefined
  },
  removeClient: async () => {
    window.clearTimeout(timer)
    pending = undefined
    await idb.del(KEY)
  },
}
