import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useEditor } from '../editor'
import { ancestorLabel, boundsOf, depthOf, layoutAscent, type Cell } from '../gedcom/ascent'
import { de, fullName, lifespan, otherParentsOf, parentsOf, siblingsOf, splitPlace, unionsOf, type Database, type Family, type Person } from '../gedcom/model'
import { sosaNumbers, sosaRoot } from '../gedcom/sosa'
import { go } from '../router'
import { getPref, setPref } from '../storage'
import { AncestorPanel, BranchLegend, Disc, GenSelect, useSettings } from './AncestorPanel'
import { Empty, SexDot, useDb } from './common'
import { AddPersonDialog } from './EditDialogs'
import { TreeCanvas, type CanvasHandle } from './TreeCanvas'
import { AncestryList, ModeSeg, Wheel, type AncestryMode } from './Wheel'

// Chemin de descente : en remontant vers un ancêtre, on retient l'enfant d'où l'on vient,
// pour pouvoir redescendre exactement par le même chemin (« une génération en avant »).
const DOWN_KEY = 'genea.pedigreeDown'
function readDown(): Record<string, string> {
  try {
    return JSON.parse(sessionStorage.getItem(DOWN_KEY) ?? '{}')
  } catch {
    return {}
  }
}
function rememberPath(steps: [string, string][]) {
  const map = readDown()
  for (const [ancestor, child] of steps) map[ancestor] = child
  try {
    sessionStorage.setItem(DOWN_KEY, JSON.stringify(map))
  } catch {
    /* sans stockage, la descente propose simplement les enfants */
  }
}

/** « son épouse », « son époux », « son conjoint » */
const relWord = (p: Person) => (p.sex === 'M' ? 'son époux' : p.sex === 'F' ? 'son épouse' : 'son conjoint')

const short = (p: Person) => `${p.given.split(' ')[0]} ${p.surname}`.trim()

/**
 * Une façon de lire l'ascendance de la personne :
 * - ses parents de naissance (par défaut) ;
 * - une autre famille de parents : adoptive, d'accueil, ou l'autre union d'un parent (mère et beau-père…) ;
 * - la belle-famille : l'ascendance d'un conjoint.
 */
interface PedView {
  key: string
  label: string
  detail: string
  /** personne au centre de l'arbre (la personne, ou son conjoint pour la belle-famille) */
  subject: Person
  /** couple placé au rang des parents à la place des parents de naissance */
  family?: Family
  /** mention affichée sur les parents qui ne sont pas de naissance (« beau-père », « adoption »…) */
  tags?: Map<string, string>
  /** parent de naissance dont c'est l'autre union (pour le badge sur sa case) */
  via?: string
}

function viewsOf(db: Database, root: Person): PedView[] {
  const { father, mother, family } = parentsOf(db, root)
  const views: PedView[] = [
    {
      key: 'sang',
      label: 'Ses parents',
      detail: father || mother ? [father, mother].filter(Boolean).map((p) => short(p!)).join(' & ') : 'parents inconnus',
      subject: root,
    },
  ]
  // Familles recomposées : l'autre union du père ou de la mère (« sa mère et son beau-père »)
  for (const parent of [mother, father]) {
    if (!parent) continue
    for (const u of unionsOf(db, parent)) {
      if (u.family.id === family?.id || !u.spouse) continue
      const step = u.spouse.sex === 'F' ? 'belle-mère' : u.spouse.sex === 'M' ? 'beau-père' : 'beau-parent'
      views.push({
        key: `fam:${u.family.id}`,
        label: `${parent === mother ? 'Sa mère' : 'Son père'} et ${short(u.spouse)}`,
        detail: `${step} · autre union de ${parent === mother ? 'sa mère' : 'son père'}`,
        subject: root,
        family: u.family,
        tags: new Map([[u.spouse.id, step]]),
        via: parent.id,
      })
    }
  }
  // Autres familles de parents déclarées dans le GEDCOM (adoption, famille d'accueil…)
  for (const o of otherParentsOf(db, root)) {
    if (views.some((v) => v.family?.id === o.family.id)) continue
    const names = [o.father, o.mother].filter(Boolean).map((p) => short(p!))
    views.push({
      key: `fam:${o.family.id}`,
      label: `Parents (${o.kind})`,
      detail: names.join(' & ') || 'parents inconnus',
      subject: root,
      family: o.family,
      tags: new Map([o.father, o.mother].filter((p): p is Person => !!p).map((p) => [p.id, o.kind])),
    })
  }
  // Belle-famille : ascendance de chaque conjoint
  for (const u of unionsOf(db, root)) {
    if (!u.spouse) continue
    views.push({
      key: `conj:${u.spouse.id}`,
      label: `Belle-famille`,
      detail: `ascendance de ${relWord(u.spouse)} ${short(u.spouse)}`,
      subject: u.spouse,
    })
  }
  return views
}

