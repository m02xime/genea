// Roue d'ascendance : la personne au centre, une couronne par génération, les pères à gauche et les mères à droite.
// Et la même ascendance en liste, par numéro Sosa.

import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { useEditor } from '../editor'
import { ancestorLabel, branchOf, depthOf, generationOf, type Box } from '../gedcom/ascent'
import { de, fullName, lifespan, parentsOf, unionsOf, type Database, type Person } from '../gedcom/model'
import { sosaNumbers } from '../gedcom/sosa'
import { go, href } from '../router'
import { getPref, setPref } from '../storage'
import { AncestorPanel, BranchLegend, GenSelect, useSettings } from './AncestorPanel'
import { Empty, EventLine, PersonLink, useDb } from './common'
import { AddPersonDialog } from './EditDialogs'
import { TreeCanvas, type CanvasHandle } from './TreeCanvas'

/** Rayon du disque central, puis épaisseur des couronnes : larges au bord, où les noms suivent le rayon. */
const CENTER = 78
const outerOf = (gen: number) => CENTER + 88 * Math.min(gen, 4) + 132 * Math.max(0, gen - 4)
/**
 * Jusqu'à dix générations, chaque case a la moitié de la largeur de la précédente. Au-delà elle serait
 * invisible : la largeur est alors répartie selon les ancêtres connus.
 */
const REGULAR = 10

const round = (v: number) => Math.round(v * 100) / 100
const pointAt = (deg: number, r: number) => {
  const a = ((deg - 90) * Math.PI) / 180
  return { x: round(r * Math.cos(a)), y: round(r * Math.sin(a)) }
}
const point = (deg: number, r: number) => {
  const { x, y } = pointAt(deg, r)
  return `${x} ${y}`
}

interface Sector {
  sosa: bigint
  gen: number
  /** la personne ; pour un parent inconnu, l'enfant dont le parent manque */
  p: Person
  missing: boolean
  from: number
  to: number
  r1: number
  r2: number
  d: string
  box: Box
}

function sectorOf(sosa: bigint, p: Person, missing: boolean, from: number, to: number): Sector {
  const gen = generationOf(sosa)
  const large = to - from > 180 ? 1 : 0
  const r1 = outerOf(gen - 1), r2 = outerOf(gen)
  const angles = [from, to, ...[270, 360, 450].filter((a) => a > from && a < to)]
  const points = angles.flatMap((a) => [pointAt(a, r1), pointAt(a, r2)])
  const x = Math.min(...points.map((q) => q.x)), y = Math.min(...points.map((q) => q.y))
  return {
    sosa, gen, p, missing, from, to, r1, r2,
    d: `M${point(from, r1)} L${point(from, r2)} A${r2} ${r2} 0 ${large} 1 ${point(to, r2)} L${point(to, r1)} A${r1} ${r1} 0 ${large} 0 ${point(from, r1)} Z`,
    box: { x, y, w: Math.max(...points.map((q) => q.x)) - x, h: Math.max(...points.map((q) => q.y)) - y },
  }
}

/** Chaque numéro Sosa a sa place : un ancêtre présent par plusieurs lignées y est plusieurs fois. */
function sectorsOf(db: Database, root: Person, gens: number): Sector[] {
  const out: Sector[] = []
  // Le père commence en bas et occupe la moitié gauche
  const walk = (p: Person, sosa: bigint, path: Set<string>, from: number, to: number) => {
    if (generationOf(sosa) >= gens - 1) return
    const { father, mother } = parentsOf(db, p)
    const mid = (from + to) / 2
    for (const [parent, n, a, b] of [[father, sosa * 2n, from, mid], [mother, sosa * 2n + 1n, mid, to]] as const) {
      // Filiation en boucle dans le fichier : on s'arrête
      if (parent && path.has(parent.id)) continue
      out.push(sectorOf(n, parent ?? p, !parent, a, b))
      if (parent) walk(parent, n, new Set(path).add(parent.id), a, b)
    }
  }
  walk(root, 1n, new Set([root.id]), 180, 540)
  return out
}

/** Part laissée à un parent inconnu près du centre, où l'on peut encore l'ajouter d'un clic. */
const GAP = 0.12

