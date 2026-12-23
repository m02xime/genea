// Roue d'ascendance : la personne au centre, une couronne par génération, les pères à gauche et les mères à droite.
// Et la même ascendance en liste, par numéro Sosa.

import { useMemo, useState, type ReactNode } from 'react'
import { fullName, lifespan, parentsOf, unionsOf, type Database, type Person } from '../gedcom/model'
import { sosaNumbers } from '../gedcom/sosa'
import { go, href } from '../router'
import { getPref, setPref } from '../storage'
import { Empty, EventLine, PersonLink, useDb } from './common'
import { useCanvas } from './Pedigree'

const R = 500
const CENTER = 64
const BRANCHES = ['père du père', 'mère du père', 'père de la mère', 'mère de la mère']

/** Branche (0 à 3) d'un numéro Sosa : celle du grand-parent par lequel il passe. Le père suit son père, la mère le sien. */
function branchOf(n: number): number {
  while (n >= 8) n >>= 1
  return n >= 4 ? n - 4 : n === 2 ? 0 : 2
}

const point = (deg: number, r: number) => {
  const a = ((deg - 90) * Math.PI) / 180
  return `${(r * Math.cos(a)).toFixed(2)} ${(r * Math.sin(a)).toFixed(2)}`
}
function sector(from: number, to: number, r1: number, r2: number) {
  const large = to - from > 180 ? 1 : 0
  return `M${point(from, r1)} L${point(from, r2)} A${r2} ${r2} 0 ${large} 1 ${point(to, r2)} L${point(to, r1)} A${r1} ${r1} 0 ${large} 0 ${point(from, r1)} Z`
}
const cut = (s: string, max: number) => (s.length <= max ? s : max < 3 ? '' : `${s.slice(0, max - 1).trimEnd()}…`)

function Label({ p, id, from, to, r1, r2 }: { p: Person; id: string; from: number; to: number; r1: number; r2: number }) {
  const mid = (from + to) / 2, rm = (r1 + r2) / 2
  const arc = ((to - from) * Math.PI * rm) / 180
  const name = [p.given.split(' ')[0], p.surname].filter(Boolean).join(' ') || '?'
  const life = lifespan(p)
  if (to - from >= 40) {
    // Peu de cases dans la couronne : le texte suit l'arc, et se retourne en bas pour rester lisible
    const low = mid % 360 > 90 && mid % 360 < 270
    const line = (r: number) => (low ? `M${point(to, r)} A${r} ${r} 0 0 0 ${point(from, r)}` : `M${point(from, r)} A${r} ${r} 0 0 1 ${point(to, r)}`)
    const size = Math.min(19, (r2 - r1) / 3.4)
    const max = Math.floor(arc / (size * 0.58))
    return (
      <>
        <path id={`${id}a`} d={line(rm + (low ? -1 : 1) * size * 0.25)} fill="none" />
        <path id={`${id}b`} d={line(rm + (low ? 1 : -1) * size * 0.95)} fill="none" />
        <text fontSize={size} textAnchor="middle" fontWeight="600">
          <textPath href={`#${id}a`} startOffset="50%">{cut(name, max)}</textPath>
        </text>
        <text fontSize={size * 0.75} textAnchor="middle" className="wheel-life">
          <textPath href={`#${id}b`} startOffset="50%">{cut(life, max)}</textPath>
        </text>
      </>
    )
  }
  const size = Math.min(13, arc / 1.5)
  const two = arc >= size * 2.5
  const max = Math.floor((r2 - r1 - 6) / (size * 0.56))
  const left = mid % 360 > 180
  // Case trop courte pour le nom entier : le prénom puis le nom, ou le nom seul
  const [first, second] = name.length <= max ? [name, life] : two ? [p.given.split(' ')[0] || p.surname, p.surname] : [p.surname || name, '']
  return (
    <g transform={`rotate(${mid - 90 + (left ? 180 : 0)}) translate(${left ? -rm : rm} 0)`}>
      <text fontSize={size} textAnchor="middle" y={two ? -size * 0.1 : size * 0.35}>{cut(first, max)}</text>
      {two && <text fontSize={size * 0.8} textAnchor="middle" y={size * 0.95} className={second === life ? 'wheel-life' : undefined}>{cut(second, max)}</text>}
    </g>
  )
}

/** Ancêtres par numéro Sosa, à partir de `root`, sur `gens` générations. */
function ancestorsOf(db: Database, root: Person, gens: number): (Person | undefined)[] {
  const out: (Person | undefined)[] = new Array(2 ** gens)
  out[1] = root
  for (let n = 1; n < 2 ** (gens - 1); n++) {
    const p = out[n]
    if (!p) continue
    const { father, mother } = parentsOf(db, p)
    out[2 * n] = father
    out[2 * n + 1] = mother
  }
  return out
}

