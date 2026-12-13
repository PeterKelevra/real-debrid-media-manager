import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  // libmedia carga sus fragmentos (chunks) en diferido: no debe pre-empaquetarse o esos chunks dan 404
  optimizeDeps: { exclude: ['@libmedia/avplayer'] },
})
