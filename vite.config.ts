import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// base relative : le build fonctionne depuis n'importe quel sous-dossier du serveur web
export default defineConfig({
  base: './',
  plugins: [react()],
})
