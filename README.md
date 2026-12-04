# RD Media Manager

PWA personal, pensada primero para móvil, para gestionar tu cuenta de **Real-Debrid** (inspirada en Debrid Media Manager).

## Stack
React 19 · Vite · TypeScript · TanStack Query v5 (con caché persistida) · React Router · Zustand (ajustes persistidos) · Tailwind CSS v4

## Funcionalidades
- **Login con API token** (https://real-debrid.com/apitoken). Se guarda solo en `localStorage`.
- **Biblioteca**: listado completo, con filtros por estado, búsqueda, orden, progreso en vivo, selección múltiple y borrado en lote, y opción de añadir magnets, hashes o archivos `.torrent`.
- **Detalle de torrent**: archivos, cambio de selección (reinserta el torrent), reinsertar, copiar o compartir el magnet, y borrar.
- **Por archivo**: reproducir (navegador, VLC, Infuse, Outplayer, nPlayer o MX Player), streaming HLS transcodificado por RD, descargar, y copiar o compartir el enlace.
- **Buscar**: películas y series (Cinemeta) o un id de IMDb, con temporadas y episodios, y torrents de Torrentio filtrados por calidad y ordenados por calidad, seeds o tamaño. Se pueden añadir con un toque, o añadir solo el episodio de un pack.
- **Descargas**: historial de enlaces desrestringidos.
- **Cuenta y ajustes**: días de premium, puntos, selección de archivos por defecto, modo "solo instantáneos", reproductor y URL del addon de búsqueda.

## Desarrollo
```bash
npm install
npm run dev      # expuesto en la red local (--host) para probar desde el móvil
npm run build    # genera dist/ estático (HashRouter: vale cualquier hosting estático)
```

## Despliegue
Cada push a `main` compila la app y la publica en GitHub Pages (`.github/workflows/deploy.yml`).
URL: https://peterkelevra.github.io/real-debrid-media-manager/

## Proxy de Real-Debrid (obligatorio para la web publicada)
La API de Real-Debrid solo admite CORS desde `localhost`. La web publicada usa un
Cloudflare Worker propio (`worker/`) que reenvía las llamadas a `api.real-debrid.com`:
solo acepta orígenes permitidos, no guarda nada y en `/unrestrict/link` añade tu IP
pública para que los enlaces se generen para ti.

```bash
cd worker
npx wrangler login     # una vez
npx wrangler deploy    # devuelve https://rd-proxy.<tu-subdominio>.workers.dev
```
Después guarda esa URL como variable del repo `RD_PROXY_URL`
(Settings → Secrets and variables → Actions → Variables) y vuelve a desplegar.
También se puede poner a mano en la app: login → "Conexión avanzada", o Cuenta → Conexión.
