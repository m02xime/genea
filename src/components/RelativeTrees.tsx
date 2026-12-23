// Vue famille et descendance, dessinées dans le même canevas que l'arbre d'ascendance.

import { useMemo, useState, type ReactNode } from 'react'
import { useEditor } from '../editor'
import { ancestorLabel, boundsOf } from '../gedcom/ascent'
import { descendantLabel, descentDepth, layoutDescent, layoutFamily, type Drawing, type RelativeCell } from '../gedcom/family'
import { de, fullName, lifespan, parentsOf, splitPlace, type Person } from '../gedcom/model'
import { go } from '../router'
import { getPref, setPref } from '../storage'
import { AncestorPanel, BranchLegend, Disc, GenSelect, useSettings } from './AncestorPanel'
import { Empty, useDb } from './common'
import { AddPersonDialog, type Relation } from './EditDialogs'
import { TreeCanvas } from './TreeCanvas'

type View = 'famille' | 'descendance'

function relationOf(c: RelativeCell): string {
  if (c.kind === 'ancestor') return ancestorLabel(-c.gen, c.p.sex)
  if (c.kind === 'spouse') return `${c.p.sex === 'F' ? 'Conjointe' : 'Conjoint'} ${de(c.of!.given.split(' ')[0] || fullName(c.of!))}`
  if (c.kind === 'sibling') {
    const word = c.p.sex === 'F' ? 'sœur' : c.p.sex === 'M' ? 'frère' : 'fratrie'
    return c.half ? `Demi-${word}` : word[0].toUpperCase() + word.slice(1)
  }
  return descendantLabel(c.gen, c.p.sex)
}

interface PlanProps {
  /** page où recentrer */
  view: View
  root: Person
  label: string
  layout: Drawing
  anchor?: number
  /** cases à montrer en premier, si elles tiennent */
  start: RelativeCell[]
  onMore: (c: RelativeCell) => void
}