/** Ascendance d'une personne, dans la présentation choisie. */
export function Pedigree({ id }: { id: string }) {
  const [mode, setMode] = useState<AncestryMode>(() => (getPref('pedMode') as AncestryMode | null) ?? 'arbre')
  const modes = (
    <ModeSeg
      mode={mode}
      onChange={(m) => {
        setMode(m)
        setPref('pedMode', m === 'arbre' ? null : m)
      }}
    />
  )
  if (mode === 'roue') return <Wheel key={id} id={id} modes={modes} />
  if (mode === 'liste') return <AncestryList id={id} modes={modes} />
  return <PedigreeTree key={id} id={id} modes={modes} />
}

/** Arbre d'ascendance de gauche à droite (numérotation Sosa-Stradonitz), dans un canevas. */
function PedigreeTree({ id, modes }: { id: string; modes: ReactNode }) {
  const db = useDb()
  const { readOnly } = useEditor()
  const [wanted, setWanted] = useState(() => Number(getPref('gens')) || 5)
  const [viewKey, setViewKey] = useState('sang')
  const [chosen, setChosen] = useState<string>()
  const [choosingChild, setChoosingChild] = useState(false)
  const [adding, setAdding] = useState<{ child: Person; relation: 'father' | 'mother' } | null>(null)
  const canvas = useRef<CanvasHandle>(null)
  const { settings, settingsButton } = useSettings()
  const root = db.persons.get(id)

  const views = useMemo(() => (root ? viewsOf(db, root) : []), [db, root])
  const view = views.find((v) => v.key === viewKey) ?? views[0]
  const subject = view?.subject
  const spouse = view?.key.startsWith('conj:') ? subject : undefined
  const children = useMemo(() => (root ? unionsOf(db, root).flatMap((u) => u.children) : []), [db, root])

  const { layout, most, gens } = useMemo(() => {
    if (!subject || !view) return { layout: undefined, most: 2, gens: 2 }
    // Une génération de plus que les ancêtres connus : les cases pour ajouter les suivants.
    // Dans une autre famille de parents, la profondeur se compte depuis ce couple.
    const depth = (p?: Person) => (p ? depthOf(sosaNumbers(db, p)) : 0)
    const f = view.family
    const most = (f ? 1 + Math.max(depth(db.persons.get(f.husb ?? '')), depth(db.persons.get(f.wife ?? ''))) : depth(subject)) + 1
    const gens = Math.max(2, Math.min(wanted, most))
    // Fratrie dans l'ordre de la famille : les aînés au-dessus, les cadets en dessous, puis les demi-frères et sœurs.
    // Dans une famille recomposée, la fratrie montrée est celle du nouveau couple.
    const order = (f ?? parentsOf(db, subject).family)?.children ?? []
    const at = order.indexOf(subject.id)
    const persons = (ids: string[]) => ids.map((c) => db.persons.get(c)).filter((p): p is Person => !!p && p.id !== subject.id)
    const above = view.via || at < 0 ? [] : persons(order.slice(0, at))
    const below = view.via ? persons(order) : [...(at < 0 ? [] : persons(order.slice(at + 1))), ...(f ? [] : siblingsOf(db, subject).filter((s) => !order.includes(s.id)))]
    const layout = layoutAscent(db, subject, { gens, family: f, above, below, children: spouse ? unionsOf(db, subject).flatMap((u) => u.children) : children })
    return { layout, most, gens }
  }, [db, subject, spouse, view, children, wanted])

  const setGens = (g: number) => {
    setWanted(g)
    setPref('gens', String(g))
  }

  // Génération suivante : l'enfant d'où l'on vient, sinon l'enfant unique
  const remembered = root ? readDown()[root.id] : undefined
  const forward = children.find((c) => c.id === remembered) ?? (children.length === 1 ? children[0] : undefined)
  const goForward = () => {
    if (forward) return go('arbre', forward.id)
    const cells = layout?.cells.filter((c) => c.kind === 'child') ?? []
    if (!cells.length) return
    const first = cells[0], last = cells[cells.length - 1]
    setChoosingChild(true)
    canvas.current?.center({ ...first, h: last.y + last.h - first.y })
  }
  const sosa1 = sosaRoot(db)
  const atSosa1 = !!root && root.id === sosa1?.id
  const rootSosa = useMemo(() => (root && sosa1 && !atSosa1 ? sosaNumbers(db, sosa1).get(root.id) : undefined), [db, root, sosa1, atSosa1])
  const goOrigin = () => {
    if (sosa1 && !atSosa1) go('arbre', sosa1.id)
  }
  const cellOf = (n: bigint) => layout?.cells.find((c) => c.kind === 'person' && c.sosa === n)
  const parentCell = cellOf(2n) ?? cellOf(3n)

  /** Recentre l'arbre sur cette case, en retenant le chemin pour redescendre. */
  const recenter = (c: Cell) => {
    const steps: [string, string][] = []
    if (c.kind === 'person')
      for (let n = c.sosa; n > 1n; n >>= 1n) {
        const a = cellOf(n), child = cellOf(n >> 1n)
        if (a && child) steps.push([a.p.id, child.p.id])
      }
    rememberPath(steps)
    go('arbre', c.p.id)
  }

  // ↑ : monter au père (ou à la mère) ; ↓ : une génération en avant
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('.modal')) return
      if (e.target instanceof Element && e.target.closest('input, textarea, select')) return
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        if (parentCell) recenter(parentCell)
      } else if (e.key === 'ArrowDown') {
        e.preventDefault()
        goForward()
      } else if (e.key === 'Home' && sosa1 && !atSosa1) {
        e.preventDefault()
        goOrigin()
      }
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  })

  if (!root || !subject || !layout) return <Empty>Personne introuvable.</Empty>

  const cell = layout.cells.find((c) => c.key === chosen && c.kind !== 'unknown')
  const tagOf = (c: Cell) => (c.kind === 'person' && c.gen === 1 ? view.tags?.get(c.p.id) : undefined)
  const fullSiblings = view.via ? [] : (view.family ?? parentsOf(db, subject).family)?.children ?? []
  const siblingWord = (p: Person) => `${fullSiblings.includes(p.id) ? '' : 'demi-'}${p.sex === 'F' ? 'sœur' : p.sex === 'M' ? 'frère' : 'fratrie'}`
  const childWord = (p: Person) => (p.sex === 'F' ? 'fille' : p.sex === 'M' ? 'fils' : 'enfant')
  const relationOf = (c: Cell) => {
    const word = c.kind === 'child' ? childWord(c.p) : c.kind === 'sibling' ? siblingWord(c.p) : tagOf(c) ?? ancestorLabel(c.gen, c.p.sex)
    return word[0].toUpperCase() + word.slice(1)
  }
  const { father, mother } = cell ? parentsOf(db, cell.p) : { father: undefined, mother: undefined }
  const first = cell?.first

  const draw = (c: Cell) => {
    const at = { left: c.x, top: c.y, width: c.w, height: c.h }
    if (c.kind === 'unknown') {
      const isMother = c.sosa % 2n === 1n
      // Lecture seule, ou famille recomposée (le parent absent n'est pas un parent de naissance) : simple mention
      if (readOnly || (c.gen === 1 && view.family)) return <div key={c.key} className="tc-pill" style={at}>{isMother ? 'Mère inconnue' : 'Père inconnu'}</div>
      return (
        <button key={c.key} type="button" className="tc-pill" style={at} title={`Ajouter ${isMother ? 'la mère' : 'le père'} de ${fullName(c.p)}`} onClick={() => setAdding({ child: c.p, relation: isMother ? 'mother' : 'father' })}>
          + {isMother ? 'Mère' : 'Père'}
        </button>
      )
    }
    const small = c.kind !== 'person'
    const life = lifespan(c.p)
    const place = c.p.birth?.place && splitPlace(c.p.birth.place).name
    const number = c.sosa.toLocaleString('fr-FR')
    const classes = ['tc-card', small && 'small', c.key === '1' && 'root', c.first && 'again', c.key === chosen && 'on', c.kind === 'child' && choosingChild && 'pick', c.branch !== undefined && `branch-${c.branch}`]
    return (
      <button
        key={c.key}
        type="button"
        data-glide={c.p.id}
        className={classes.filter(Boolean).join(' ')}
        style={at}
        aria-pressed={c.key === chosen}
        title={`${fullName(c.p)} ${life}`}
        onClick={() => setChosen(c.key)}
        onDoubleClick={() => recenter(c)}
      >
        {!small && <Disc p={c.p} />}
        <span className="tc-text">
          <span className="tc-name">
            {small && <SexDot sex={c.p.sex} />} {c.p.given.split(' ')[0]} <b>{c.p.surname}</b>
          </span>
          <span className="tc-meta">{(small ? [c.kind === 'child' ? childWord(c.p) : siblingWord(c.p), life] : [life, place]).filter(Boolean).join(' · ') || '—'}</span>
          {!small && <span className="tc-sosa">{tagOf(c) ?? (c.first ? `${number} · déjà au ${c.first.toLocaleString('fr-FR')}` : number)}</span>}
        </span>
      </button>
    )
  }

  return (
    <div className={`pedigree-page wide ${settings}`}>
      <div className="toolbar">
        <h1>
          {spouse ? 'Belle-famille de' : 'Ascendance de'} {root.given} <span className="surname">{root.surname}</span>
        </h1>
        {sosa1 && (atSosa1 || rootSosa !== undefined) && (
          <span className="muted small not-phone" title={atSosa1 ? 'La numérotation Sosa part de cette personne' : `Numéro Sosa de ${fullName(root)} dans l’ascendance de ${fullName(sosa1)}`}>
            Sosa <span className="sosa">{atSosa1 ? '1' : rootSosa!.toLocaleString('fr-FR')}</span>
            {atSosa1 ? ' · racine de l’arbre' : ` de ${short(sosa1)}`}
          </span>
        )}
        {modes}
        {settingsButton}
        <div className="seg ped-moves">
          <button onClick={() => parentCell && recenter(parentCell)} disabled={!parentCell} title="Centrer l’arbre sur le parent (↑)">↑ Parent</button>
          <button
            onClick={goForward}
            disabled={!children.length}
            title={forward ? `Redescendre vers ${fullName(forward)} (↓)` : children.length ? 'Choisir l’enfant vers lequel redescendre (↓)' : 'Aucun enfant connu'}
          >
            ↓ Enfant
          </button>
          <button onClick={goOrigin} disabled={!sosa1 || atSosa1} title={sosa1 && !atSosa1 ? `Revenir au Sosa 1 : ${fullName(sosa1)}, racine de l’arbre (Début)` : 'Vous êtes au Sosa 1 de l’arbre'}>
            ⤓ Sosa 1
          </button>
        </div>
        <GenSelect value={gens} most={most} onChange={setGens} />
        <button className="btn export-only not-phone" onClick={() => window.print()}>Imprimer</button>
      </div>
      {views.length > 1 && (
        <div className="ped-views" role="radiogroup" aria-label="Famille affichée dans l’arbre">
          <span className="ped-views-title">Afficher</span>
          {views.map((v) => (
            <button
              key={v.key}
              role="radio"
              aria-checked={v === view}
              className={`ped-view ${v === view ? 'on' : ''}`}
              onClick={() => {
                setViewKey(v.key)
                setChosen(undefined)
              }}
            >
              <b>{v.label}</b>
              <span>{v.detail}</span>
            </button>
          ))}
        </div>
      )}
      <BranchLegend hint="clic : voir la personne · double clic : centrer l’arbre sur elle" />
      <TreeCanvas
        ref={canvas}
        name={`arbre|${id}|${view.key}`}
        label={`Ascendance ${de(fullName(subject))}`}
        bounds={layout.bounds}
        focus={cellOf(1n)!}
        anchor={0.25}
        start={boundsOf(layout.cells.filter((c) => c.gen <= 1))}
        onClear={() => {
          setChosen(undefined)
          setChoosingChild(false)
        }}
        map={layout.cells.map((c) => c.kind !== 'unknown' && <rect key={c.key} x={c.x} y={c.y} width={c.w} height={c.h} rx="10" className={c.key === '1' ? 'root' : c.branch !== undefined ? `branch-${c.branch}` : undefined} />)}
        overlay={
          cell && (
            <AncestorPanel
              p={cell.p}
              relation={relationOf(cell)}
              sosa={cell.kind === 'person' ? cell.sosa : undefined}
              branch={cell.branch}
              onClose={() => setChosen(undefined)}
              onCenter={cell.p === root ? undefined : () => recenter(cell)}
              onAdd={(relation) => setAdding({ child: cell.p, relation })}
              father={father}
              mother={mother}
            >
              {first !== undefined && (
                <p className="small muted">
                  Présent par plusieurs lignées. Ses ancêtres sont dessinés une fois :{' '}
                  <button
                    className="linklike"
                    onClick={() => {
                      const to = cellOf(first)
                      if (!to) return
                      setChosen(to.key)
                      canvas.current?.center(to)
                    }}
                  >
                    aller au Sosa {first.toLocaleString('fr-FR')}
                  </button>
                </p>
              )}
              {view.key === 'sang' && cell.kind === 'person' && cell.gen === 1 && views.filter((v) => v.via === cell.p.id).map((v) => (
                <p key={v.key} className="small">
                  <button className="linklike" onClick={() => (setViewKey(v.key), setChosen(undefined))}>
                    ♥ Afficher l’arbre avec {v.label.replace(/^(Sa mère|Son père) et /, '')}
                  </button>
                </p>
              ))}
            </AncestorPanel>
          )
        }
      >
        {(near) => (
          <>
            <svg className="tc-lines" width="1" height="1" aria-hidden="true">
              {layout.links.map((l) => <path key={l.key} d={l.d} className={l.branch !== undefined ? `branch-${l.branch}` : undefined} />)}
            </svg>
            {layout.cells.filter(near).map(draw)}
            {layout.cells.filter((c) => c.more && near(c)).map((c) => (
              <button key={`+${c.key}`} type="button" className="tc-more" style={{ left: c.x + c.w + 6, top: c.y + c.h / 2 - 12 }} onClick={() => setGens(gens + 1)} title="Afficher la génération suivante" aria-label="Afficher la génération suivante">›</button>
            ))}
          </>
        )}
      </TreeCanvas>
      {adding && <AddPersonDialog person={adding.child} relation={adding.relation} onClose={() => setAdding(null)} />}
    </div>
  )
}