/**
 * Toute l'ascendance : chaque lignée est large selon le nombre de ses derniers ancêtres connus.
 * Un ancêtre présent par plusieurs lignées a toutes ses places, mais son ascendance n'est dessinée
 * qu'à la première (son plus petit numéro) : la répéter multiplierait les cases sans fin.
 */
function wholeSectors(db: Database, root: Person, numbers: Map<string, bigint>, gens: number): Sector[] {
  const parents = (p: Person, sosa: bigint) => {
    if (generationOf(sosa) >= gens - 1 || numbers.get(p.id) !== sosa) return []
    const { father, mother } = parentsOf(db, p)
    return father || mother || sosa < 8n ? ([[father, sosa * 2n], [mother, sosa * 2n + 1n]] as const) : []
  }
  const ends = new Map<bigint, number>()
  const count = (p: Person, sosa: bigint): number => {
    const n = parents(p, sosa).reduce((sum, [q, m]) => sum + (q ? count(q, m) : 0), 0) || 1
    ends.set(sosa, n)
    return n
  }
  count(root, 1n)
  const out: Sector[] = []
  const walk = (p: Person, sosa: bigint, from: number, to: number) => {
    const both = parents(p, sosa)
    if (!both.length) return
    const [f, m] = both.map(([q, n]) => (q ? ends.get(n)! : 0))
    let share = f + m ? f / (f + m) : 0.5
    if (generationOf(sosa) < 4) share = Math.min(1 - GAP, Math.max(GAP, share))
    const mid = from + (to - from) * share
    both.forEach(([q, n], i) => {
      const a = i ? mid : from, b = i ? to : mid
      if (b <= a) return
      out.push(sectorOf(n, q ?? p, !q, a, b))
      if (q) walk(q, n, a, b)
    })
  }
  walk(root, 1n, 180, 540)
  return out
}

// ——— Textes ajustés à la place disponible ———

let pen: CanvasRenderingContext2D | null | undefined
const widths = new Map<string, number>()
function widthOf(text: string, size: number, weight: number) {
  const key = `${weight}|${text}`
  let w = widths.get(key)
  if (w === undefined) {
    pen ??= document.createElement('canvas').getContext('2d')
    if (!pen) return text.length * size * 0.55
    pen.font = `${weight} 100px ${getComputedStyle(document.body).fontFamily}`
    widths.set(key, (w = pen.measureText(text).width / 100))
  }
  return w * size
}
/** La première écriture qui tient, sinon la dernière coupée. */
function fitText(choices: string[], room: number, size: number, weight: number): string {
  const list = choices.filter(Boolean)
  const fits = list.find((t) => widthOf(t, size, weight) <= room)
  if (fits || !list.length) return fits ?? ''
  let text = list[list.length - 1]
  while (text.length > 1 && widthOf(`${text}…`, size, weight) > room) text = text.slice(0, -1)
  return text.length > 1 ? `${text.trimEnd()}…` : ''
}

interface Line {
  choices: string[]
  weight: number
  light?: boolean
}
function linesOf(p: Person, count: number): Line[] {
  const first = p.given.split(' ')[0]
  const life: Line = { choices: [lifespan(p)], weight: 400, light: true }
  const whole: Line = { choices: [`${p.given} ${p.surname}`.trim(), `${first} ${p.surname}`.trim(), p.surname || first], weight: 600 }
  if (count === 1) return [whole]
  if (count === 2) return [whole, life]
  return [{ choices: [p.given, first], weight: 500 }, { choices: [p.surname], weight: 700 }, life]
}

