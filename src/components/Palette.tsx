import { useEffect, useMemo, useRef, useState } from 'react'
import { lifespan, splitPlace } from '../gedcom/model'
import { go } from '../router'
import { searchPersons } from '../search'
import { SexDot, useDb } from './common'

/** Recherche rapide façon « palette de commandes » (Ctrl+K ou /). */
export function Palette({ onClose }: { onClose: () => void }) {
  const db = useDb()
  const [q, setQ] = useState('')
  const [cursor, setCursor] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const results = useMemo(() => (q.trim() ? searchPersons(db.personList, q, 50) : []), [db, q])

  useEffect(() => input.current?.focus(), [])
  useEffect(() => setCursor(0), [q])

  const open = (id: string, view = 'fiche') => {
    go(view, id)
    onClose()
  }

  return (
    <div className="palette-backdrop" onMouseDown={onClose}>
      <div className="palette" onMouseDown={(e) => e.stopPropagation()}>
        <input
          ref={input}
          placeholder="Rechercher une personne…  (ex. « martin jean 1850 »)"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onClose()
            else if (e.key === 'ArrowDown') { e.preventDefault(); setCursor((c) => Math.min(results.length - 1, c + 1)) }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setCursor((c) => Math.max(0, c - 1)) }
            else if (e.key === 'Enter' && results[cursor]) open(results[cursor].id, e.altKey ? 'arbre' : 'fiche')
          }}
        />
        <div className="palette-results">
          {results.map((p, i) => (
            <div
              key={p.id}
              className={`palette-item ${i === cursor ? 'cursor' : ''}`}
              onMouseEnter={() => setCursor(i)}
              onClick={() => open(p.id)}
              ref={i === cursor ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
            >
              <SexDot sex={p.sex} />
              <span className="palette-name">
                {p.given} <b>{p.surname}</b>
              </span>
              <span className="muted">{lifespan(p)}</span>
              {p.birth?.place && <span className="muted palette-place">{splitPlace(p.birth.place).name}</span>}
            </div>
          ))}
          {q.trim() && !results.length && <div className="palette-empty">Aucun résultat</div>}
          {!q.trim() && (
            <div className="palette-empty">
              Tapez un nom, un prénom ou une année. <kbd>↵</kbd> ouvre la fiche, <kbd>Alt</kbd>+<kbd>↵</kbd> l’arbre.
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
