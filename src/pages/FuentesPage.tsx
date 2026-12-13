import { useSearchParams } from 'react-router'
import { Segmented } from '../components/ui'
import LibraryPage from './LibraryPage'
import DownloadsPage from './DownloadsPage'

type Tab = 'archivos' | 'descargas'

/** Fuentes: Archivos (torrents de Real-Debrid) y Descargas (enlaces generados). */
export default function FuentesPage() {
  const [params, setParams] = useSearchParams()
  const tab: Tab = params.get('tab') === 'descargas' ? 'descargas' : 'archivos'
  const header = (
    <div className="px-4 pb-3">
      <Segmented<Tab>
        value={tab}
        onChange={(v) => setParams(v === 'descargas' ? { tab: 'descargas' } : {}, { replace: true })}
        options={[
          { id: 'archivos', label: 'Archivos' },
          { id: 'descargas', label: 'Descargas' },
        ]}
      />
    </div>
  )
  return tab === 'descargas' ? <DownloadsPage header={header} /> : <LibraryPage header={header} />
}
