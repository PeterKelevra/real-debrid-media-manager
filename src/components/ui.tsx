import { useEffect, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Loader2, CheckCircle2, AlertCircle, Info, ChevronLeft, X, Cast, ArrowDownUp, ChevronDown, Film, Tv } from 'lucide-react'
import { useNavigate } from 'react-router'
import type { TorrentStatus } from '../api/realdebrid'
import { useToasts } from '../store/toast'
import { STATUS_LABEL, statusTone, cn } from '../lib/utils'

export function Spinner({ className = 'size-5' }: { className?: string }) {
  return <Loader2 className={cn('animate-spin text-zinc-400', className)} />
}

export function CenterSpinner() {
  return (
    <div className="flex justify-center py-16">
      <Spinner className="size-8" />
    </div>
  )
}

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost'

const VARIANTS: Record<Variant, string> = {
  primary: 'bg-emerald-500 text-zinc-950 active:bg-emerald-400 font-semibold',
  secondary: 'bg-zinc-800 text-zinc-100 active:bg-zinc-700',
  danger: 'bg-red-500/15 text-red-400 active:bg-red-500/25',
  ghost: 'text-zinc-300 active:bg-zinc-800',
}

export function Button({
  variant = 'secondary',
  loading,
  className,
  children,
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; loading?: boolean }) {
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={cn(
        'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 text-sm transition disabled:opacity-50',
        VARIANTS[variant],
        className,
      )}
    >
      {loading ? <Loader2 className="size-4 animate-spin" /> : null}
      {children}
    </button>
  )
}

const TONE_CLASS = {
  ok: 'bg-emerald-500/15 text-emerald-400',
  active: 'bg-sky-500/15 text-sky-400',
  warn: 'bg-amber-500/15 text-amber-400',
  error: 'bg-red-500/15 text-red-400',
}

export function StatusBadge({ status }: { status: TorrentStatus }) {
  return (
    <span className={cn('rounded-md px-1.5 py-0.5 text-[11px] font-medium', TONE_CLASS[statusTone(status)])}>
      {STATUS_LABEL[status] ?? status}
    </span>
  )
}

export function CastBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-violet-500/15 px-1.5 py-0.5 text-[11px] font-medium text-violet-300">
      <Cast className="size-3" /> En Cast
    </span>
  )
}

/** Selector de orden: select nativo (picker del sistema en móvil) con aspecto de chip. */
export function SortSelect<T extends string>({
  value,
  options,
  onChange,
  className,
}: {
  value: T
  options: { id: T; label: string }[]
  onChange: (v: T) => void
  className?: string
}) {
  return (
    <label
      className={cn(
        'relative inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-zinc-900 px-2.5 text-xs text-zinc-300 active:bg-zinc-800',
        className,
      )}
    >
      <ArrowDownUp className="size-3.5 text-zinc-500" />
      {options.find((o) => o.id === value)?.label}
      <ChevronDown className="size-3.5 text-zinc-500" />
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        aria-label="Ordenar por"
        className="absolute inset-0 cursor-pointer opacity-0"
      >
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  )
}

/** Desplegable nativo con etiqueta (abre el selector del sistema en móvil). */
export function Select<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  label?: string
  value: T
  options: { value: T; label: string }[]
  onChange: (v: T) => void
  className?: string
}) {
  return (
    <label className={cn('block min-w-0', className)}>
      {label ? (
        <span className="mb-1 block text-[11px] font-medium tracking-wide text-zinc-500 uppercase">{label}</span>
      ) : null}
      <span className="relative block">
        <select
          value={value}
          onChange={(e) => onChange(e.target.value as T)}
          className="rd-select h-11 w-full appearance-none truncate rounded-xl border border-white/10 bg-zinc-900 pr-8 pl-3 text-zinc-100 outline-none focus:border-emerald-500/60"
        >
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <ChevronDown className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-zinc-500" />
      </span>
    </label>
  )
}

export function Chip({ active, children, onClick }: { active?: boolean; children: ReactNode; onClick?: () => void }) {
  return (
    <button
      onClick={onClick}
      className={cn(
        'shrink-0 rounded-full px-3.5 py-1.5 text-sm transition',
        active ? 'bg-zinc-100 text-zinc-900' : 'bg-zinc-800/80 text-zinc-300 active:bg-zinc-700',
      )}
    >
      {children}
    </button>
  )
}

