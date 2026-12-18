// Personnes favorites : épinglées en haut de la liste des personnes.
// Choix de travail personnel : mémorisé dans ce navigateur, pour chaque arbre de la bibliothèque
// (préférence « fav:<id local> »), et non dans le fichier GEDCOM, pour ne pas partir dans les
// exports ni chez les personnes avec qui l'arbre est partagé.

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { getPref, setPref } from './storage'

interface Favorites {
  has: (personId: string) => boolean
  toggle: (personId: string) => void
  /** dans l'ordre où elles ont été ajoutées */
  ids: string[]
}

const FavoritesContext = createContext<Favorites>({ has: () => false, toggle: () => undefined, ids: [] })
export const useFavorites = () => useContext(FavoritesContext)

const key = (treeId: string) => `fav:${treeId}`

function read(treeId: string | null): string[] {
  if (!treeId) return []
  try {
    const v = JSON.parse(getPref(key(treeId)) ?? '[]')
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

export function FavoritesProvider({ treeId, children }: { treeId: string | null; children: ReactNode }) {
  const [ids, setIds] = useState(() => read(treeId))
  useEffect(() => setIds(read(treeId)), [treeId])

  // Un autre onglet ouvert sur le même arbre voit les changements
  useEffect(() => {
    if (!treeId) return
    const on = (e: StorageEvent) => {
      if (e.key === `genea.${key(treeId)}`) setIds(read(treeId))
    }
    window.addEventListener('storage', on)
    return () => window.removeEventListener('storage', on)
  }, [treeId])

  const toggle = useCallback(
    (personId: string) => {
      if (!treeId) return
      setIds((cur) => {
        const next = cur.includes(personId) ? cur.filter((x) => x !== personId) : [...cur, personId]
        setPref(key(treeId), next.length ? JSON.stringify(next) : null)
        return next
      })
    },
    [treeId],
  )

  const value = useMemo(() => {
    const set = new Set(ids)
    return { ids, toggle, has: (id: string) => set.has(id) }
  }, [ids, toggle])
  return <FavoritesContext.Provider value={value}>{children}</FavoritesContext.Provider>
}

/** Étoile qui ajoute ou retire une personne des favoris. */
export function FavoriteStar({ personId, name, className = '' }: { personId: string; name: string; className?: string }) {
  const fav = useFavorites()
  const on = fav.has(personId)
  return (
    <button
      type="button"
      className={`fav-star ${on ? 'on' : ''} ${className}`}
      aria-pressed={on}
      title={on ? `Retirer ${name} des favoris` : `Ajouter ${name} aux favoris : en haut de la liste des personnes`}
      aria-label={on ? `Retirer ${name} des favoris` : `Ajouter ${name} aux favoris`}
      onClick={(e) => {
        // Dans la liste, l'étoile est dans le lien de la personne : ne pas l'ouvrir
        e.preventDefault()
        e.stopPropagation()
        fav.toggle(personId)
      }}
    >
      {on ? '★' : '☆'}
    </button>
  )
}
