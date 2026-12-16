import { useEffect, useState } from 'react'
import { fullName, lifespan, parentsOf, siblingsOf, splitPlace, unionsOf, type Person } from '../gedcom/model'
import { go, href } from '../router'
import { getPref, setPref } from '../storage'
import { Empty, PersonChip, SexDot, useDb } from './common'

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

/** Case compacte d'un frère ou d'une sœur, dans la colonne de la personne centrale. */
function SiblingBox({ p, half, onOpen }: { p: Person; half: boolean; onOpen: (id: string) => void }) {
  return (
    <div
      className={`ped-box ped-sibling ped-${p.sex}`}
      onClick={() => onOpen(p.id)}
      title={`${fullName(p)} ${lifespan(p)}\n${p.sex === 'F' ? 'Sœur' : p.sex === 'M' ? 'Frère' : 'Frère ou sœur'}${half ? ' (demi)' : ''} — recentrer sur cette personne`}
    >
      <div className="ped-name">
        <SexDot sex={p.sex} /> {p.given.split(' ')[0]} <b>{p.surname}</b>
      </div>
      <div className="ped-meta">
        {half ? 'demi-' : ''}
        {p.sex === 'F' ? 'sœur' : p.sex === 'M' ? 'frère' : 'fratrie'} · {lifespan(p) || '—'}
      </div>
    </div>
  )
}

/** « sang » : ascendance de la personne ; « alliance » : ascendance de son conjoint (sa belle-famille). */
type Mode = 'sang' | 'alliance'

