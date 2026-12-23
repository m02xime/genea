import { useState, type ReactNode } from 'react'
import { de, unionsOf, type Person } from '../gedcom/model'
import { href } from '../router'
import { getPref, setPref } from '../storage'
import { Empty, EventLine, PersonChip, useDb } from './common'
import { DescentPlan } from './RelativeTrees'

function countDescendants(db: ReturnType<typeof useDb>, p: Person, seen = new Set<string>()): number {
  let n = 0
  for (const u of unionsOf(db, p)) {
    for (const c of u.children) {
      if (seen.has(c.id)) continue
      seen.add(c.id)
      n += 1 + countDescendants(db, c, seen)
    }
  }
  return n
}

/** `number` : numéro d'Aboville (1.2.3 = 3e enfant du 2e enfant du 1er enfant), tous mariages confondus. */
function Node({ p, depth, openDepth, path, number = '' }: { p: Person; depth: number; openDepth: number; path: Set<string>; number?: string }) {
  const db = useDb()
  const unions = unionsOf(db, p)
  const hasChildren = unions.some((u) => u.children.length)
  const order = unions.flatMap((u) => u.children)
  const [open, setOpen] = useState(depth < openDepth)

  return (
    <li className="desc-node">
      <div className="desc-row">
        {hasChildren ? (
          <button className="toggle" onClick={() => setOpen(!open)} aria-label={open ? 'Replier' : 'Déplier'}>
            {open ? '▾' : '▸'}
          </button>
        ) : (
          <span className="toggle-spacer" />
        )}
        <span className="gen-badge" title={`Génération ${depth + 1}${number ? `, numéro d’Aboville ${number}` : ''}`}>
          {number || 'G1'}
        </span>
        <PersonChip p={p} view="descendance" />
        {unions.map((u) => u.spouse && (
          <span className="desc-spouse" key={u.family.id}>
            <span className="muted">∞</span> <PersonChip p={u.spouse} />
          </span>
        ))}
      </div>
      {open && hasChildren && (
        <ul>
          {unions.map((u) =>
            u.children.map((c) =>
              path.has(c.id) ? null : (
                <Node key={u.family.id + c.id} p={c} depth={depth + 1} openDepth={openDepth} path={new Set([...path, c.id])} number={`${number ? `${number}.` : ''}${order.indexOf(c) + 1}`} />
              ),
            ),
          )}
        </ul>
      )}
    </li>
  )
}

/** Descendance d'une personne, sur un plan ou en liste dépliable. */
export function Descendants({ id }: { id: string }) {
  const [list, setList] = useState(() => getPref('descMode') === 'liste')
  const choose = (v: boolean) => {
    setList(v)
    setPref('descMode', v ? 'liste' : null)
  }
  const modes = (
    <div className="seg" role="group" aria-label="Présentation">
      <button className={list ? '' : 'on'} aria-pressed={!list} onClick={() => choose(false)}>
        Arbre
      </button>
      <button className={list ? 'on' : ''} aria-pressed={list} onClick={() => choose(true)}>
        Liste
      </button>
    </div>
  )
  return list ? <DescentList key={id} id={id} modes={modes} /> : <DescentPlan key={id} id={id} modes={modes} />
}

function DescentList({ id, modes }: { id: string; modes: ReactNode }) {
  const db = useDb()
  const [openDepth, setOpenDepth] = useState(2)
  const [key, setKey] = useState(0)
  const root = db.persons.get(id)
  if (!root) return <Empty>Personne introuvable.</Empty>
  const total = countDescendants(db, root)

  const expand = (d: number) => {
    setOpenDepth(d)
    setKey((k) => k + 1)
  }

  return (
    <div className="desc-page">
      <div className="toolbar">
        <h1>
          Descendance {de(root.given)} <span className="surname">{root.surname}</span>
        </h1>
        {modes}
        <div className="seg">
          <button onClick={() => expand(1)}>Replier</button>
          <button onClick={() => expand(3)}>3 gén.</button>
          <button onClick={() => expand(99)}>Tout déplier</button>
        </div>
        <a className="btn" href={href('fiche', root.id)}>
          Voir la fiche
        </a>
      </div>
      <p className="muted small">
        {total.toLocaleString('fr-FR')} descendant{total > 1 ? 's' : ''} connu{total > 1 ? 's' : ''}.
        {root.birth && (
          <>
            {' '}
            {root.birth.tag === 'BIRT' ? 'Né' : 'Baptisé'}
            {root.sex === 'F' ? 'e' : ''} <EventLine e={root.birth} sentence />.
          </>
        )}
      </p>
      {total ? (
        <ul className="desc-tree" key={key}>
          <Node p={root} depth={0} openDepth={openDepth} path={new Set([root.id])} />
        </ul>
      ) : (
        <Empty>Aucun descendant connu.</Empty>
      )}
    </div>
  )
}
