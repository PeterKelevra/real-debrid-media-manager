import { useEffect } from 'react'
import { NavLink, Outlet, useLocation, useNavigationType } from 'react-router'
import { Library, FolderOpen, UserRound, Compass, Download } from 'lucide-react'
import { cn } from '../lib/utils'
import { autoSyncCasts } from '../hooks/cast'

const TABS = [
  { to: '/', label: 'Biblioteca', icon: Library, end: true },
  { to: '/explore', label: 'Explorar', icon: Compass },
  { to: '/fuentes', label: 'Fuentes', icon: FolderOpen },
  { to: '/descargas', label: 'Descargas', icon: Download },
  { to: '/account', label: 'Cuenta', icon: UserRound },
]

export default function Layout() {
  useEffect(() => autoSyncCasts(), [])
  // Al pasar a otra pantalla se empieza arriba: si no, se hereda el scroll de la pantalla anterior.
  // Cuenta como pantalla la ruta y el capítulo (?e=); no los filtros ni la temporada, que cambian sin salir.
  // Al volver atrás no se toca: el navegador (o la propia pantalla) recupera la posición que tenía.
  const location = useLocation()
  const navType = useNavigationType()
  const screen = `${location.pathname}?${new URLSearchParams(location.search).get('e') ?? ''}`
  useEffect(() => {
    const back = (location.state as { back?: boolean } | null)?.back
    if (navType !== 'POP' && !back) window.scrollTo(0, 0)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen])
  return (
    <div className="mx-auto flex min-h-app max-w-3xl flex-col">
      <div className="flex-1 pb-[calc(4.5rem+env(safe-area-inset-bottom))]">
        <Outlet />
      </div>
      <nav className="sticky bottom-0 z-30 border-t border-white/5 bg-zinc-950/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl">
        <div className="mx-auto flex max-w-3xl">
          {TABS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                cn(
                  'flex h-16 flex-1 flex-col items-center justify-center gap-1 text-[11px] transition',
                  isActive ? 'text-emerald-400' : 'text-zinc-500 active:text-zinc-300',
                )
              }
            >
              <Icon className="size-6" strokeWidth={1.8} />
              {label}
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  )
}
