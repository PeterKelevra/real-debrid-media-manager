/// <reference lib="webworker" />
/**
 * Descarga un archivo a OPFS (almacenamiento privado del navegador) en trozos de rango.
 * Se escribe con createSyncAccessHandle, que solo funciona dentro de un worker.
 */

export interface StartMessage {
  type: 'start'
  /** Nombre del fichero en OPFS (ya saneado). */
  name: string
  /** Enlace que sirve el archivo con Range (el proxy /stream). */
  url: string
  /** Tamaño total en bytes. */
  size: number
}

export type WorkerOut =
  | { type: 'progress'; received: number }
  | { type: 'done' }
  | { type: 'error'; message: string }

const CHUNK = 8 * 1024 * 1024
/** Pide un trozo una sola vez. Sin reintentos: cada intento cuenta como tráfico frente al límite del hoster. */
async function fetchChunk(url: string, from: number, to: number): Promise<Uint8Array> {
  const res = await fetch(url, { headers: { Range: `bytes=${from}-${to}` } })
  // 206 = trozo correcto. Un 200 significaría que el servidor ignora el rango (no se puede trocear)
  if (res.status !== 206) throw new Error(`El servidor respondió ${res.status} en lugar de 206`)
  const buf = new Uint8Array(await res.arrayBuffer())
  if (buf.byteLength !== to - from + 1) throw new Error('Trozo incompleto')
  return buf
}

async function run({ name, url, size }: StartMessage) {
  const root = await navigator.storage.getDirectory()
  const dir = await root.getDirectoryHandle('offline', { create: true })
  const fh = await dir.getFileHandle(name, { create: true })
  const ah = await fh.createSyncAccessHandle()
  try {
    ah.truncate(0)
    let pos = 0
    while (pos < size) {
      const end = Math.min(pos + CHUNK, size) - 1
      const buf = await fetchChunk(url, pos, end)
      // write() puede escribir menos bytes de los pedidos: se repite hasta completar el trozo
      let written = 0
      while (written < buf.byteLength) {
        const n = ah.write(buf.subarray(written), { at: pos + written })
        if (n <= 0) throw new Error('Escritura incompleta en disco')
        written += n
      }
      pos += buf.byteLength
      post({ type: 'progress', received: pos })
    }
    ah.flush()
    // Comprobación final: el archivo en disco debe tener exactamente el tamaño esperado
    if (ah.getSize() !== size) throw new Error(`Tamaño incorrecto en disco (${ah.getSize()} de ${size})`)
    ah.close()
    post({ type: 'done' })
  } catch (e) {
    try {
      ah.close()
    } catch {
      /* ya cerrado */
    }
    post({ type: 'error', message: e instanceof Error ? e.message : String(e) })
  }
}

function post(m: WorkerOut) {
  self.postMessage(m)
}

self.onmessage = (e: MessageEvent<StartMessage>) => {
  if (e.data.type === 'start') void run(e.data)
}