export function ProgressBar({ value, tone = 'active' }: { value: number; tone?: 'ok' | 'active' }) {
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
      <div
        className={cn('h-full rounded-full transition-all', tone === 'ok' ? 'bg-emerald-500' : 'bg-sky-500')}
        style={{ width: `${Math.max(0, Math.min(100, value))}%` }}
      />
    </div>
  )
}

export function EmptyState({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-8 py-16 text-center">
      <div className="mb-4 text-zinc-600">{icon}</div>
      <p className="font-medium text-zinc-200">{title}</p>
      {children ? <div className="mt-1 text-sm text-zinc-500">{children}</div> : null}
    </div>
  )
}

export function ErrorBox({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <div className="m-4 rounded-2xl border border-red-500/20 bg-red-500/10 p-4 text-sm text-red-300">
      <p>{(error as Error)?.message ?? 'Ha ocurrido un error'}</p>
      {onRetry ? (
        <button onClick={onRetry} className="mt-2 font-medium text-red-200 underline">
          Reintentar
        </button>
      ) : null}
    </div>
  )
}

/** Cabecera fija superior con soporte de safe-area. */
export function TopBar({
  title,
  back,
  backTo,
  onBack,
  right,
  children,
}: {
  title?: ReactNode
  back?: boolean
  /** Ruta a la que volver (si no, se vuelve en el historial) */
  backTo?: string
  /** Acción propia de "volver" (tiene prioridad sobre backTo) */
  onBack?: () => void
  right?: ReactNode
  children?: ReactNode
}) {
  const navigate = useNavigate()
  return (
    <header className="sticky top-0 z-20 border-b border-white/5 bg-zinc-950/85 pt-[env(safe-area-inset-top)] backdrop-blur-xl">
      <div className="flex h-14 items-center gap-1 px-2">
        {back ? (
          <button
            onClick={() => (onBack ? onBack() : backTo ? navigate(backTo) : history.length > 1 ? navigate(-1) : navigate('/'))}
            className="flex size-11 items-center justify-center rounded-full active:bg-zinc-800"
            aria-label="Volver"
          >
            <ChevronLeft className="size-6" />
          </button>
        ) : (
          <div className="w-2" />
        )}
        <h1 className="min-w-0 flex-1 truncate text-lg font-semibold">{title}</h1>
        {right}
      </div>
      {children}
    </header>
  )
}

/** Bottom sheet modal sencillo. */
/** Nombres sin espacios (House.Of.The.Dragon.mkv): punto de corte invisible tras . _ - / para partir por palabra. */
export function breakable(text: string): string {
  return text.replace(/([._\-/])/g, '$1\u200B')
}

export function Sheet({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean
  onClose: () => void
  title?: ReactNode
  children: ReactNode
}) {
  useEffect(() => {
    if (!open) return
    // Bloqueo de scroll de la página: overflow:hidden no basta en iOS Safari (el scroll
    // rebota al fondo y desplaza los elementos fijos), así que se fija el body.
    const y = window.scrollY
    const b = document.body.style
    const prev = { position: b.position, top: b.top, left: b.left, right: b.right, width: b.width }
    b.position = 'fixed'
    b.top = `-${y}px`
    b.left = '0'
    b.right = '0'
    b.width = '100%'
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => {
      b.position = prev.position
      b.top = prev.top
      b.left = prev.left
      b.right = prev.right
      b.width = prev.width
      window.scrollTo(0, y)
      window.removeEventListener('keydown', onKey)
    }
  }, [open, onClose])

  if (!open) return null
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center">
      <div className="animate-fade absolute inset-0 bg-black/60" onClick={onClose} />
      <div className="animate-sheet relative max-h-[88dvh] w-full overflow-y-auto overscroll-contain rounded-t-3xl border-t border-white/10 bg-zinc-900 pb-[max(1rem,env(safe-area-inset-bottom))] sm:max-w-lg sm:rounded-3xl sm:border">
        <div className="sticky top-0 z-10 bg-zinc-900 px-5 pt-3 pb-2">
          <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-zinc-700 sm:hidden" />
          <div className="flex items-start gap-3">
            <h2 className="min-w-0 flex-1 break-words pt-1.5 text-base font-semibold">
              {typeof title === 'string' ? breakable(title) : title}
            </h2>
            <button
              onClick={onClose}
              className="-mr-2 flex size-9 shrink-0 items-center justify-center rounded-full bg-zinc-800 text-zinc-300 active:bg-zinc-700"
              aria-label="Cerrar"
            >
              <X className="size-5" />
            </button>
          </div>
        </div>
        <div className="min-w-0 overflow-x-hidden px-5">{children}</div>
      </div>
    </div>,
    document.body,
  )
}