/** Texte d'une case : le long de l'arc près du centre, le long du rayon au bord, toujours à l'endroit. */
function Label({ s, legible }: { s: Sector; legible: number }) {
  const { gen, from, to, r1, r2 } = s
  const mid = (from + to) / 2, rm = (r1 + r2) / 2
  const large = to - from > 180 ? 1 : 0
  const length = (r: number) => ((to - from) * Math.PI * r) / 180
  const unknown: Line[] = [{ choices: [s.sosa % 2n ? '+ Mère' : '+ Père'], weight: 400, light: true }]
  if (gen <= 4) {
    const size = gen <= 2 ? 16 : gen === 3 ? 15 : 13
    if (size < legible) return null
    const low = mid % 360 > 90 && mid % 360 < 270
    const lines = s.missing ? unknown : linesOf(s.p, 3)
    return (
      <>
        {lines.map((l, i) => {
          const shift = (lines.length === 1 ? 0 : 1 - i) * (size + 3)
          const middle = rm + (low ? -shift : shift)
          // La ligne de base est un peu sous le milieu des lettres
          const r = middle + (low ? size : -size) * 0.35
          const text = fitText(l.choices, length(middle) - 18, size, l.weight)
          const id = `w${s.sosa}-${i}`
          return text && (
            <g key={i}>
              <path id={id} d={low ? `M${point(to, r)} A${r} ${r} 0 ${large} 0 ${point(from, r)}` : `M${point(from, r)} A${r} ${r} 0 ${large} 1 ${point(to, r)}`} fill="none" />
              <text fontSize={size} fontWeight={l.weight} textAnchor="middle" className={l.light ? 'wheel-life' : undefined}>
                <textPath href={`#${id}`} startOffset="50%">{text}</textPath>
              </text>
            </g>
          )
        })}
      </>
    )
  }
  const height = length(r1)
  const size = Math.min(13, Math.floor(height * 0.75))
  if (size < legible) return null
  const lines = s.missing ? unknown : linesOf(s.p, height >= 46 ? 3 : height >= 30 ? 2 : 1)
  const left = mid % 360 > 180
  return (
    <g transform={`rotate(${mid - 90 + (left ? 180 : 0)}) translate(${left ? -rm : rm} 0)`}>
      {lines.map((l, i) => (
        <text key={i} fontSize={size} fontWeight={l.weight} textAnchor="middle" y={(i - (lines.length - 1) / 2) * (size + 2) + size * 0.35} className={l.light ? 'wheel-life' : undefined}>
          {fitText(l.choices, r2 - r1 - 16, size, l.weight)}
        </text>
      ))}
    </g>
  )
}

const press = (act: () => void) => ({
  role: 'button',
  tabIndex: 0,
  onClick: act,
  onKeyDown: (e: KeyboardEvent) => {
    if (e.key !== 'Enter' && e.key !== ' ') return
    e.preventDefault()
    act()
  },
})

