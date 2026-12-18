import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryCache, QueryClient, MutationCache } from '@tanstack/react-query'
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client'
import { idbQueryPersister } from './store/queryPersister'
import { RdError } from './api/realdebrid'
import { useSettings } from './store/settings'
import { restorePendingDownloads } from './offline/store'
import { toast } from './store/toast'
import App from './App'
import { watchViewportGap } from './lib/viewportGap'
import './index.css'

function handleAuthError(error: unknown) {
  if (error instanceof RdError && error.status === 401 && useSettings.getState().token) {
    toast.error('Tu token de Real-Debrid no es válido. Vuelve a introducirlo.')
    useSettings.getState().logout()
    queryClient.clear()
  }
}

const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError: handleAuthError }),
  mutationCache: new MutationCache({ onError: handleAuthError }),
  defaultOptions: {
    queries: {
      gcTime: 24 * 60 * 60_000,
      retry: (count, error) => !(error instanceof RdError && error.status >= 400 && error.status < 500) && count < 2,
      refetchOnWindowFocus: true,
    },
  },
})

watchViewportGap()

// Los ajustes se leen de IndexedDB: se espera a tenerlos antes de pintar (si no, el token parecería vacío)
void useSettings.persist.rehydrate().then(() => {
// Las descargas sin terminar de la sesión anterior vuelven a la lista, en pausa
void restorePendingDownloads()
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={{
        persister: idbQueryPersister,
        maxAge: 24 * 60 * 60_000,
        dehydrateOptions: {
          // Persistimos biblioteca, cuenta y metadatos para que la app abra al instante
          shouldDehydrateQuery: (q) =>
            q.state.status === 'success' &&
            (q.queryKey[0] === 'rd' || (q.queryKey[0] === 'catalog' && q.queryKey[1] !== 'search' && q.queryKey.at(-1) !== 'all')),
        },
      }}
    >
      <App />
    </PersistQueryClientProvider>
  </StrictMode>,
)
})