export function SheetAction({
  icon,
  children,
  onClick,
  danger,
  disabled,
  loading,
  hint,
}: {
  icon: ReactNode
  children: ReactNode
  onClick: () => void
  danger?: boolean
  disabled?: boolean
  loading?: boolean
  hint?: string
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled || loading}
      className={cn(
        'flex w-full min-w-0 items-center gap-4 rounded-xl px-2 py-3 text-left active:bg-zinc-800 disabled:opacity-40',
        danger ? 'text-red-400' : 'text-zinc-100',
      )}
    >
      <span className="flex size-6 items-center justify-center">
        {loading ? <Loader2 className="size-5 animate-spin" /> : icon}
      </span>
      <span className="min-w-0 flex-1 overflow-hidden">
        <span className="block break-words">{typeof children === 'string' ? breakable(children) : children}</span>
        {hint ? <span className="block break-words text-xs text-zinc-500">{breakable(hint)}</span> : null}
      </span>
    </button>
  )
}

export function Toaster() {
  const toasts = useToasts((s) => s.toasts)
  const dismiss = useToasts((s) => s.dismiss)
  return createPortal(
    <div className="pointer-events-none fixed inset-x-0 top-0 z-[60] flex flex-col items-center gap-2 px-4 pt-[calc(env(safe-area-inset-top)+0.75rem)]">
      {toasts.map((t) => (
        <button
          key={t.id}
          onClick={() => dismiss(t.id)}
          className="animate-toast pointer-events-auto flex max-w-md items-center gap-2.5 rounded-2xl border border-white/10 bg-zinc-800/95 px-4 py-3 text-sm shadow-xl backdrop-blur"
        >
          {t.kind === 'success' ? (
            <CheckCircle2 className="size-5 shrink-0 text-emerald-400" />
          ) : t.kind === 'error' ? (
            <AlertCircle className="size-5 shrink-0 text-red-400" />
          ) : (
            <Info className="size-5 shrink-0 text-sky-400" />
          )}
          <span className="text-left">{t.message}</span>
        </button>
      ))}
    </div>,
    document.body,
  )
}

/** Selector de dos o más opciones tipo pestaña. */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T
  onChange: (v: T) => void
  options: { id: T; label: string }[]
}) {
  return (
    <div className="flex rounded-xl bg-zinc-950 p-1">
      {options.map((o) => (
        <button
          key={o.id}
          onClick={() => onChange(o.id)}
          className={cn(
            'min-h-10 flex-1 rounded-lg text-sm transition',
            value === o.id ? 'bg-emerald-500 font-semibold text-zinc-950' : 'text-zinc-400',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** Selector Películas / Series compacto (con icono), igual en Biblioteca y Explorar. */
/** Botón de dos estados Películas / Series: muestra el tipo actual y al pulsarlo cambia al otro. */
export function MediaTypeToggle({
  value,
  onChange,
}: {
  value: 'movie' | 'series'
  onChange: (t: 'movie' | 'series') => void
}) {
  const Icon = value === 'movie' ? Film : Tv
  const label = value === 'movie' ? 'Películas' : 'Series'
  return (
    <button
      type="button"
      onClick={() => onChange(value === 'movie' ? 'series' : 'movie')}
      aria-label={`Tipo: ${label}. Pulsa para cambiar`}
      className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 text-sm font-semibold text-zinc-950 shadow-sm active:bg-emerald-400"
    >
      <Icon className="size-4" />
      {label}
    </button>
  )
}
