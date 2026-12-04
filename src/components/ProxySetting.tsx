import { useState } from 'react'
import { BUILD_PROXY } from '../api/realdebrid'
import { useSettings } from '../store/settings'
import { toast } from '../store/toast'
import { Button } from './ui'

/** Campo para la URL del proxy CORS de Real-Debrid (ver worker/ en el repo). */
export function ProxySetting() {
  const saved = useSettings((s) => s.rdProxyUrl)
  const update = useSettings((s) => s.update)
  const [value, setValue] = useState(saved)

  function save() {
    const v = value.trim().replace(/\/+$/, '')
    if (v) {
      try {
        new URL(v)
      } catch {
        return toast.error('URL no válida')
      }
    }
    update({ rdProxyUrl: v })
    setValue(v)
    toast.success(v ? 'Proxy guardado' : 'Usando el proxy por defecto')
  }

  return (
    <div className="space-y-2">
      <p className="text-xs text-zinc-500">
        Real-Debrid solo acepta conexiones directas desde localhost; desde la web publicada se usa un proxy propio
        (Cloudflare Worker). {BUILD_PROXY ? 'Por defecto: ' : 'No hay proxy por defecto configurado.'}
        {BUILD_PROXY ? <span className="break-all text-zinc-400">{BUILD_PROXY}</span> : null}
      </p>
      <input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder={BUILD_PROXY || 'https://rd-proxy.tu-usuario.workers.dev'}
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        className="h-11 w-full rounded-xl border border-white/10 bg-zinc-950 px-3 text-sm outline-none placeholder:text-zinc-600 focus:border-emerald-500/60"
      />
      <Button className="w-full" onClick={save} disabled={value.trim() === saved}>
        Guardar proxy
      </Button>
    </div>
  )
}
