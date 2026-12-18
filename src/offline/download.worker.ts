/// <reference lib="webworker" />
/**
 * Descarga un archivo a OPFS (almacenamiento privado del navegador) con una sola petición de rango.
 * Se escribe con createSyncAccessHandle, que solo funciona dentro de un worker.
 *
 * Pausa y reanudación: se escribe en orden y según llegan los datos, así que lo que hay en disco es
 * siempre correcto. Pausar aborta la petición y al reanudar se pide desde el tamaño del
 * archivo en disco hasta el final, sin volver a pedir nada de lo ya descargado.
 */

export interface StartMessage {
  type: 'start'
  /** Nombre del fichero en OPFS (ya saneado). */
  name: string
  /** Enlace que sirve el archivo con Range (el proxy /stream). */
  url: string
  /** Tamaño total en bytes. */
  size: number
  /** true = continuar desde lo que ya hay en disco; false = empezar de cero. */
  resume: boolean
}

export type WorkerIn = StartMessage | { type: 'pause' }

export type WorkerOut =
  | { type: 'progress'; received: number }
  | { type: 'done' }
  | { type: 'paused'; received: number }
  | { type: 'error'; message: string; received: number }

/** Cada cuántos bytes se asegura en disco lo descargado. */
const FLUSH_EVERY = 32 * 1024 * 1024

const controller = new AbortController()
let paused = false

async function run({ name, url, size, resume }: StartMessage) {
  const root = await navigator.storage.getDirectory()
  const dir = await root.getDirectoryHandle('offline', { create: true })
  const fh = await dir.getFileHandle(name, { create: true })
  const ah = await fh.createSyncAccessHandle()
  let pos = 0
  let lastPost = 0
  try {
    if (resume && ah.getSize() <= size) pos = ah.getSize()
    else ah.truncate(0)
    if (pos < size) {
      // Una sola petición desde donde se quedó hasta el final, como las apps nativas.
      // Sin reintentos: cada intento cuenta como tráfico frente al límite del hoster
      const res = await fetch(url, { headers: { Range: `bytes=${pos}-` }, signal: controller.signal })
      // 206 = rango correcto. Un 200 significaría que el servidor ignora el rango (no se puede reanudar)
      if (res.status !== 206) throw new Error(`El servidor respondió ${res.status} en lugar de 206`)
      if (!res.body) throw new Error('Respuesta vacía')
      const reader = res.body.getReader()
      let flushed = pos
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (pos + value.byteLength > size) throw new Error('El servidor envió más datos de los pedidos')
        // write() puede escribir menos bytes de los pedidos: se repite hasta completar
        let written = 0
        while (written < value.byteLength) {
          const n = ah.write(value.subarray(written), { at: pos + written })
          if (n <= 0) throw new Error('Escritura incompleta en disco')
          written += n
        }
        pos += value.byteLength
        // Se asegura en disco cada cierto tramo, por si la app se cierra a mitad
        if (pos - flushed >= FLUSH_EVERY) {
          ah.flush()
          flushed = pos
        }
        if (Date.now() - lastPost > 250) {
          lastPost = Date.now()
          post({ type: 'progress', received: pos })
        }
      }
      if (pos !== size) throw new Error('La descarga se cortó antes de terminar')
    }
    ah.flush()
    // Comprobación final: el archivo en disco debe tener exactamente el tamaño esperado
    if (ah.getSize() !== size) throw new Error(`Tamaño incorrecto en disco (${ah.getSize()} de ${size})`)
    ah.close()
    post({ type: 'done' })
  } catch (e) {
    try {
      ah.flush()
      ah.close()
    } catch {
      /* ya cerrado */
    }
    if (paused) {
      post({ type: 'paused', received: pos })
    } else {
      const message = e instanceof Error ? e.message : String(e)
      const lost = message === 'Failed to fetch' || message === 'Load failed'
      post({ type: 'error', message: lost ? 'Se ha perdido la conexión' : message, received: pos })
    }
  }
}

function post(m: WorkerOut) {
  self.postMessage(m)
}

self.onmessage = (e: MessageEvent<WorkerIn>) => {
  if (e.data.type === 'start') {
    // Fallos al abrir el archivo (OPFS no disponible, modo privado…) también se notifican
    run(e.data).catch((err: unknown) =>
      post({ type: 'error', message: err instanceof Error ? err.message : String(err), received: 0 }),
    )
  } else if (e.data.type === 'pause') {
    paused = true
    controller.abort()
  }
}
