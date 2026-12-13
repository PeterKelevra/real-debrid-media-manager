import { execSync } from 'node:child_process'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Versión de la build: commit corto y fecha, para saber qué se está cargando (p. ej. en el iPhone)
function gitHash(): string {
  try {
    return execSync('git rev-parse --short HEAD').toString().trim()
  } catch {
    return 'sin git'
  }
}

export default defineConfig({
  base: './',
  define: {
    __BUILD_INFO__: JSON.stringify(`${gitHash()} · ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`),
  },
  plugins: [react(), tailwindcss()],
  // libmedia carga sus fragmentos (chunks) en diferido: no debe pre-empaquetarse o esos chunks dan 404
  optimizeDeps: { exclude: ['@libmedia/avplayer'] },
})
