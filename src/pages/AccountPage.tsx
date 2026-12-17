import { idbQueryPersister } from '../store/queryPersister'
import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { LogOut, Crown, ExternalLink, Download, Upload } from 'lucide-react'
import { useUser, useTorrents } from '../hooks/rd'
import { useSettings, type FileSelection, type Player } from '../store/settings'
import { toast } from '../store/toast'
import { formatBytes, formatDate, cn } from '../lib/utils'
import { Button, ErrorBox, Segmented, Select, Sheet, Spinner, TopBar } from '../components/ui'
import { CastSection } from '../components/CastSection'
import { ProxySetting } from '../components/ProxySetting'

const PLAYERS: { id: Player; label: string }[] = [
  { id: 'browser', label: 'Navegador' },
  { id: 'vlc', label: 'VLC' },
  { id: 'infuse', label: 'Infuse (iOS)' },
  { id: 'outplayer', label: 'Outplayer (iOS)' },
  { id: 'nplayer', label: 'nPlayer' },
  { id: 'mx', label: 'MX Player (Android)' },
]

export default function AccountPage() {
  const user = useUser()
  const torrents = useTorrents()
  const s = useSettings()
  const qc = useQueryClient()
  const [confirmLogout, setConfirmLogout] = useState(false)

  const days = user.data ? Math.floor(user.data.premium / 86400) : 0
  const librarySize = (torrents.data ?? []).reduce((acc, t) => acc + t.bytes, 0)

  const importInput = useRef<HTMLInputElement>(null)

  // Asignaciones manuales de la biblioteca (torrent → título), en un JSON que también lee la app móvil
  function exportAssignments() {
    const assignments = Object.entries(s.libraryMap).map(([key, v]) => ({ key, id: v.id, type: v.type, label: v.label }))
    const blob = new Blob([JSON.stringify({ version: 1, assignments }, null, 2)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = 'asignaciones-biblioteca.json'
    a.click()
    URL.revokeObjectURL(a.href)
    toast.success(`${assignments.length} asignaciones exportadas`)
  }

  async function importAssignments(file: File) {
    try {
      const data = JSON.parse(await file.text()) as { version?: number; assignments?: unknown }
      if (!Array.isArray(data.assignments)) throw new Error('El archivo no tiene asignaciones')
      const incoming: Record<string, { id: string; type: 'movie' | 'series'; label?: string }> = {}
      for (const a of data.assignments as Array<{ key?: unknown; id?: unknown; type?: unknown; label?: unknown }>) {
        if (typeof a.key !== 'string' || typeof a.id !== 'string' || (a.type !== 'movie' && a.type !== 'series')) continue
        incoming[a.key] = { id: a.id, type: a.type, label: typeof a.label === 'string' ? a.label : undefined }
      }
      // Se fusiona: lo importado sustituye solo a las mismas claves; lo demás se conserva
      s.update({ libraryMap: { ...s.libraryMap, ...incoming } })
      toast.success(`${Object.keys(incoming).length} asignaciones importadas`)
    } catch (e) {
      toast.error((e as Error).message || 'No se pudo importar el archivo')
    }
  }

  function logout() {
    s.logout()
    qc.clear()
    void idbQueryPersister.removeClient()
  }

  return (
    <>
      <TopBar title="Cuenta" />

      <div className="space-y-6 p-4">
        {user.isPending ? (
          <div className="flex justify-center py-6">
            <Spinner />
          </div>
        ) : user.error ? (
          <ErrorBox error={user.error} onRetry={() => user.refetch()} />
        ) : user.data ? (
          <section className="rounded-2xl bg-zinc-900 p-4">
            <div className="flex items-center gap-3">
              <img src={user.data.avatar} alt="" className="size-14 rounded-full bg-zinc-800 object-cover" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-lg font-semibold">{user.data.username}</p>
                <p className="truncate text-sm text-zinc-500">{user.data.email}</p>
              </div>
            </div>
            <div className="mt-4 grid grid-cols-3 gap-2 text-center">
              <Stat
                label={user.data.type === 'premium' ? 'Días premium' : 'Cuenta'}
                value={user.data.type === 'premium' ? String(days) : 'Free'}
                accent={user.data.type === 'premium' ? (days < 7 ? 'text-amber-400' : 'text-emerald-400') : 'text-red-400'}
              />
              <Stat label="Puntos" value={user.data.points.toLocaleString('es')} />
              <Stat label="Torrents" value={String(torrents.data?.length ?? '–')} />
            </div>
            <p className="mt-3 flex items-center gap-1.5 text-xs text-zinc-500">
              <Crown className="size-3.5" />
              {user.data.type === 'premium' ? `Premium hasta el ${formatDate(user.data.expiration)}` : 'Sin premium'}
              {librarySize ? ` · Biblioteca ${formatBytes(librarySize)}` : ''}
            </p>
            <a
              href="https://real-debrid.com/premium"
              target="_blank"
              rel="noreferrer"
              className="mt-3 inline-flex items-center gap-1 text-sm text-emerald-400"
            >
              Renovar premium <ExternalLink className="size-3.5" />
            </a>
          </section>
        ) : null}

        <Group title="Al añadir torrents">
          <Segmented<FileSelection>
            value={s.fileSelection}
            onChange={(v) => s.update({ fileSelection: v })}
            options={[
              { id: 'videos', label: 'Solo vídeos' },
              { id: 'all', label: 'Todos los archivos' },
            ]}
          />
          <Toggle
            checked={s.instantOnly}
            onChange={(v) => s.update({ instantOnly: v })}
            label="Solo instantáneos"
            hint="Solo se quedan los torrents que Real-Debrid ya tiene descargados (caché). Los demás se borran al añadirlos."
          />
        </Group>

        <Group title="DMM Cast (Stremio)">
          <CastSection
            toggle={
              <Toggle
                checked={s.castEnabled}
                onChange={(v) => s.update({ castEnabled: v })}
                label="Activar DMM Cast"
                hint="Muestra el botón para enviar torrents a Stremio."
              />
            }
          />
        </Group>

        <Group title="Reproductor">
          <Select<Player>
            value={s.player}
            options={PLAYERS.map((p) => ({ value: p.id, label: p.label }))}
            onChange={(v) => s.update({ player: v })}
          />
        </Group>

        <Group title="Asignaciones de biblioteca">
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={exportAssignments}>
              <Upload size={16} />
              Exportar
            </Button>
            <Button variant="secondary" className="flex-1" onClick={() => importInput.current?.click()}>
              <Download size={16} />
              Importar
            </Button>
            <input
              ref={importInput}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (file) void importAssignments(file)
              }}
            />
          </div>
        </Group>

        <Group title="Conexión con Real-Debrid">
          <ProxySetting />
        </Group>

        <Button variant="danger" className="w-full" onClick={() => setConfirmLogout(true)}>
          <LogOut className="size-4" /> Cerrar sesión
        </Button>
        <p className="text-center text-xs text-zinc-600">RD Media Manager · uso personal</p>
        {/* En desarrollo no se muestra: se calcula al arrancar Vite y no cambia con cada edición */}
        {import.meta.env.DEV ? null : <p className="text-center text-[11px] text-zinc-700">Build {__BUILD_INFO__}</p>}
      </div>

      <Sheet open={confirmLogout} onClose={() => setConfirmLogout(false)} title="¿Cerrar sesión?">
        <p className="text-sm text-zinc-400">
          Se borrará el token de este dispositivo. Tus torrents en Real-Debrid no se tocan.
        </p>
        <div className="mt-5 flex gap-2">
          <Button className="flex-1" onClick={() => setConfirmLogout(false)}>
            Cancelar
          </Button>
          <Button variant="danger" className="flex-1" onClick={logout}>
            Cerrar sesión
          </Button>
        </div>
      </Sheet>
    </>
  )
}

