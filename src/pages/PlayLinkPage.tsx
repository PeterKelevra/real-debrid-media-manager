import { lazy, Suspense } from 'react'
import { useSearchParams } from 'react-router'
import { streamProxyUrl } from '../api/realdebrid'
import { Spinner, TopBar } from '../components/ui'

// libmedia (WASM) solo se descarga cuando se abre un enlace para reproducir
const LibmediaPlayer = lazy(() => import('../components/LibmediaPlayer'))

/** Reproduce un enlace de Real-Debrid (p. ej. del historial) con libmedia, dentro de la app. */
export default function PlayLinkPage() {
  const [params] = useSearchParams()
  const link = params.get('u') ?? ''
  const name = params.get('name') ?? ''
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  return (
    <>
      <TopBar back title="Reproducir" />
      <div className="space-y-4 p-4">
        <p className="text-sm leading-snug break-words text-zinc-300">{name}</p>
        {link ? (
          <Suspense fallback={<div className="flex aspect-video items-center justify-center bg-black"><Spinner /></div>}>
            <LibmediaPlayer
              src={streamProxyUrl(link)}
              ext={ext}
              subs={[]}
              lang=""
              memoKey=""
              onMemo={() => undefined}
              resumeKey={`link|${name}`}
            />
          </Suspense>
        ) : (
          <p className="text-sm text-zinc-500">No hay ningún enlace que reproducir.</p>
        )}
      </div>
    </>
  )
}
