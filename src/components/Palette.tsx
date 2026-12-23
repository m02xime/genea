import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { lifespan, normalize, splitPlace, type Person } from '../gedcom/model'
import { go } from '../router'
import { searchPersons } from '../search'
import { SexDot, useDb } from './common'
import { Icon, type IconName } from './Icon'

export interface Command {
  label: string
  /** autres mots qui mènent à cette commande */
  words?: string
  icon: IconName
  run: () => void
}

interface Item {
  key: string
  group: string
  content: ReactNode
  /** alt : ouvrir l'ascendance plutôt que la fiche */
  run: (alt: boolean) => void
}

/** Recherche rapide façon « palette de commandes » (Ctrl+K ou /) : personnes, noms, lieux et actions. */
export function Palette({ recent, commands, onClose }: { recent: string[]; commands: Command[]; onClose: () => void }) {
  const db = useDb()
  const [q, setQ] = useState('')
  const [cursor, setCursor] = useState(0)
  const input = useRef<HTMLInputElement>(null)

  const items = useMemo(() => {
    const person = (p: Person, group: string): Item => ({
      key: group + p.id,
      group,
      run: (alt) => go(alt ? 'arbre' : 'fiche', p.id),
      content: (
        <>
          <SexDot sex={p.sex} />
          <span className="palette-name">
            {p.given} <b>{p.surname}</b>
          </span>
          <span className="muted">{lifespan(p)}</span>
          {p.birth?.place && <span className="muted palette-place">{splitPlace(p.birth.place).name}</span>}
        </>
      ),
    })
    const command = (c: Command): Item => ({
      key: 'cmd' + c.label,
      group: 'Actions',
      run: c.run,
      content: (
        <>
          <Icon name={c.icon} size={16} />
          <span className="palette-name">{c.label}</span>
        </>
      ),
    })
    const n = normalize(q.trim())
    if (!n) {
      const seen = recent.map((id) => db.persons.get(id)).filter((p): p is Person => !!p)
      return [...seen.map((p) => person(p, 'Vues récemment')), ...commands.map(command)]
    }
    const index = (map: Map<string, unknown[]>, view: string, group: string) =>
      [...map.entries()]
        .filter(([k]) => normalize(k).startsWith(n))
        .sort((a, b) => b[1].length - a[1].length)
        .slice(0, 3)
        .map(
          ([k, refs]): Item => ({
            key: view + k,
            group,
            run: () => go(view, k),
            content: (
              <>
                <Icon name="list" size={16} />
                <span className="palette-name">{view === 'lieux' ? splitPlace(k).name : k}</span>
                <span className="muted small">
                  {refs.length} {view === 'lieux' ? 'événement' : 'personne'}
                  {refs.length > 1 ? 's' : ''}
                </span>
              </>
            ),
          }),
        )
    const matches = (c: Command) => normalize(`${c.label} ${c.words ?? ''}`).split(/\s+/).some((w) => w.startsWith(n))
    return [
      ...searchPersons(db.personList, q, 40).map((p) => person(p, 'Personnes')),
      ...index(db.surnames, 'noms', 'Patronymes'),
      ...index(db.places, 'lieux', 'Lieux'),
      ...(n.length > 1 ? commands.filter(matches).map(command) : []),
    ]
  }, [db, q, recent, commands])

  useEffect(() => input.current?.focus(), [])
  useEffect(() => setCursor(0), [q])

  const open = (item: Item, alt: boolean) => {
    onClose()
    item.run(alt)
  }

  return (
    <div className="palette-backdrop" onMouseDown={onClose}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Rechercher" onMouseDown={(e) => e.stopPropagation()}>
        <input
          ref={input}
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={items[cursor] && `palette-${cursor}`}
          aria-label="Rechercher une personne, un nom, un lieu ou une action"
          placeholder="Personne, nom, lieu ou action…"
          autoComplete="off"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onClose()
            else if (e.key === 'ArrowDown') { e.preventDefault(); setCursor((c) => Math.min(items.length - 1, c + 1)) }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setCursor((c) => Math.max(0, c - 1)) }
            else if (e.key === 'Tab') e.preventDefault()
            else if (e.key === 'Enter' && items[cursor]) { e.preventDefault(); open(items[cursor], e.altKey) }
          }}
        />
        <div className="palette-results" id="palette-list" role="listbox">
          {items.map((it, i) => (
            <div key={it.key}>
              {it.group !== items[i - 1]?.group && <div className="place-group">{it.group}</div>}
              <div
                id={`palette-${i}`}
                role="option"
                aria-selected={i === cursor}
                className={`palette-item ${i === cursor ? 'cursor' : ''}`}
                onMouseMove={() => i !== cursor && setCursor(i)}
                onClick={(e) => open(it, e.altKey)}
                ref={i === cursor ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
              >
                {it.content}
              </div>
            </div>
          ))}
          {!items.length && <div className="palette-empty">Aucun résultat pour « {q} »</div>}
        </div>
        <div className="palette-foot muted small">
          <kbd>↑</kbd> <kbd>↓</kbd> choisir · <kbd>↵</kbd> ouvrir · <kbd>Alt</kbd>+<kbd>↵</kbd> ascendance · <kbd>Échap</kbd> fermer
        </div>
      </div>
    </div>
  )
}