export function Wheel({ id, modes }: { id: string; modes: ReactNode }) {
  const db = useDb()
  const { readOnly } = useEditor()
  const [wanted, setWanted] = useState(() => Number(getPref('wheelGens')) || 6)
  const [chosen, setChosen] = useState<bigint>()
  const { settings, settingsButton } = useSettings()
  const [adding, setAdding] = useState<{ child: Person; relation: 'father' | 'mother' } | null>(null)
  const root = db.persons.get(id)
  // Pas de couronnes vides : une seule au-delà du dernier ancêtre connu
  const { sectors, most, gens, whole } = useMemo(() => {
    if (!root) return { sectors: [], most: 3, gens: 3, whole: false }
    const numbers = sosaNumbers(db, root)
    const most = Math.max(3, depthOf(numbers) + 1)
    const gens = Math.min(wanted, most)
    const whole = gens > REGULAR
    return { sectors: whole ? wholeSectors(db, root, numbers, gens) : sectorsOf(db, root, gens), most, gens, whole }
  }, [db, root, wanted])
  // Autre nombre de générations : la roue change de taille, on la remontre en entier
  const canvas = useRef<CanvasHandle>(null)
  const shown = useRef(gens)
  useEffect(() => {
    if (shown.current !== gens) canvas.current?.fit()
    shown.current = gens
  }, [gens])
  if (!root) return <Empty>Personne introuvable.</Empty>

  const R = outerOf(whole ? sectors.reduce((g, s) => Math.max(g, s.gen), 1) : gens - 1)
  const size = 2 * R + 8
  const known = sectors.filter((s) => !s.missing)
  const cell = known.find((s) => s.sosa === chosen)
  const person = chosen === 1n ? root : cell?.p
  const places = known.filter((s) => s.p === person)
  const { father, mother } = person ? parentsOf(db, person) : { father: undefined, mother: undefined }
  const s = known.length > 1 ? 's' : ''

  return (
    <div className={`pedigree-page ${settings}`}>
      <div className="toolbar">
        <h1>
          Ascendance {de(root.given)} <span className="surname">{root.surname}</span>
        </h1>
        {modes}
        {settingsButton}
        <GenSelect
          value={gens}
          most={most}
          onChange={(g) => {
            setWanted(g)
            setPref('wheelGens', String(g))
          }}
        />
        <button className="btn export-only not-phone" onClick={() => window.print()}>Imprimer</button>
      </div>
      <BranchLegend hint="clic : voir la personne · double clic : centrer la roue sur elle">
        {known.length.toLocaleString('fr-FR')} place{s} connue{s}{whole ? ' · largeur selon les ancêtres connus' : ` sur ${(2 ** gens - 2).toLocaleString('fr-FR')}`}
      </BranchLegend>
      <TreeCanvas
        ref={canvas}
        name={`roue|${id}`}
        label={`Roue d’ascendance ${de(fullName(root))}`}
        bounds={{ x: -size / 2, y: -size / 2, w: size, h: size }}
        focus={{ x: -CENTER, y: -CENTER, w: 2 * CENTER, h: 2 * CENTER }}
        whole
        onClear={() => setChosen(undefined)}
        map={
          <>
            {known.map((k) => <path key={`${k.sosa}`} d={k.d} className={`branch-${branchOf(k.sosa)}`} />)}
            <circle r={CENTER} className="root" />
          </>
        }
        overlay={
          person && (
            <AncestorPanel
              p={person}
              relation={ancestorLabel(cell?.gen ?? 0, person.sex)}
              sosa={chosen}
              branch={cell && branchOf(cell.sosa)}
              onClose={() => setChosen(undefined)}
              onCenter={cell ? () => go('arbre', person.id) : undefined}
              centerLabel="Centrer la roue ici"
              onAdd={(relation) => setAdding({ child: person, relation })}
              father={father}
              mother={mother}
            >
              {places.length > 1 && <p className="small muted">Présent à {places.length} places de la roue, toutes entourées.{whole && ' Son ascendance n’est dessinée qu’à la première.'}</p>}
            </AncestorPanel>
          )
        }
      >
        {(near, scale) => {
          // Un texte minuscule à l'écran ne ferait que ralentir
          const legible = 3.5 / scale
          return (
            <svg className="wheel" width={size} height={size} viewBox={`${-size / 2} ${-size / 2} ${size} ${size}`} style={{ left: -size / 2, top: -size / 2 }}>
              {sectors.map((k) => {
                if (!near(k.box)) return null
                if (k.missing) {
                  const relation = k.sosa % 2n ? 'mother' : 'father'
                  const text = readOnly ? (relation === 'mother' ? 'Mère inconnue' : 'Père inconnu') : `Ajouter ${relation === 'mother' ? 'la mère' : 'le père'} de ${fullName(k.p)}`
                  return (
                    <g key={`${k.sosa}`} className="wheel-unknown" {...(readOnly ? {} : press(() => setAdding({ child: k.p, relation })))} aria-label={text}>
                      <path className="wheel-cell" d={k.d} />
                      <Label s={k} legible={legible} />
                      <title>{text}</title>
                    </g>
                  )
                }
                const text = `${fullName(k.p)} ${lifespan(k.p)}`
                return (
                  <g
                    key={`${k.sosa}`}
                    className={`wheel-person branch-${branchOf(k.sosa)}`}
                    style={{ '--tint': `${Math.max(26, 42 - 2.5 * k.gen)}%` } as CSSProperties}
                    {...press(() => setChosen(k.sosa))}
                    onDoubleClick={() => go('arbre', k.p.id)}
                    aria-pressed={k.sosa === chosen}
                    aria-label={`${text}, Sosa ${k.sosa}`}
                  >
                    <path className="wheel-cell" d={k.d} />
                    <Label s={k} legible={legible} />
                    <title>{`${k.sosa.toLocaleString('fr-FR')} · ${text}`}</title>
                  </g>
                )
              })}
              <g className="wheel-person" {...press(() => setChosen(1n))} aria-pressed={chosen === 1n} aria-label={`${fullName(root)} ${lifespan(root)}, Sosa 1`}>
                <circle r={CENTER} className="wheel-cell" />
                {linesOf(root, 3).map((l, i) => (
                  <text key={i} textAnchor="middle" fontSize="15" fontWeight={l.weight} y={-16 + i * 21} className={l.light ? 'wheel-life' : undefined}>
                    {fitText(l.choices, 126, 15, l.weight)}
                  </text>
                ))}
              </g>
              {/* Par-dessus les voisins, qui cacheraient la moitié du trait */}
              {places.map((k) => <path key={`o${k.sosa}`} d={k.d} className="wheel-halo" />)}
              {chosen === 1n && <circle r={CENTER} className="wheel-halo" />}
            </svg>
          )
        }}
      </TreeCanvas>
      {adding && <AddPersonDialog person={adding.child} relation={adding.relation} onClose={() => setAdding(null)} />}
    </div>
  )
}

