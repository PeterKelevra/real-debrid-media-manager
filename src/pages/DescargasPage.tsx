import { Download } from 'lucide-react'
import { EmptyState, TopBar } from '../components/ui'

/** Descargas para ver sin conexión (gestión y eliminación). */
export default function DescargasPage() {
  return (
    <>
      <TopBar title="Descargas" />
      <EmptyState icon={<Download className="size-12" />} title="Sin descargas">
        Lo que descargues para verlo sin conexión aparecerá aquí.
      </EmptyState>
    </>
  )
}
