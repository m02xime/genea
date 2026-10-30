// Routage minimal par hash : #/fiche/I12, #/arbre/I12, #/noms/DUPONT…
// Le bouton « précédent » du navigateur fonctionne donc naturellement.

import { useEffect, useState } from 'react'

export interface Route {
  view: string
  arg?: string
}

// Vues dont l'argument est un identifiant GEDCOM (@I12@) : les @ sont omis dans l'URL
const XREF_VIEWS = ['fiche', 'arbre', 'descendance', 'sources']

function parse(): Route {
  const [, view = '', ...rest] = window.location.hash.replace(/^#/, '').split('/')
  let arg = rest.length ? decodeURIComponent(rest.join('/')) : undefined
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
