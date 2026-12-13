/**
 * Subtítulos desde el addon público de OpenSubtitles para Stremio.
 * Los SRT se convierten a WebVTT (formato que entienden los navegadores e iOS).
 */
const SUBS = 'https://opensubtitles-v3.strem.io'

export interface SubtitleOption {
  lang: string
  label: string
  url: string
}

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

/** Subtítulos del título (una opción por idioma). `id` = tt123 o tt123:temporada:episodio. */
export async function findSubtitles(type: 'movie' | 'series', id: string): Promise<SubtitleOption[]> {
  const res = await fetch(`${SUBS}/subtitles/${type}/${id}.json`)
  if (!res.ok) return []
  const json = (await res.json()) as { subtitles?: { lang: string; url: string }[] }
  const seen = new Set<string>()
  const out: SubtitleOption[] = []
  for (const s of json.subtitles ?? []) {
    if (seen.has(s.lang)) continue
    seen.add(s.lang)
    out.push({ lang: s.lang, label: LANG_LABEL[s.lang] ?? s.lang, url: s.url })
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
