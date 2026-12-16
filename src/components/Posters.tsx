import { useMemo, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { Star, Cast, Film, Tv } from 'lucide-react'
import type { MetaPreview } from '../api/catalog'
import { useSettings } from '../store/settings'
import { cn } from '../lib/utils'

/** IMDb ids enviados a DMM Cast desde este dispositivo (para marcarlos en los carteles). */
function useCastedImdbIds() {
  const history = useSettings((s) => s.castHistory)
  return useMemo(() => new Set(history.map((c) => c.imdbId)), [history])
}

export function PosterCard({
  m,
  onPick,
  showType = true,
  casted,
  className,
}: {
  m: MetaPreview
  onPick?: () => void
  showType?: boolean
  casted?: boolean
  className?: string
}) {
  const [broken, setBroken] = useState(false)
  const here = useLocation()
  return (
    <Link
      to={`/title/${m.type}/${m.id}`}
      state={{ from: here.pathname + here.search }}
      onClick={onPick}
      className={cn('block active:opacity-70', className)}
    >
      <div className="relative aspect-[2/3] overflow-hidden rounded-xl bg-zinc-900">
        {m.poster && !broken ? (
          <img src={m.poster} alt="" loading="lazy" onError={() => setBroken(true)} className="size-full object-cover" />
        ) : (
          <div className="flex size-full items-center justify-center p-2 text-center text-xs text-zinc-500">{m.name}</div>
        )}
        {casted ? (
          <span className="absolute top-1.5 right-1.5 flex size-6 items-center justify-center rounded-md bg-violet-500/90 text-white">
            <Cast className="size-3.5" />
          </span>
        ) : null}
      </div>
      <p className="mt-1.5 line-clamp-2 text-[13px] leading-tight text-zinc-200">
        {showType ? (
          m.type === 'movie' ? (
            <Film className="mr-1 inline size-3.5 align-[-2px] text-zinc-500" aria-label="Película" />
          ) : (
            <Tv className="mr-1 inline size-3.5 align-[-2px] text-sky-400" aria-label="Serie" />
          )
        ) : null}
        {m.name}
      </p>
      <p className="mt-0.5 flex items-center gap-1 text-[11px] text-zinc-500">
        {m.releaseInfo}
        {m.imdbRating ? (
          <span className="ml-auto flex shrink-0 items-center gap-1">
            <Star className="size-3 fill-amber-400 text-amber-400" /> {m.imdbRating}
          </span>
        ) : null}
      </p>
    </Link>
  )
}

export function PosterGrid({
  items,
  onPick,
  showType = true,
}: {
  items: MetaPreview[]
  onPick?: () => void
  showType?: boolean
}) {
  const casted = useCastedImdbIds()
  return (
    <ul className="grid grid-cols-3 gap-x-3 gap-y-4 px-4 pb-6 sm:grid-cols-4 md:grid-cols-5">
      {items.map((m) => (
        <li key={`${m.type}-${m.id}`}>
          <PosterCard m={m} onPick={onPick} showType={showType} casted={casted.has(m.id)} />
        </li>
      ))}
    </ul>
  )
}