export function Wheel({ id, modes }: { id: string; modes: ReactNode }) {
  const db = useDb()
  const [gens, setGens] = useState(() => Number(getPref('wheelGens')) || 6)
  const canvas = useCanvas(id, 'wheelZoom', 5)
  const root = db.persons.get(id)
  // Pas de couronnes vides : une seule au-delà du dernier ancêtre connu
  const { sosa, rings } = useMemo(() => {
    const list = root ? ancestorsOf(db, root, gens) : []
    const deepest = Math.floor(Math.log2(list.reduce((last, p, n) => (p ? n : last), 1)))
    return { sosa: list, rings: Math.max(2, Math.min(gens - 1, deepest + 1)) }
  }, [db, root, gens])
  if (!root) return <Empty>Personne introuvable.</Empty>
  const ring = (R - CENTER) / rings
  const known = sosa.filter(Boolean).length - 1

  return (
    <div className="pedigree-page wheel-page">
      <div className="toolbar">
        <h1>
          Ascendance de {root.given} <span className="surname">{root.surname}</span>
        </h1>
        {modes}
        <div className="seg" role="group" aria-label="Générations">
          {[4, 5, 6, 7, 8].map((g) => (
            <button key={g} className={g === gens ? 'on' : ''} aria-pressed={g === gens} onClick={() => (setGens(g), setPref('wheelGens', String(g)))}>
              {g} gén.
            </button>
          ))}
        </div>
        <div className="seg" role="group" aria-label="Zoom">
          <button onClick={() => canvas.step(-1)} title="Dézoomer (molette)">−</button>
          <button onClick={() => canvas.setZoom(1)} title="Roue entière">{Math.round(canvas.zoom * 100)} %</button>
          <button onClick={() => canvas.step(1)} title="Zoomer (molette)">+</button>
        </div>
        <a className="btn" href={href('fiche', root.id)}>Voir la fiche</a>
      </div>
      <p className="small wheel-legend">
        {BRANCHES.map((b, i) => (
          <span key={b}><i className={`branch-${i}`} /> {b}</span>
        ))}
        <span className="muted">{known.toLocaleString('fr-FR')} ancêtre{known > 1 ? 's' : ''} sur {(2 ** gens - 2).toLocaleString('fr-FR')} · clic : centrer la roue sur la personne</span>
      </p>
      <div className="ped-canvas" ref={canvas.ref} {...canvas.handlers}>
        <svg className="wheel" viewBox={`${-R - 4} ${-R - 4} ${2 * R + 8} ${2 * R + 8}`} style={{ width: `calc(var(--fit) * ${canvas.zoom})` }} role="group" aria-label={`Roue d’ascendance de ${fullName(root)}`}>
          {sosa.map((p, n) => {
            if (n < 2 || !sosa[n >> 1]) return null
            const g = Math.floor(Math.log2(n)), span = 360 / 2 ** g
            // Le père commence en bas et occupe la moitié gauche
            const from = 180 + (n - 2 ** g) * span, to = from + span
            const r1 = CENTER + (g - 1) * ring, r2 = r1 + ring
            const shape = <path className="wheel-cell" d={sector(from, to, r1, r2)} />
            if (!p)
              return (
                <g key={n} className="wheel-unknown">
                  {shape}
                  <title>{`${n % 2 ? 'Mère' : 'Père'} de ${fullName(sosa[n >> 1]!)} : inconnu${n % 2 ? 'e' : ''}`}</title>
                </g>
              )
            return (
              <a key={n} href={href('arbre', p.id)} className={`branch-${branchOf(n)}`} aria-label={`${fullName(p)} ${lifespan(p)}, Sosa ${n}`}>
                {shape}
                <Label p={p} id={`w${n}`} from={from} to={to} r1={r1} r2={r2} />
                <title>{`${n} · ${fullName(p)} ${lifespan(p)}`}</title>
              </a>
            )
          })}
          <a href={href('fiche', root.id)} className="wheel-center" aria-label={`Fiche de ${fullName(root)}`}>
            <circle r={CENTER} className="wheel-cell" />
            <text textAnchor="middle" fontSize="15" fontWeight="600" y="-8">{cut(root.given.split(' ')[0], 14)}</text>
            <text textAnchor="middle" fontSize="15" fontWeight="600" y="10">{cut(root.surname, 13)}</text>
            <text textAnchor="middle" fontSize="12" y="28" className="wheel-life">{lifespan(root)}</text>
          </a>
        </svg>
      </div>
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
          Ascendance de {root.given} <span className="surname">{root.surname}</span>
        </h1>
        {modes}
        <button className="btn" onClick={() => window.print()}>Imprimer</button>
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
