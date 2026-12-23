// Pièces communes à l'arbre et à la roue d'ascendance.

import { useState, type ReactNode } from 'react'
import { fullName, lifespan, type Person } from '../gedcom/model'
import { sosaRoot } from '../gedcom/sosa'
import { href } from '../router'
import { EventLine, useDb } from './common'
import { Icon } from './Icon'
import { kinshipArg } from './Kinship'
import { Portrait } from './MediaUI'

/** Portrait rond, ou initiales. */
export function Disc({ p }: { p: Person }) {
  return (
    <span className={`disc disc-${p.sex}`} aria-hidden="true">
      {`${p.given[0] ?? ''}${p.surname[0] ?? ''}`.toUpperCase() || '?'}
      {p.media.length > 0 && <Portrait media={p.media} />}
    </span>
  )
}

const BRANCHES = ['père du père', 'mère du père', 'père de la mère', 'mère de la mère']
export function BranchLegend({ hint, children }: { hint: string; children?: ReactNode }) {
  return (
    <p className="small wheel-legend">
      {BRANCHES.map((b, i) => (
        <span key={b}><i className={`branch-${i}`} /> {b}</span>
      ))}
      {children && <span className="muted">{children}</span>}
      <span className="muted tc-hint">{hint}</span>
    </p>
  )
}

/** Choix retenu pour « toutes » : il vaut aussi pour une personne dont l'ascendance est plus profonde. */
const ALL = 999

export function GenSelect({ value, most, onChange }: { value: number; most: number; onChange: (g: number) => void }) {
  return (
    <select className="gen-select" value={value} onChange={(e) => onChange(Number(e.target.value) === most ? ALL : Number(e.target.value))} aria-label="Générations affichées">
      {Array.from({ length: most - 1 }, (_, i) => i + 2).map((g) => <option key={g} value={g}>{g === most ? 'Toutes les générations' : `${g} générations`}</option>)}
    </select>
  )
}

/** Téléphone : les réglages du dessin attendent derrière un bouton, l'arbre prend la place. */
export function useSettings() {
  const [open, setOpen] = useState(false)
  return {
    settings: open ? 'show-settings' : '',
    settingsButton: (
      <button type="button" className={`btn phone-only settings-btn ${open ? 'on' : ''}`} aria-expanded={open} onClick={() => setOpen(!open)}>
        Réglages
      </button>
    ),
  }
}

interface PanelProps {
  p: Person
  relation: string
  sosa?: bigint
  branch?: number
  father?: Person
  mother?: Person
  onClose: () => void
  onCenter?: () => void
  centerLabel?: string
  onAdd: (relation: 'father' | 'mother') => void
  /** autres boutons */
  actions?: ReactNode
  children?: ReactNode
}

/** Personne choisie dans le dessin : à droite, ou en bas sur téléphone. */
export function AncestorPanel({ p, relation, sosa, branch, father, mother, onClose, onCenter, centerLabel = 'Centrer l’arbre ici', onAdd, actions, children }: PanelProps) {
  const root = sosaRoot(useDb())
  return (
    <aside className="tc-panel" aria-label="Personne choisie" aria-live="polite">
      <header>
        <Disc p={p} />
        <div>
          <p className="small muted">
            {branch !== undefined && <i className={`tc-swatch branch-${branch}`} />} {relation}{sosa !== undefined && ` · n° ${sosa.toLocaleString('fr-FR')}`}
          </p>
          <h2>{fullName(p)}</h2>
          <p className="small muted">{lifespan(p)}</p>
        </div>
      </header>
      {p.birth && <p className="small">{p.birth.tag === 'BIRT' ? '✶' : '≈'} <EventLine e={p.birth} /></p>}
      {p.death && <p className="small">✝ <EventLine e={p.death} /></p>}
      {p.occupations.length > 0 && <p className="small muted">{p.occupations.join(', ')}</p>}
      {children}
      <div className="tc-actions">
        <a className="btn primary" href={href('fiche', p.id)}>Ouvrir la fiche</a>
        {onCenter && <button className="btn" onClick={onCenter}>{centerLabel}</button>}
        <a className="btn" href={href('famille', p.id)}>Famille</a>
        <a className="btn" href={href('descendance', p.id)}>Descendance</a>
        {root && root.id !== p.id && <a className="btn" href={href('parente', kinshipArg(root.id, p.id))}>Parenté</a>}
        {!father && <button className="btn edit-only" onClick={() => onAdd('father')}>+ Père</button>}
        {!mother && <button className="btn edit-only" onClick={() => onAdd('mother')}>+ Mère</button>}
        {actions}
      </div>
      <button className="iconbtn" onClick={onClose} aria-label="Fermer"><Icon name="close" /></button>
    </aside>
  )
}
