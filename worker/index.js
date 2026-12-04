/**
 * Proxy CORS para la API de Real-Debrid.
 *
 * Real-Debrid solo devuelve cabeceras CORS a http://localhost, así que una web
 * publicada (GitHub Pages) no puede llamarle directamente. Este worker:
 *  - solo reenvía a https://api.real-debrid.com/rest/1.0/* (no es un proxy abierto),
 *  - solo acepta peticiones de los orígenes permitidos (ALLOWED_ORIGINS),
 *  - en /unrestrict/link añade la IP pública del usuario (como hace DMM), para que
 *    Real-Debrid genere el enlace para tu IP y no para la de Cloudflare.
 * No guarda nada: el token viaja en la cabecera Authorization y solo se reenvía.
 */

const UPSTREAM = 'https://api.real-debrid.com'

function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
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

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    const origin = request.headers.get('Origin') ?? ''
    const allowed = (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean)
    const originOk = allowed.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)

    if (!originOk) return new Response('Origin not allowed', { status: 403 })
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(origin) })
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
