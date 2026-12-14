/// <reference lib="webworker" />
/**
 * Escribe un archivo en OPFS (almacenamiento privado del navegador) por trozos:
 *  - 'start': lo descarga de un enlace con peticiones de rango.
 *  - 'import': lo copia desde un File elegido por el usuario (p. ej. desde Archivos).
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

export interface ImportMessage {
  type: 'import'
  name: string
  file: File
}

export type WorkerIn = StartMessage | ImportMessage

export type WorkerOut =
  | { type: 'progress'; received: number }
  | { type: 'done' }
  | { type: 'error'; message: string }

const CHUNK = 8 * 1024 * 1024

function post(m: WorkerOut) {
  self.postMessage(m)
}

/** Abre (y vacía) el fichero de OPFS con el nombre dado. */
async function openFile(name: string) {
  const root = await navigator.storage.getDirectory()
  const dir = await root.getDirectoryHandle('offline', { create: true })
  const fh = await dir.getFileHandle(name, { create: true })
  const ah = await fh.createSyncAccessHandle()
  ah.truncate(0)
  return ah
}

/** Escribe un trozo completo en la posición indicada (write puede escribir menos bytes). */
function writeAll(ah: FileSystemSyncAccessHandle, buf: Uint8Array, at: number) {
  let written = 0
  while (written < buf.byteLength) {
    const n = ah.write(buf.subarray(written), { at: at + written })
    if (n <= 0) throw new Error('Escritura incompleta en disco')
    written += n
  }
}

/** Pide un trozo una sola vez. Sin reintentos: cada intento cuenta como tráfico frente al límite del hoster. */
async function fetchChunk(url: string, from: number, to: number): Promise<Uint8Array> {
  const res = await fetch(url, { headers: { Range: `bytes=${from}-${to}` } })
  // 206 = trozo correcto. Un 200 significaría que el servidor ignora el rango (no se puede trocear)
  if (res.status !== 206) throw new Error(`El servidor respondió ${res.status} en lugar de 206`)
  const buf = new Uint8Array(await res.arrayBuffer())
  if (buf.byteLength !== to - from + 1) throw new Error('Trozo incompleto')
  return buf
}

async function runStart({ name, url, size }: StartMessage) {
  const ah = await openFile(name)
  try {
    let pos = 0
    while (pos < size) {
      const end = Math.min(pos + CHUNK, size) - 1
      const buf = await fetchChunk(url, pos, end)
      writeAll(ah, buf, pos)
      pos += buf.byteLength
      post({ type: 'progress', received: pos })
    }
    finish(ah, size)
  } catch (e) {
    fail(ah, e)
  }
}

async function runImport({ name, file }: ImportMessage) {
  const size = file.size
  const ah = await openFile(name)
  try {
    let pos = 0
    while (pos < size) {
      const end = Math.min(pos + CHUNK, size)
      const buf = new Uint8Array(await file.slice(pos, end).arrayBuffer())
      writeAll(ah, buf, pos)
      pos += buf.byteLength
      post({ type: 'progress', received: pos })
    }
    finish(ah, size)
  } catch (e) {
    fail(ah, e)
  }
}

/** Comprueba el tamaño final y cierra el fichero. */
function finish(ah: FileSystemSyncAccessHandle, size: number) {
  ah.flush()
  if (ah.getSize() !== size) throw new Error(`Tamaño incorrecto en disco (${ah.getSize()} de ${size})`)
  ah.close()
  post({ type: 'done' })
}

function fail(ah: FileSystemSyncAccessHandle, e: unknown) {
  try {
    ah.close()
  } catch {
    /* ya cerrado */
  }
  post({ type: 'error', message: e instanceof Error ? e.message : String(e) })
}

self.onmessage = (e: MessageEvent<WorkerIn>) => {
  const m = e.data
  if (m.type === 'start') void runStart(m)
  else if (m.type === 'import') void runImport(m)
}
