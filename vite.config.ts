import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

/** Fichiers de public/ utiles sans réseau. */
const PUBLIC = ['exemple.ged', ...['acte-412', 'famille-1957', 'jeanne-1946', 'lucien-1945', 'mariage-1916'].map((n) => `exemple/${n}.jpg`), 'manifest.webmanifest', 'icone-180.png', 'icone-192.png', 'icone-512.png']

/**
 * Écrit sw.js, qui garde l'application sur l'appareil pour l'ouvrir sans réseau.
 * Chaque version a sa propre réserve, remplie d'un bloc : la page et ses fichiers vont toujours ensemble.
 * La nouvelle version prend la suite quand toutes les fenêtres de l'ancienne sont fermées.
 * Les arbres sont déjà dans le navigateur (IndexedDB) ; ni le compte ni le fond de carte ne passent par ici.
 */
function offline(): Plugin {
  return {
    name: 'genea-hors-connexion',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, bundle) {
      const files = Object.keys(bundle).filter((f) => f !== 'index.html' && !f.endsWith('.map')).sort()
      const html = bundle['index.html']
      // Les noms des fichiers contiennent leur empreinte : une autre version donne une autre réserve
      let hash = 5381
      for (const c of files.join() + (html?.type === 'asset' ? String(html.source) : '')) hash = ((hash * 33) ^ c.charCodeAt(0)) >>> 0
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: `const CACHE = 'genea-${hash.toString(36)}'
const FILES = ${JSON.stringify(['./', ...PUBLIC, ...files])}
const PATIENCE = 4000

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'no-cache' })))))
})
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('genea-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

// La page : la version en ligne si le réseau répond, sinon celle de l'appareil
async function page(request) {
  const kept = await (await caches.open(CACHE)).match('./')
  if (!kept) return fetch(request)
  const online = fetch(request).then((r) => (r.ok ? r : kept.clone()), () => kept.clone())
  const late = new Promise((done) => setTimeout(() => done(kept.clone()), PATIENCE))
  return Promise.race([online, late])
}

self.addEventListener('fetch', (e) => {
  const { request } = e
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin) return
  if (request.mode === 'navigate') {
    const home = new URL('./', self.location.href).pathname
    if (url.pathname === home || url.pathname === home + 'index.html') e.respondWith(page(request))
    return
  }
  // ignoreVary : un en-tête « Vary: Origin » du serveur ferait refuser les scripts gardés
  e.respondWith(caches.open(CACHE).then((c) => c.match(request, { ignoreSearch: true, ignoreVary: true })).then((r) => r || fetch(request)))
})
`,
      })
    },
  }
}

// base relative : le build fonctionne depuis n'importe quel sous-dossier du serveur web
export default defineConfig({
  base: './',
  plugins: [react(), offline()],
})
