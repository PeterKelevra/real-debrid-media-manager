import { useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { Trash2 } from 'lucide-react'
import { cn } from '../lib/utils'

/** Distancia (px) a la que hay que deslizar para borrar al soltar. */
const DELETE_AT = 120

/**
 * Fila deslizable (móvil): deslizar a la izquierda y soltar pasado el umbral borra el enlace del historial.
 * Un toque abre la hoja de detalle.
 */
export function SwipeRow({
  children,
  onOpen,
  onDelete,
}: {
  children: ReactNode
  onOpen: () => void
  /** Borra la fila; si falla, llama a onError para devolverla a su sitio. */
  onDelete: (onError: () => void) => void
}) {
  const [offset, setOffset] = useState(0)
  const [dragging, setDragging] = useState(false)
  const offsetRef = useRef(0)
  const drag = useRef<{ x: number } | null>(null)
  const moved = useRef(false)

  const place = (v: number) => {
    offsetRef.current = v
    setOffset(v)
  }

  function onPointerDown(e: ReactPointerEvent) {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    drag.current = { x: e.clientX }
    moved.current = false
    setDragging(true)
  }

  function onPointerMove(e: ReactPointerEvent) {
    const d = drag.current
    if (!d) return
    const delta = e.clientX - d.x
    if (Math.abs(delta) > 8) moved.current = true
    if (moved.current) place(Math.min(0, delta))
  }

  function onPointerUp() {
    if (!drag.current) return
    drag.current = null
    setDragging(false)
    if (moved.current && offsetRef.current <= -DELETE_AT) {
      place(-window.innerWidth)
      onDelete(() => place(0))
    } else {
      place(0)
    }
  }

  function onClick() {
    if (moved.current) return
    onOpen()
  }

  return (
    <li className="relative overflow-hidden">
      <div
        className={cn('absolute inset-0 flex items-center justify-end bg-red-600 px-5 text-white', offset === 0 && 'invisible')}
      >
        <span className="flex items-center gap-2 text-sm font-medium">
          <Trash2 className="size-5" /> Quitar
        </span>
      </div>
      <button
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onClick={onClick}
        className="relative flex w-full touch-pan-y gap-3 bg-zinc-950 px-4 py-3 text-left select-none"
        style={{ transform: `translateX(${offset}px)`, transition: dragging ? 'none' : 'transform 200ms ease-out' }}
      >
        {children}
      </button>
    </li>
  )
}