function Plan({ view, root, label, layout, anchor, start, onMore }: PlanProps) {
  const db = useDb()
  const { readOnly } = useEditor()
  const [chosen, setChosen] = useState<string>()
  const [adding, setAdding] = useState<{ person: Person; relation: Relation } | null>(null)
  const cell = layout.cells.find((c) => c.key === chosen && c.kind !== 'unknown')
  const { father, mother } = cell ? parentsOf(db, cell.p) : { father: undefined, mother: undefined }
  const center = layout.cells[0]
  const right = view === 'descendance'
  const recenter = (p: Person) => p !== root && go(view, p.id)

  const draw = (c: RelativeCell) => {
    const at = { left: c.x, top: c.y, width: c.w, height: c.h }
    if (c.kind === 'unknown') {
      const isMother = c.sosa! % 2n === 1n
      if (readOnly) return <div key={c.key} className="tc-pill" style={at}>{isMother ? 'Mère inconnue' : 'Père inconnu'}</div>
      return (
        <button key={c.key} type="button" className="tc-pill" style={at} title={`Ajouter ${isMother ? 'la mère' : 'le père'} de ${fullName(c.p)}`} onClick={() => setAdding({ person: c.p, relation: isMother ? 'mother' : 'father' })}>
          + {isMother ? 'Mère' : 'Père'}
        </button>
      )
    }
    const life = lifespan(c.p)
    const place = c.p.birth?.place && splitPlace(c.p.birth.place).name
    const classes = ['tc-card', c === center && 'root', c.kind === 'spouse' && 'spouse', c.again && 'again', c.key === chosen && 'on', c.branch !== undefined && `branch-${c.branch}`]
    const detail = c.again ? 'déjà dans l’arbre' : c === center ? '' : right && c.number ? c.number : relationOf(c)
    return (
      <button
        key={c.key}
        type="button"
        data-glide={c.p.id}
        className={classes.filter(Boolean).join(' ')}
        style={at}
        aria-pressed={c.key === chosen}
        title={`${relationOf(c)} : ${fullName(c.p)} ${life}`}
        onClick={() => setChosen(c.key)}
        onDoubleClick={() => recenter(c.p)}
      >
        <Disc p={c.p} />
        <span className="tc-text">
          <span className="tc-name">
            {c.p.given.split(' ')[0]} <b>{c.p.surname}</b>
          </span>
          <span className="tc-meta">{[life, place].filter(Boolean).join(' · ') || '—'}</span>
          {detail && <span className="tc-sosa">{detail}</span>}
        </span>
      </button>
    )
  }

  const more = (c: RelativeCell) => {
    const at = right ? { left: c.x + c.w + 6, top: c.y + c.h / 2 - 12 } : { left: c.x + c.w / 2 - 12, top: c.gen < 0 ? c.y - 30 : c.y + c.h + 6 }
    return (
      <button key={`+${c.key}`} type="button" className="tc-more" style={at} onClick={() => onMore(c)} title="Afficher la génération suivante" aria-label="Afficher la génération suivante">
        {right ? '›' : c.gen < 0 ? '↑' : '↓'}
      </button>
    )
  }

  return (
    <>
      <TreeCanvas
        name={`${view}|${root.id}`}
        label={label}
        bounds={layout.bounds}
        focus={center}
        anchor={anchor}
        start={boundsOf(start)}
        onClear={() => setChosen(undefined)}
        map={layout.cells.map((c) => c.kind !== 'unknown' && <rect key={c.key} x={c.x} y={c.y} width={c.w} height={c.h} rx="10" className={c === center ? 'root' : c.branch !== undefined ? `branch-${c.branch}` : undefined} />)}
        overlay={
          cell && (
            <AncestorPanel
              p={cell.p}
              relation={relationOf(cell)}
              sosa={cell.sosa}
              branch={cell.branch}
              onClose={() => setChosen(undefined)}
              onCenter={cell.p === root ? undefined : () => recenter(cell.p)}
              onAdd={(relation) => setAdding({ person: cell.p, relation })}
              father={father}
              mother={mother}
              actions={
                <>
                  <button className="btn edit-only" onClick={() => setAdding({ person: cell.p, relation: 'spouse' })}>+ Conjoint</button>
                  <button className="btn edit-only" onClick={() => setAdding({ person: cell.p, relation: 'child' })}>+ Enfant</button>
                </>
              }
            />
          )
        }
      >
        {(near) => (
          <>
            <svg className="tc-lines" width="1" height="1" aria-hidden="true">
              {layout.links.map((l) => <path key={l.key} d={l.d} className={l.branch !== undefined ? `branch-${l.branch}` : undefined} />)}
            </svg>
            {layout.cells.filter(near).map(draw)}
            {layout.cells.filter((c) => c.more && near(c)).map(more)}
          </>
        )}
      </TreeCanvas>
      {adding && <AddPersonDialog person={adding.person} relation={adding.relation} onClose={() => setAdding(null)} />}
    </>
  )
}

/** Nombre retenu entre deux visites. */
function useCount(key: string, fallback: number) {
  const [n, set] = useState(() => {
    const v = getPref(key)
    return v === null || !Number.isFinite(Number(v)) ? fallback : Number(v)
  })
  const change = (v: number) => {
    set(v)
    setPref(key, String(v))
  }
  return [n, change] as const
}

const UP = ['Sans les parents', 'Parents', 'Grands-parents', 'Arrière-grands-parents', '4 générations au-dessus']
const DOWN = ['Sans les enfants', 'Enfants', 'Petits-enfants', 'Arrière-petits-enfants', '4 générations au-dessous']
const MOST = 4

function LevelSelect({ label, words, value, onChange }: { label: string; words: string[]; value: number; onChange: (n: number) => void }) {
  return (
    <select className="gen-select" aria-label={label} value={value} onChange={(e) => onChange(Number(e.target.value))}>
      {words.map((w, n) => (
        <option key={w} value={n}>
          {w}
        </option>
      ))}
    </select>
  )
}

