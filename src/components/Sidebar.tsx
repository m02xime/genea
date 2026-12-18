import { useEffect, useMemo, useRef, useState } from 'react'
import { FavoriteStar, useFavorites } from '../favorites'
import { fullName, lifespan } from '../gedcom/model'
import { go, href } from '../router'
import { searchPersons } from '../search'
import { SexDot, useDb } from './common'

const ROW = 46

/** Liste de tous les individus, filtrable, virtualisée (fluide même avec des dizaines de milliers de personnes). */
export function Sidebar({ currentId, view }: { currentId?: string; view: string }) {
  const db = useDb()
  const [q, setQ] = useState('')
  const [cursor, setCursor] = useState(0)
  const [scroll, setScroll] = useState(0)
  const [height, setHeight] = useState(600)
  const box = useRef<HTMLDivElement>(null)

  const fav = useFavorites()
  // Favoris en tête (dans l'ordre de la recherche), puis le reste de la liste
  const { results, favCount } = useMemo(() => {
    const found = searchPersons(db.personList, q)
    const favs = found.filter((p) => fav.has(p.id))
    return { results: favs.length ? [...favs, ...found.filter((p) => !fav.has(p.id))] : found, favCount: favs.length }
  }, [db, q, fav])
  const target = view === 'arbre' || view === 'descendance' ? view : 'fiche'

  useEffect(() => setCursor(0), [q])

  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setHeight(el.clientHeight))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Garder la personne affichée visible dans la liste
  useEffect(() => {
    const el = box.current
    if (!el || !currentId) return
    const i = results.findIndex((p) => p.id === currentId)
    if (i < 0) return
    const top = i * ROW
    if (top < el.scrollTop || top + ROW > el.scrollTop + el.clientHeight) el.scrollTop = top - el.clientHeight / 2
  }, [currentId, results])

  const moveCursor = (i: number) => {
    const n = Math.max(0, Math.min(results.length - 1, i))
    setCursor(n)
    const el = box.current
    if (el) {
      if (n * ROW < el.scrollTop) el.scrollTop = n * ROW
      else if ((n + 1) * ROW > el.scrollTop + el.clientHeight) el.scrollTop = (n + 1) * ROW - el.clientHeight
    }
  }

  const first = Math.max(0, Math.floor(scroll / ROW) - 5)
  const last = Math.min(results.length, Math.ceil((scroll + height) / ROW) + 5)

  return (
    <aside className="sidebar">
      <div className="sidebar-search">
        <input
          id="sidebar-filter"
          type="search"
          placeholder="Filtrer : nom, prénom, année…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); moveCursor(cursor + 1) }
            else if (e.key === 'ArrowUp') { e.preventDefault(); moveCursor(cursor - 1) }
            else if (e.key === 'Enter' && results[cursor]) go(target, results[cursor].id)
            else if (e.key === 'Escape') { setQ(''); (e.target as HTMLInputElement).blur() }
          }}
        />
        <div className="sidebar-count">
          {results.length.toLocaleString('fr-FR')} personne{results.length > 1 ? 's' : ''}
          {favCount > 0 && ` · ${favCount} favori${favCount > 1 ? 's' : ''} en tête`}
        </div>
      </div>
      <div className="sidebar-list" ref={box} onScroll={(e) => setScroll(e.currentTarget.scrollTop)}>
        <div style={{ height: results.length * ROW, position: 'relative' }}>
          {results.slice(first, last).map((p, k) => {
            const i = first + k
            return (
              <a
                key={p.id}
                href={href(target, p.id)}
                className={`row ${p.id === currentId ? 'active' : ''} ${i === cursor && q ? 'cursor' : ''} ${i < favCount ? 'fav' : ''} ${i === favCount - 1 ? 'fav-last' : ''}`}
                style={{ top: i * ROW, height: ROW }}
              >
                <SexDot sex={p.sex} />
                <span className="row-text">
                  <span className="row-name">
                    <b>{p.surname || '—'}</b> {p.given}
                  </span>
                  <span className="row-life">{lifespan(p)}</span>
                </span>
                <FavoriteStar personId={p.id} name={fullName(p)} />
              </a>
            )
          })}
        </div>
      </div>
    </aside>
  )
}