function Stat({ label, value, accent }: { label: string; value: string; accent?: string }) {
  return (
    <div className="rounded-xl bg-zinc-950/60 px-2 py-3">
      <p className={cn('text-lg font-bold', accent)}>{value}</p>
      <p className="text-[11px] text-zinc-500">{label}</p>
    </div>
  )
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="mb-2 px-1 text-sm font-medium text-zinc-400">{title}</h2>
      <div className="space-y-3 rounded-2xl bg-zinc-900 p-4">{children}</div>
    </section>
  )
}


function Toggle({
  checked,
  onChange,
  label,
  hint,
}: {
  checked: boolean
  onChange: (v: boolean) => void
  label: string
  hint?: string
}) {
  return (
    <button onClick={() => onChange(!checked)} className="flex w-full items-center gap-3 text-left">
      <span className="flex-1">
        <span className="block text-sm">{label}</span>
        {hint ? <span className="block text-xs text-zinc-500">{hint}</span> : null}
      </span>
      <span
        className={cn(
          'relative h-7 w-12 shrink-0 rounded-full transition',
          checked ? 'bg-emerald-500' : 'bg-zinc-700',
        )}
      >
        <span
          className={cn(
            'absolute top-0.5 size-6 rounded-full bg-white shadow transition-all',
            checked ? 'left-[22px]' : 'left-0.5',
          )}
        />
      </span>
    </button>
  )
}