/** Liste d'ascendance par génération, faite pour être imprimée. */
export function AncestryList({ id, modes }: { id: string; modes: ReactNode }) {
  const db = useDb()
  const root = db.persons.get(id)
  const gens = useMemo(() => {
    const out: [bigint, Person][][] = []
    if (root) for (const [pid, n] of sosaNumbers(db, root)) (out[n.toString(2).length - 1] ??= []).push([n, db.persons.get(pid)!])
    return out.map((g) => g.sort((a, b) => (a[0] < b[0] ? -1 : 1)))
  }, [db, root])
  if (!root) return <Empty>Personne introuvable.</Empty>
  const wedding = (p: Person, n: bigint) => {
    if (n % 2n) return undefined
    // Mariage des parents de la personne du rang d'en dessous
    const child = gens[n.toString(2).length - 2]?.find(([m]) => m === n / 2n)?.[1]
    const family = child && parentsOf(db, child).family
    return unionsOf(db, p).find((u) => u.family.id === family?.id)
  }
  return (
    <div className="index-page ancestry">
      <div className="toolbar">
        <h1>
          Ascendance {de(root.given)} <span className="surname">{root.surname}</span>
        </h1>
        {modes}
        <button className="btn export-only not-phone" onClick={() => window.print()}>Imprimer</button>
        <a className="btn" href={href('fiche', root.id)}>Voir la fiche</a>
      </div>
      <p className="muted small">Un ancêtre présent par plusieurs lignées est cité une fois, sous son plus petit numéro.</p>
      {gens.map((list, g) => (
        <section className="card" key={g}>
          <h2>
            {g === 0 ? 'Sosa 1' : `Génération ${g + 1}`} <span className="count">{g ? `${list.length.toLocaleString('fr-FR')} sur ${(2 ** g).toLocaleString('fr-FR')}` : 1}</span>
          </h2>
          <ol className="ancestry-list">
            {list.map(([n, p]) => {
              const u = wedding(p, n)
              return (
                <li key={p.id}>
                  <span className="sosa">{n.toLocaleString('fr-FR')}</span>
                  <div>
                    <b><PersonLink p={p} /></b>
                    {p.occupations.length > 0 && <span className="muted">, {p.occupations.join(', ').toLowerCase()}</span>}
                    <div className="small">
                      {p.birth && <span>{p.birth.tag === 'BIRT' ? '✶' : '≈'} <EventLine e={p.birth} /></span>}
                      {u?.family.marriage && <span>⚭ <EventLine e={u.family.marriage} />{u.spouse && <> avec {fullName(u.spouse)}</>}</span>}
                      {p.death && <span>✝ <EventLine e={p.death} /></span>}
                    </div>
                  </div>
                </li>
              )
            })}
          </ol>
        </section>
      ))}
    </div>
  )
}

export type AncestryMode = 'arbre' | 'roue' | 'liste'
const MODES: [AncestryMode, string][] = [['arbre', 'Arbre'], ['roue', 'Roue'], ['liste', 'Liste']]

export function ModeSeg({ mode, onChange }: { mode: AncestryMode; onChange: (m: AncestryMode) => void }) {
  return (
    <div className="seg" role="group" aria-label="Présentation">
      {MODES.map(([m, label]) => (
        <button key={m} className={m === mode ? 'on' : ''} aria-pressed={m === mode} onClick={() => onChange(m)}>
          {label}
        </button>
      ))}
    </div>
  )
}

/** Ouvre l'ascendance de la personne dans la présentation demandée. */
export function openAncestry(mode: AncestryMode, id?: string) {
  setPref('pedMode', mode === 'arbre' ? null : mode)
  go('arbre', id)
}
