import { useState } from 'react'
import { fullName, type Person } from '../gedcom/model'
import { sosaRoot, type Lineage } from '../gedcom/sosa'
import { getPref, setPref } from '../storage'
import { PersonChip, useDb } from './common'
import { Modal } from './forms'

const LINEAGES: [Lineage, string, string][] = [
  ['all', 'Tout l’arbre', 'Toutes les personnes de l’arbre'],
  ['direct', 'Ascendants directs', 'Le Sosa 1 et ses ascendants directs'],
  ['paternal', 'Côté paternel', 'Le Sosa 1, son père et les ascendants de son père'],
  ['maternal', 'Côté maternel', 'Le Sosa 1, sa mère et les ascendants de sa mère'],
]
const isLineage = (v: string | null): v is Lineage => LINEAGES.some(([l]) => l === v)

/** Lignée choisie, mémorisée sous `key` ; celle des statistiques et de la recherche est la même (« lineage »). */
export function useLineage(key = 'lineage', start: Lineage = 'all') {
  const [lineage, set] = useState<Lineage>(() => {
    const v = getPref(key)
    return isLineage(v) ? v : start
  })
  const change = (l: Lineage) => {
    set(l)
    setPref(key, l === start ? null : l)
  }
  return [lineage, change] as const
}

export function LineageSeg({ value, onChange, label }: { value: Lineage; onChange: (l: Lineage) => void; label: string }) {
  const root = sosaRoot(useDb())
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {LINEAGES.map(([l, name, detail]) => (
        <button
          key={l}
          type="button"
          role="radio"
          aria-checked={l === value}
          className={l === value ? 'on' : ''}
          onClick={() => onChange(l)}
          disabled={l !== 'all' && !root}
          title={l === 'all' || !root ? detail : `${detail} (Sosa 1 : ${fullName(root)})`}
        >
          {name}
        </button>
      ))}
    </div>
  )
}

const SHOWN = 300

/** Personnes derrière un nombre. */
export function PersonsDialog({ title, persons, onClose }: { title: string; persons: Person[]; onClose: () => void }) {
  const list = [...new Set(persons)].sort((a, b) => (a.birthYear ?? 9999) - (b.birthYear ?? 9999) || a.sortKey.localeCompare(b.sortKey))
  return (
    <Modal title={`${title} (${list.length.toLocaleString('fr-FR')})`} onClose={onClose} wide>
      <div className="chips grid" onClick={(e) => (e.target as Element).closest('a') && onClose()}>
        {list.slice(0, SHOWN).map((p) => (
          <PersonChip key={p.id} p={p} />
        ))}
      </div>
      {list.length > SHOWN && <p className="muted small">Les {SHOWN} premières sont affichées.</p>}
    </Modal>
  )
}