/** Arbre d'ascendance en éventail horizontal (numérotation Sosa-Stradonitz). */
export function Pedigree({ id }: { id: string }) {
  const db = useDb()
  const [gens, setGens] = useState(() => Number(getPref('gens')) || 4)
  const [mode, setModeState] = useState<Mode>(() => (getPref('pedigreeMode') === 'alliance' ? 'alliance' : 'sang'))
  const [spouseIdx, setSpouseIdx] = useState(0)
  const [showChildren, setShowChildren] = useState(false)
  const root = db.persons.get(id)

  const setMode = (m: Mode) => {
    setModeState(m)
    setPref('pedigreeMode', m === 'alliance' ? m : null)
  }
  // Belle-famille : l'arbre part du conjoint (choisi parmi les unions de la personne)
  const spouses = root ? unionsOf(db, root).map((u) => u.spouse).filter((s): s is Person => !!s) : []
  const spouse = mode === 'alliance' ? spouses[Math.min(spouseIdx, spouses.length - 1)] : undefined
  const subject = spouse ?? root
  /** Quitter la belle-famille pour l'ascendance par le sang d'un de ses membres. */
  const goBlood = (personId: string) => {
    if (spouse) setMode('sang')
    go('arbre', personId)
  }

  // sosa[n] : 1 = racine (la personne, ou son conjoint en mode belle-famille), 2n = père, 2n+1 = mère
  const total = 2 ** gens
  const sosa: (Person | undefined)[] = new Array(total)
  sosa[1] = subject
  for (let n = 1; subject && n < total / 2; n++) {
    const p = sosa[n]
    if (!p) continue
    const { father, mother } = parentsOf(db, p)
    sosa[2 * n] = father
    sosa[2 * n + 1] = mother
  }
  const children = root ? unionsOf(db, root).flatMap((u) => u.children) : []

  // Fratrie : ordre de la famille (trié par naissance) ; les aînés au-dessus, les cadets en dessous
  const family = subject ? parentsOf(db, subject).family : undefined
  const order = family?.children ?? []
  const idx = subject ? order.indexOf(subject.id) : -1
  const full = new Set(order)
  const above = idx > 0 ? order.slice(0, idx).map((c) => db.persons.get(c)).filter((p): p is Person => !!p) : []
  const below = (idx >= 0 ? order.slice(idx + 1) : []).map((c) => db.persons.get(c)).filter((p): p is Person => !!p)
  // Demi-frères et sœurs (autre union d'un parent) : à la suite, en dessous
  const half = subject ? siblingsOf(db, subject).filter((s) => !full.has(s.id)) : []
  const belowAll = [...below, ...half]

  // Génération suivante : l'enfant d'où l'on vient, sinon l'enfant unique
  const remembered = root ? readDown()[root.id] : undefined
  const forward = children.find((c) => c.id === remembered) ?? (children.length === 1 ? children[0] : undefined)

  const goForward = () => {
    if (forward) go('arbre', forward.id)
    else if (children.length) setShowChildren(true)
  }
  const goUp = () => {
    const parent = sosa[2] ?? sosa[3]
    if (subject && parent) {
      rememberPath([[parent.id, subject.id]])
      goBlood(parent.id)
    }
  }

  // ↑ : monter au père (ou à la mère) ; ↓ : une génération en avant
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('.modal')) return
      if (e.target instanceof Element && e.target.closest('input, textarea, select')) return
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        goUp()
      } else if (e.key === 'ArrowDown') {
        e.preventDefault()
        goForward()
      }
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  })

  useEffect(() => {
    setShowChildren(false)
    setSpouseIdx(0)
  }, [id])

  if (!root) return <Empty>Personne introuvable.</Empty>

  const rows = 2 ** (gens - 1)
  const rowH = gens > 4 ? 34 : 56
  // La colonne centrale doit pouvoir contenir la fratrie de part et d'autre de la personne
  const siblingH = gens > 4 ? 40 : 48
  const minHeight = (2 * Math.max(above.length, belowAll.length) + 1) * siblingH

  const setG = (g: number) => {
    setGens(g)
    setPref('gens', String(g))
  }

  /** Recentre sur l'ancêtre n en retenant le chemin pour redescendre. */
  const climb = (n: number) => {
    const steps: [string, string][] = []
    for (let m = n; m > 1; m >>= 1) {
      const a = sosa[m], c = sosa[m >> 1]
      if (a && c) steps.push([a.id, c.id])
    }
    rememberPath(steps)
    goBlood(sosa[n]!.id)
  }

  const box = (p: Person, n: number, g: number) => (
    <div
      className={`ped-box ped-${p.sex} ${n === 1 ? 'ped-root' : ''} ${gens > 4 && g >= 4 ? 'compact' : ''}`}
      onClick={() => (n === 1 ? go('fiche', p.id) : climb(n))}
      title={`${fullName(p)} ${lifespan(p)}\n${n === 1 ? 'Ouvrir la fiche' : spouse ? 'Voir son ascendance (lien du sang)' : 'Recentrer sur cette personne'}`}
    >
      <div className="ped-name">
        <SexDot sex={p.sex} /> {p.given.split(' ')[0]} <b>{p.surname}</b>
      </div>
      <div className="ped-meta">
        <span className="sosa">{n}</span> {lifespan(p)}
        {p.birth?.place && g < 4 && <span className="ped-place"> · {splitPlace(p.birth.place).name}</span>}
      </div>
      {g === gens - 1 && p.famc.length > 0 && <span className="ped-more">▸</span>}
    </div>
  )

  return (
    <div className="pedigree-page">
      <div className="toolbar">
        <h1>
          {spouse ? 'Belle-famille de' : 'Ascendance de'} {root.given} <span className="surname">{root.surname}</span>
        </h1>
        <div className="seg" role="group" aria-label="Lignée affichée">
          <button className={!spouse ? 'on' : ''} onClick={() => setMode('sang')} title="Ascendance de la personne">
            Lien du sang
          </button>
          <button
            className={spouse ? 'on' : ''}
            onClick={() => setMode('alliance')}
            disabled={!spouses.length}
            title={spouses.length ? 'Ascendance du conjoint : beaux-parents, leurs parents…' : 'Aucun conjoint connu'}
          >
            Belle-famille
          </button>
        </div>
        {spouse && spouses.length > 1 && (
          <select value={spouses.indexOf(spouse)} onChange={(e) => setSpouseIdx(Number(e.target.value))} aria-label="Conjoint">
            {spouses.map((s, i) => (
              <option key={s.id} value={i}>
                {fullName(s)}
              </option>
            ))}
          </select>
        )}
        <div className="seg">
          <button onClick={goUp} disabled={!sosa[2] && !sosa[3]} title="Monter d’une génération (↑)">
            ↑ Parent
          </button>
          <button
            onClick={goForward}
            disabled={!children.length}
            title={
              forward
                ? `Redescendre vers ${fullName(forward)} (↓)`
                : children.length
                  ? 'Choisir l’enfant vers lequel redescendre (↓)'
                  : 'Aucun enfant connu'
            }
          >
            ↓ Une génération en avant
          </button>
        </div>
        <div className="seg">
          {[3, 4, 5, 6].map((g) => (
            <button key={g} className={g === gens ? 'on' : ''} onClick={() => setG(g)}>
              {g} gén.
            </button>
          ))}
        </div>
        <a className="btn" href={href('fiche', root.id)}>
          Voir la fiche
        </a>
      </div>
      <p className="muted small">
        {spouse ? (
          <>
            Ascendance de {relWord(spouse)} <b>{fullName(spouse)}</b>
            {' '}· cliquez sur une personne pour voir son ascendance par le sang
          </>
        ) : (
          <>
            Cliquez sur une personne pour recentrer l’arbre sur elle · <kbd>↑</kbd> parent · <kbd>↓</kbd> une génération en avant
            {mode === 'alliance' && !spouses.length && ' · aucun conjoint connu : belle-famille indisponible'}
          </>
        )}
      </p>

      {children.length > 0 && (
        <div className={`ped-children ${showChildren ? 'highlight' : ''}`}>
          <span className="ped-children-title">↓ {showChildren ? 'Vers quel enfant redescendre ?' : 'Enfants'}</span>
          {children.map((c) => (
            <PersonChip key={c.id} p={c} view="arbre" />
          ))}
        </div>
      )}
      <div
        className="pedigree"
        style={{ gridTemplateColumns: `repeat(${gens}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows}, minmax(${rowH}px, auto))`, minHeight }}
      >
        {Array.from({ length: total - 1 }, (_, k) => k + 1).map((n) => {
          const g = Math.floor(Math.log2(n))
          const i = n - 2 ** g
          const span = 2 ** (gens - 1 - g)
          const p = sosa[n]
          const hasParents = g < gens - 1 && (sosa[2 * n] || sosa[2 * n + 1])
          return (
            <div
              key={n}
              className={`ped-slot ${hasParents ? 'has-parents' : ''}`}
              style={{ gridColumn: g + 1, gridRow: `${i * span + 1} / span ${span}` }}
            >
              {n === 1 && p ? (
                // Personne centrale au milieu exact de sa colonne, fratrie de part et d'autre
                <div className="ped-rootcol">
                  <div className="ped-sibs above">
                    {above.map((s) => (
                      <SiblingBox key={s.id} p={s} half={false} onOpen={goBlood} />
                    ))}
                  </div>
                  {box(p, n, g)}
                  <div className="ped-sibs below">
                    {belowAll.map((s) => (
                      <SiblingBox key={s.id} p={s} half={!full.has(s.id)} onOpen={goBlood} />
                    ))}
                  </div>
                </div>
              ) : p ? (
                box(p, n, g)
              ) : (
                g > 0 && sosa[n >> 1] && <div className="ped-box ped-unknown">{n % 2 ? 'Mère' : 'Père'} inconnu{n % 2 ? 'e' : ''}</div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
