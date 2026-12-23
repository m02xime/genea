// Routage minimal par hash : #/fiche/I12, #/arbre/I12, #/noms/DUPONT…
// Le bouton « précédent » du navigateur fonctionne donc naturellement.

import { useEffect, useLayoutEffect, useState, type RefObject } from 'react'

export interface Route {
  view: string
  arg?: string
}

// Vues dont l'argument est un identifiant GEDCOM (@I12@) : les @ sont omis dans l'URL
const XREF_VIEWS = ['fiche', 'famille', 'arbre', 'descendance', 'sources', 'trajet']

/** Adresse abîmée (copiée à moitié…) : on garde le texte tel quel au lieu de planter. */
function decode(s: string) {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

function parse(): Route {
  const [, view = '', ...rest] = window.location.hash.replace(/^#/, '').split('/')
  let arg = rest.length ? decode(rest.join('/')) : undefined
  if (arg && XREF_VIEWS.includes(view) && !arg.startsWith('@')) arg = `@${arg}@`
  return { view: view || 'accueil', arg }
}

export function useRoute(): Route {
  const [route, setRoute] = useState(parse)
  useEffect(() => {
    const on = () => setRoute(parse())
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  return route
}

export function href(view: string, arg?: string) {
  if (arg !== undefined && XREF_VIEWS.includes(view)) arg = arg.replace(/^@(.*)@$/, '$1')
  return `#/${view}${arg !== undefined ? '/' + encodeURIComponent(arg) : ''}`
}

export function go(view: string, arg?: string) {
  window.location.hash = href(view, arg)
}

// ——— Défilement ———

const positions = new Map<string, number>()
let entry = 0
/** note la position de la page affichée */
let leaving: (() => void) | undefined
// Écouteur posé au chargement, donc appelé avant celui de useRoute, qui remplace aussitôt le contenu
window.addEventListener('hashchange', () => leaving?.())

/**
 * Une nouvelle page s'affiche depuis le haut ; en revenant en arrière, on retrouve l'endroit où l'on était.
 * Chaque entrée de l'historique reçoit un identifiant : s'il existe déjà, c'est un retour.
 */
export function useScrollMemory(ref: RefObject<HTMLElement>, route: Route, ready: boolean) {
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !ready) return
    let key: string | undefined = window.history.state?.entry
    if (!key) {
      key = `${Date.now().toString(36)}-${entry++}`
      window.history.replaceState({ ...window.history.state, entry: key }, '')
    }
    const id = key
    el.scrollTop = positions.get(id) ?? 0
    leaving = () => positions.set(id, el.scrollTop)
  }, [route, ready]) // eslint-disable-line react-hooks/exhaustive-deps
}
