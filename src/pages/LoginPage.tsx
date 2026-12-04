import { useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { KeyRound, ExternalLink, Eye, EyeOff } from 'lucide-react'
import { rd } from '../api/realdebrid'
import { useSettings } from '../store/settings'
import { toast } from '../store/toast'
import { qk } from '../hooks/rd'
import { Button } from '../components/ui'
import { ProxySetting } from '../components/ProxySetting'

export default function LoginPage() {
  const setToken = useSettings((s) => s.setToken)
  const qc = useQueryClient()
  const [value, setValue] = useState('')
  const [show, setShow] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const showProxy = !!error && /proxy/i.test(error)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    const token = value.trim()
    if (!token) return
    setLoading(true)
    setError(null)
    try {
      const user = await rd.user(token)
      qc.clear()
      qc.setQueryData(qk.user, user)
      setToken(token)
      toast.success(`¡Hola, ${user.username}!`)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-6 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
      <img src="./icon.svg" alt="" className="mb-6 size-16 rounded-2xl" />
      <h1 className="text-3xl font-bold tracking-tight">RD Media Manager</h1>
      <p className="mt-2 text-zinc-400">
        Gestiona tu biblioteca de Real-Debrid, busca películas y series y reprodúcelas desde el móvil.
      </p>

      <form onSubmit={onSubmit} className="mt-8 space-y-3">
        <label className="block text-sm font-medium text-zinc-300" htmlFor="token">
          API token de Real-Debrid
        </label>
        <div className="flex items-center gap-2 rounded-2xl border border-white/10 bg-zinc-900 px-4 focus-within:border-emerald-500/60">
          <KeyRound className="size-5 shrink-0 text-zinc-500" />
          <input
            id="token"
            type={show ? 'text' : 'password'}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="Pega aquí tu token"
            className="h-13 min-w-0 flex-1 bg-transparent outline-none placeholder:text-zinc-600"
          />
          <button type="button" onClick={() => setShow(!show)} className="p-1 text-zinc-500" aria-label="Mostrar">
            {show ? <EyeOff className="size-5" /> : <Eye className="size-5" />}
          </button>
        </div>
        {error ? <p className="text-sm text-red-400">{error}</p> : null}
        <Button type="submit" variant="primary" loading={loading} disabled={!value.trim()} className="h-13 w-full text-base">
          Entrar
        </Button>
      </form>

      <a
        href="https://real-debrid.com/apitoken"
        target="_blank"
        rel="noreferrer"
        className="mt-6 inline-flex items-center gap-1.5 text-sm text-emerald-400"
      >
        Obtener mi token en real-debrid.com/apitoken <ExternalLink className="size-4" />
      </a>
      <p className="mt-3 text-xs text-zinc-500">
        El token se guarda solo en este dispositivo y únicamente se envía a Real-Debrid (a través de tu proxy).
      </p>
      <details className="mt-6 rounded-2xl bg-zinc-900 p-4 text-sm" open={showProxy}>
        <summary className="cursor-pointer text-zinc-400">Conexión avanzada</summary>
        <div className="mt-3">
          <ProxySetting />
        </div>
      </details>
    </main>
  )
}