/** La personne au milieu des siens : ancêtres proches au-dessus, fratrie et conjoints à côté, descendants au-dessous. */
export function FamilyView({ id }: { id: string }) {
  const db = useDb()
  const root = db.persons.get(id)
  const [up, setUp] = useCount('famUp', 2)
  const [down, setDown] = useCount('famDown', 2)
  const [siblings, setSiblings] = useState(() => getPref('famSiblings') !== '0')
  const { settings, settingsButton } = useSettings()
  const layout = useMemo(() => root && layoutFamily(db, root, { up, down, siblings }), [db, root, up, down, siblings])
  if (!root || !layout) return <Empty>Personne introuvable.</Empty>
  const toggleSiblings = () => {
    setSiblings(!siblings)
    setPref('famSiblings', siblings ? '0' : null)
  }
  // Au bout des réglages, on continue en se centrant sur la personne
  const onMore = (c: RelativeCell) => {
    if (c.gen < 0 && up < MOST) setUp(up + 1)
    else if (c.gen >= 0 && down < MOST) setDown(down + 1)
    else go('famille', c.p.id)
  }
  return (
    <div className={`pedigree-page wide ${settings}`}>
      <div className="toolbar">
        <h1>
          Famille {de(root.given)} <span className="surname">{root.surname}</span>
        </h1>
        {settingsButton}
        <LevelSelect label="Ancêtres affichés" words={UP} value={up} onChange={setUp} />
        <LevelSelect label="Descendants affichés" words={DOWN} value={down} onChange={setDown} />
        <div className="seg ped-moves">
          <button className={siblings ? 'on' : ''} aria-pressed={siblings} onClick={toggleSiblings}>
            Frères et sœurs
          </button>
        </div>
        <button className="btn export-only not-phone" onClick={() => window.print()}>
          Imprimer
        </button>
      </div>
      <BranchLegend hint="clic : voir la personne · double clic : centrer sur elle" />
      <Plan
        view="famille"
        root={root}
        label={`Famille ${de(fullName(root))}`}
        layout={layout}
        start={layout.cells.filter((c) => Math.abs(c.gen) <= 1 && c.kind !== 'sibling')}
        onMore={onMore}
      />
    </div>
  )
}

/** Descendance sur un plan, de gauche à droite. */
export function DescentPlan({ id, modes }: { id: string; modes: ReactNode }) {
  const db = useDb()
  const root = db.persons.get(id)
  const [wanted, setWanted] = useCount('descGens', 4)
  const most = useMemo(() => (root ? Math.max(2, descentDepth(db, root)) : 2), [db, root])
  const gens = Math.max(2, Math.min(wanted, most))
  const { settings, settingsButton } = useSettings()
  const layout = useMemo(() => root && layoutDescent(db, root, gens), [db, root, gens])
  if (!root || !layout) return <Empty>Personne introuvable.</Empty>
  const n = new Set(layout.cells.filter((c) => c.kind === 'person' && c.gen > 0).map((c) => c.p.id)).size
  const s = n > 1 ? 's' : ''
  return (
    <div className={`pedigree-page wide ${settings}`}>
      <div className="toolbar">
        <h1>
          Descendance {de(root.given)} <span className="surname">{root.surname}</span>
        </h1>
        {modes}
        {settingsButton}
        <GenSelect value={gens} most={most} onChange={setWanted} />
        <button className="btn export-only not-phone" onClick={() => window.print()}>
          Imprimer
        </button>
      </div>
      <p className="small muted desc-count">
        {n ? `${n.toLocaleString('fr-FR')} descendant${s} affiché${s}` : 'Aucun descendant connu'}
        <span className="tc-hint"> · clic : voir la personne · double clic : centrer sur elle</span>
      </p>
      <Plan
        view="descendance"
        root={root}
        label={`Descendance ${de(fullName(root))}`}
        layout={layout}
        anchor={0.18}
        start={layout.cells.filter((c) => c.gen <= 1)}
        onMore={() => setWanted(gens + 1)}
      />
    </div>
  )
}
