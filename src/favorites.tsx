// Personnes favorites : épinglées en haut de la liste des personnes.
// Choix de travail personnel, jamais écrit dans le fichier GEDCOM (il n'a pas à partir dans les
// exports ni chez les personnes avec qui l'arbre est partagé) :
// - mémorisé dans ce navigateur, pour chaque arbre de la bibliothèque (« fav:<id local> ») ;
// - si l'arbre est synchronisé et qu'on est connecté, aussi dans le compte, pour le retrouver
//   sur les autres appareils (la modification la plus récente l'emporte).

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useAuth } from './cloud/auth'
import { pullFavorites, pushFavorites, type FavoritesEntry } from './cloud/favorites'
import { readBinding } from './cloud/sync'
import { getPref, setPref } from './storage'

interface Favorites {
  has: (personId: string) => boolean
  toggle: (personId: string) => void
  /** dans l'ordre où elles ont été ajoutées */
  ids: string[]
}

const FavoritesContext = createContext<Favorites>({ has: () => false, toggle: () => undefined, ids: [] })
export const useFavorites = () => useContext(FavoritesContext)

const idsKey = (treeId: string) => `fav:${treeId}`
const atKey = (treeId: string) => `favAt:${treeId}`
const PUSH_DELAY = 1000

function read(treeId: string | null): FavoritesEntry {
  if (!treeId) return { ids: [], at: 0 }
  try {
    const v = JSON.parse(getPref(idsKey(treeId)) ?? '[]')
    const ids = Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
    return { ids, at: Number(getPref(atKey(treeId))) || 0 }
  } catch {
    return { ids: [], at: 0 }
  }
}

function write(treeId: string, e: FavoritesEntry) {
  setPref(idsKey(treeId), e.ids.length ? JSON.stringify(e.ids) : null)
  setPref(atKey(treeId), String(e.at))
}

export function FavoritesProvider({ treeId, children }: { treeId: string | null; children: ReactNode }) {
  const { user } = useAuth()
  const [entry, setEntry] = useState(() => read(treeId))
  const entryRef = useRef(entry)
  entryRef.current = entry
  const pushTimer = useRef<number>()

  useEffect(() => setEntry(read(treeId)), [treeId])

  // Un autre onglet ouvert sur le même arbre voit les changements
  useEffect(() => {
    if (!treeId) return
    const on = (e: StorageEvent) => {
      if (e.key === `genea.${idsKey(treeId)}` || e.key === `genea.${atKey(treeId)}`) setEntry(read(treeId))
    }
    window.addEventListener('storage', on)
    return () => window.removeEventListener('storage', on)
  }, [treeId])

  // Synchro avec le compte : à l'ouverture de l'arbre, à la connexion et au retour sur la fenêtre.
  // L'arbre en ligne est relu à chaque fois : il peut avoir été publié entre-temps.
  useEffect(() => {
    if (!treeId || !user) return
    let stopped = false
    const sync = async () => {
      const cloudId = readBinding(treeId)?.treeId
      if (!cloudId) return
      try {
        const remote = await pullFavorites(cloudId)
        if (stopped) return
        const local = entryRef.current
        if (remote && remote.at > local.at) {
          write(treeId, remote)
          setEntry(remote)
        } else if (local.at > (remote?.at ?? -1) && (local.ids.length || remote)) {
          // Favoris de l'appareil plus récents (ou jamais envoyés) : ils partent vers le compte
          await pushFavorites(cloudId, { ids: local.ids, at: local.at || Date.now() })
        }
      } catch {
        /* hors ligne : les favoris de l'appareil restent en place */
      }
    }
    sync()
    window.addEventListener('focus', sync)
    return () => {
      stopped = true
      window.removeEventListener('focus', sync)
    }
  }, [treeId, user?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = useCallback(
    (personId: string) => {
      if (!treeId) return
      const cur = entryRef.current
      const next = { ids: cur.ids.includes(personId) ? cur.ids.filter((x) => x !== personId) : [...cur.ids, personId], at: Date.now() }
      entryRef.current = next
      write(treeId, next)
      setEntry(next)
      // Envoi groupé : plusieurs clics rapprochés ne font qu'un envoi
      window.clearTimeout(pushTimer.current)
      const cloudId = user ? readBinding(treeId)?.treeId : undefined
      // (on envoie `next`, pas l'état courant : un changement d'arbre entre-temps n'y mélange pas l'autre arbre)
      if (cloudId) pushTimer.current = window.setTimeout(() => pushFavorites(cloudId, next).catch(() => undefined), PUSH_DELAY)
    },
    [treeId, user],
  )

  const value = useMemo(() => {
    const set = new Set(entry.ids)
    return { ids: entry.ids, toggle, has: (id: string) => set.has(id) }
  }, [entry, toggle])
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
