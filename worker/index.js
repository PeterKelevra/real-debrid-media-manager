/**
 * Proxy CORS para la API de Real-Debrid.
 *
 * Real-Debrid solo devuelve cabeceras CORS a http://localhost, así que una web
 * publicada (GitHub Pages) no puede llamarle directamente. Este worker:
 *  - solo reenvía a https://api.real-debrid.com/rest/1.0/* (no es un proxy abierto),
 *  - solo acepta peticiones de los orígenes permitidos (ALLOWED_ORIGINS),
 *  - en /unrestrict/link añade la IP pública del usuario (como hace DMM), para que
 *    Real-Debrid genere el enlace para tu IP y no para la de Cloudflare.
 *  - /dmm/api/stremio/links (solo GET) lista tus casts de DMM Cast, que DMM no
 *    expone a CORS. Es la única ruta de DMM que se reenvía.
 *  - /stream?u=<enlace> (GET/HEAD, con Range) reenvía el archivo descargado de
 *    Real-Debrid añadiendo CORS, para reproducirlo con libmedia. Solo acepta hosts
 *    *.real-debrid.com por https.
 *  - /dav?u=<URL del WebDAV> (PROPFIND, GET, HEAD) para DavPlayer web: reenvía Authorization
 *    (Basic), Depth y Range solo a dav.real-debrid.com, y sigue la redirección del GET al
 *    servidor de descarga sin reenviarle la contraseña. Mismo arreglo de Range que /stream.
 * No guarda nada: el token viaja en la cabecera Authorization y solo se reenvía.
 */

const UPSTREAM = 'https://api.real-debrid.com'
const DMM_LINKS = 'https://debridmediamanager.com/api/stremio/links'

function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS, PROPFIND',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Range, Depth',
    'Access-Control-Expose-Headers': 'X-Total-Count',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  }
}

function isPublicIpv4(ip) {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return false
  const [a, b] = ip.split('.').map(Number)
  return !(
    a === 0 || a === 10 || a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  )
}

/** Devuelve solo los bytes [from, to] de un cuerpo que empieza en 0 (streaming, sin cargarlo entero). */
function sliceBody(body, from, to) {
  const reader = body.getReader()
  let pos = 0
  return new ReadableStream({
    async pull(controller) {
      const { done, value } = await reader.read()
      if (done) return controller.close()
      const start = pos
      const end = pos + value.byteLength
      pos = end
      const s = Math.max(start, from)
      const e = Math.min(end, to + 1)
      if (s < e) controller.enqueue(value.subarray(s - start, e - start))
      if (end > to) {
        controller.close()
        reader.cancel().catch(() => {})
      }
    },
    cancel() {
      reader.cancel().catch(() => {})
    },
  })
}

/** Hosts WebDAV a los que reenvía /dav. */
const DAV_HOSTS = ['dav.real-debrid.com']

/**
 * Petición siguiendo las redirecciones a mano: Authorization solo va al host original
 * (el servidor de descarga al que redirige Real-Debrid no la necesita).
 */
async function davFetch(target, init) {
  let url = target
  const originHost = new URL(target).host
  for (let i = 0; i < 5; i++) {
    const headers = new Headers(init.headers)
    if (new URL(url).host !== originHost) headers.delete('Authorization')
    const res = await fetch(url, { ...init, headers, redirect: 'manual' })
    const loc = res.headers.get('Location')
    if (![301, 302, 303, 307, 308].includes(res.status) || !loc) return res
    await res.body?.cancel()
    const next = new URL(loc, url)
    if (next.protocol !== 'https:') return new Response('Redirect not allowed', { status: 502 })
    url = next.toString()
  }
  return new Response('Too many redirects', { status: 508 })
}

