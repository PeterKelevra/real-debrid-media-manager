/**
 * Subtítulos desde el addon público de OpenSubtitles para Stremio.
 * Los SRT se convierten a WebVTT (formato que entienden los navegadores e iOS).
 */
const SUBS = 'https://opensubtitles-v3.strem.io'

export interface SubtitleOption {
  /** Id del addon (único por subtítulo). */
  id: string
  lang: string
  label: string
  url: string
}

/** Solo se buscan subtítulos en español e inglés. */
const SUBTITLE_LANGS = ['spa', 'eng']

const LANG_LABEL: Record<string, string> = {
  spa: 'Español',
  eng: 'Inglés',
  fre: 'Francés',
  fra: 'Francés',
  ger: 'Alemán',
  deu: 'Alemán',
  ita: 'Italiano',
  por: 'Portugués',
  pob: 'Portugués (BR)',
  cat: 'Catalán',
  glg: 'Gallego',
  eus: 'Euskera',
  rus: 'Ruso',
  jpn: 'Japonés',
  kor: 'Coreano',
  chi: 'Chino',
  ara: 'Árabe',
}

/** Nombre corto para distinguir subtítulos del mismo idioma: grupo de release o nombre de archivo. */
function shortDetail(s: { releaseGroup?: string; subtitleFileName?: string }): string {
  if (s.releaseGroup) return s.releaseGroup
  const base = (s.subtitleFileName ?? '').replace(/\.srt$/i, '').replace(/[._]/g, ' ').trim()
  return base.length > 42 ? base.slice(0, 40) + '…' : base
}

/** Subtítulos del título en español e inglés (todos, no uno por idioma). `id` = tt123 o tt123:temporada:episodio. */
export async function findSubtitles(type: 'movie' | 'series', id: string): Promise<SubtitleOption[]> {
  const res = await fetch(`${SUBS}/subtitles/${type}/${id}.json`)
  if (!res.ok) return []
  const json = (await res.json()) as {
    subtitles?: { id: string | number; lang: string; url: string; releaseGroup?: string; subtitleFileName?: string }[]
  }
  const list = (json.subtitles ?? []).filter((s) => SUBTITLE_LANGS.includes(s.lang))
  // Orden fijo: español primero, luego inglés
  list.sort((a, b) => SUBTITLE_LANGS.indexOf(a.lang) - SUBTITLE_LANGS.indexOf(b.lang))
  const counts: Record<string, number> = {}
  const out: SubtitleOption[] = []
  for (const s of list) {
    counts[s.lang] = (counts[s.lang] ?? 0) + 1
    const base = LANG_LABEL[s.lang] ?? s.lang
    const detail = shortDetail(s) || `versión ${counts[s.lang]}`
    out.push({ id: String(s.id), lang: s.lang, label: `${base} · ${detail}`, url: s.url })
  }
  return out
}

/** Descarga un SRT y devuelve el contenido en WebVTT como archivo (para libmedia). */
export async function subtitleVttFile(srtUrl: string): Promise<File> {
  const res = await fetch(srtUrl)
  if (!res.ok) throw new Error('No se pudo descargar el subtítulo')
  const text = (await res.text()).replace(/^﻿/, '').replace(/\r/g, '')
  const vtt = 'WEBVTT\n\n' + text.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')
  return new File([vtt], 'subtitulo.vtt', { type: 'text/vtt' })
}

/** Descarga un SRT y devuelve una URL blob con el mismo contenido en WebVTT. */
export async function subtitleBlobUrl(srtUrl: string): Promise<string> {
  const res = await fetch(srtUrl)
  if (!res.ok) throw new Error('No se pudo descargar el subtítulo')
  const text = (await res.text()).replace(/^﻿/, '').replace(/\r/g, '')
  const vtt = 'WEBVTT\n\n' + text.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')
  return URL.createObjectURL(new Blob([vtt], { type: 'text/vtt' }))
}