async function handleDav(request, url, origin) {
  const cors = corsHeaders(origin)
  if (!['PROPFIND', 'GET', 'HEAD'].includes(request.method)) return new Response('Method not allowed', { status: 405, headers: cors })
  let target
  try {
    target = new URL(url.searchParams.get('u') ?? '')
  } catch {
    return new Response('Bad url', { status: 400, headers: cors })
  }
  if (target.protocol !== 'https:' || !DAV_HOSTS.includes(target.hostname)) {
    return new Response(`Host not allowed: ${target.hostname}`, { status: 403, headers: cors })
  }
  const headers = new Headers()
  for (const h of ['Authorization', 'Depth', 'Range', 'Content-Type']) {
    const v = request.headers.get(h)
    if (v) headers.set(h, v)
  }
  const body = request.method === 'PROPFIND' ? await request.arrayBuffer() : undefined
  const init = { method: request.method, headers, body }
  const range = request.headers.get('Range')
  let up = await davFetch(target.toString(), init)
  // Real-Debrid a veces responde 200 (fichero entero) a una petición con Range: se reintenta
  for (let i = 0; range && up.status === 200 && request.method === 'GET' && i < 2; i++) {
    await up.body?.cancel()
    up = await davFetch(target.toString(), init)
  }
  const out = new Headers(cors)
  out.set('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges, Content-Type, Last-Modified, ETag')
  if (range && up.status === 200 && request.method === 'GET') {
    const parsed = /^bytes=(\d+)-(\d*)$/.exec(range)
    const total = Number(up.headers.get('Content-Length') ?? 0)
    if (parsed && total > 0) {
      const from = Number(parsed[1])
      const to = Math.min(parsed[2] ? Number(parsed[2]) : total - 1, total - 1)
      if (from <= to) {
        out.set('Content-Type', up.headers.get('Content-Type') ?? 'application/octet-stream')
        out.set('Accept-Ranges', 'bytes')
        out.set('Content-Range', `bytes ${from}-${to}/${total}`)
        out.set('Content-Length', String(to - from + 1))
        return new Response(sliceBody(up.body, from, to), { status: 206, headers: out })
      }
    }
  }
  // fetch descomprime gzip/br: el Content-Length original ya no vale y truncaría la respuesta
  const compressed = !!up.headers.get('Content-Encoding')
  for (const h of ['Content-Type', 'Content-Length', 'Content-Range', 'Accept-Ranges', 'Last-Modified', 'ETag']) {
    const v = up.headers.get(h)
    if (v && !(compressed && h === 'Content-Length')) out.set(h, v)
  }
  // No se reenvía WWW-Authenticate: haría que el navegador mostrara su diálogo de contraseña
  return new Response(up.body, { status: up.status, headers: out })
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    const origin = request.headers.get('Origin') ?? ''
    const allowed = (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean)
    const originOk = allowed.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)

    if (!originOk) return new Response('Origin not allowed', { status: 403 })
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(origin) })
    if (url.pathname === '/dav') return handleDav(request, url, origin)
    if (url.pathname === '/stream') {
      if (!['GET', 'HEAD'].includes(request.method)) return new Response('Method not allowed', { status: 405, headers: corsHeaders(origin) })
      let target
      try {
        target = new URL(url.searchParams.get('u') ?? '')
      } catch {
        return new Response('Bad url', { status: 400, headers: corsHeaders(origin) })
      }
      const host = target.hostname
      if (target.protocol !== 'https:' || !(host === 'real-debrid.com' || host.endsWith('.real-debrid.com'))) {
        return new Response('Host not allowed', { status: 403, headers: corsHeaders(origin) })
      }
      const headers = new Headers()
      const range = request.headers.get('Range')
      if (range) headers.set('Range', range)
      // Real-Debrid a veces responde 200 (archivo entero) a una petición con Range: se reintenta
      let up = await fetch(target.toString(), { method: request.method, headers })
      for (let i = 0; range && up.status === 200 && request.method === 'GET' && i < 2; i++) {
        await up.body?.cancel()
        up = await fetch(target.toString(), { method: request.method, headers })
      }
      const out = new Headers(corsHeaders(origin))
      out.set('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges, Content-Type, X-Total-Count')
      // Si sigue llegando 200 a un rango, se recorta el cuerpo y se responde 206 correcto
      if (range && up.status === 200 && request.method === 'GET') {
        const parsed = /^bytes=(\d+)-(\d*)$/.exec(range)
        const total = Number(up.headers.get('Content-Length') ?? 0)
        if (parsed && total > 0) {
          const from = Number(parsed[1])
          const to = Math.min(parsed[2] ? Number(parsed[2]) : total - 1, total - 1)
          if (from <= to) {
            out.set('Content-Type', up.headers.get('Content-Type') ?? 'application/octet-stream')
            out.set('Accept-Ranges', 'bytes')
            out.set('Content-Range', `bytes ${from}-${to}/${total}`)
            out.set('Content-Length', String(to - from + 1))
            return new Response(sliceBody(up.body, from, to), { status: 206, headers: out })
          }
        }
      }
      for (const h of ['Content-Type', 'Content-Length', 'Content-Range', 'Accept-Ranges', 'Last-Modified', 'ETag']) {
        const v = up.headers.get(h)
        if (v) out.set(h, v)
      }
      return new Response(up.body, { status: up.status, headers: out })
    }
    if (url.pathname === '/dmm/api/stremio/links') {
      if (request.method !== 'GET') return new Response('Method not allowed', { status: 405, headers: corsHeaders(origin) })
      const auth = request.headers.get('Authorization')
      if (!auth) return new Response('Missing token', { status: 401, headers: corsHeaders(origin) })
      const up = await fetch(DMM_LINKS, { headers: { Authorization: auth } })
      const out = new Headers(corsHeaders(origin))
      const ct = up.headers.get('Content-Type')
      if (ct) out.set('Content-Type', ct)
      return new Response(up.body, { status: up.status, headers: out })
    }

    if (!url.pathname.startsWith('/rest/1.0/')) {
      return new Response('Not found', { status: 404, headers: corsHeaders(origin) })
    }

    const headers = new Headers()
    const auth = request.headers.get('Authorization')
    if (auth) headers.set('Authorization', auth)
    const type = request.headers.get('Content-Type')
    if (type) headers.set('Content-Type', type)

    let body = ['GET', 'HEAD'].includes(request.method) ? undefined : await request.arrayBuffer()

    // Enlaces generados para la IP del usuario, no para la del worker
    if (url.pathname === '/rest/1.0/unrestrict/link' && request.method === 'POST' && body) {
      const ip = request.headers.get('CF-Connecting-IP') ?? ''
      const params = new URLSearchParams(new TextDecoder().decode(body))
      if (isPublicIpv4(ip) && !params.has('ip')) params.set('ip', ip)
      body = params.toString()
      headers.set('Content-Type', 'application/x-www-form-urlencoded')
    }

    const upstream = await fetch(UPSTREAM + url.pathname + url.search, {
      method: request.method,
      headers,
      body,
    })

    const out = new Headers(corsHeaders(origin))
    for (const h of ['Content-Type', 'X-Total-Count']) {
      const v = upstream.headers.get(h)
      if (v) out.set(h, v)
    }
    return new Response(upstream.body, { status: upstream.status, headers: out })
  },
}
