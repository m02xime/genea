import { useState } from 'react'
import { fullName, lifespan, parentsOf, splitPlace, unionsOf, type Person } from '../gedcom/model'
import { go, href } from '../router'
import { getPref, setPref } from '../storage'
import { Empty, PersonChip, SexDot, useDb } from './common'

/** Arbre d'ascendance en éventail horizontal (numérotation Sosa-Stradonitz). */
export function Pedigree({ id }: { id: string }) {
  const db = useDb()
  const [gens, setGens] = useState(() => Number(getPref('gens')) || 4)
  const root = db.persons.get(id)
  if (!root) return <Empty>Personne introuvable.</Empty>

  // sosa[n] : 1 = racine, 2n = père, 2n+1 = mère
  const total = 2 ** gens
  const sosa: (Person | undefined)[] = new Array(total)
  sosa[1] = root
  for (let n = 1; n < total / 2; n++) {
    const p = sosa[n]
    if (!p) continue
    const { father, mother } = parentsOf(db, p)
    sosa[2 * n] = father
    sosa[2 * n + 1] = mother
  }
  const children = unionsOf(db, root).flatMap((u) => u.children)
  const rows = 2 ** (gens - 1)

  const setG = (g: number) => {
    setGens(g)
    setPref('gens', String(g))
  }

  return (
    <div className="pedigree-page">
      <div className="toolbar">
        <h1>
          Ascendance de {root.given} <span className="surname">{root.surname}</span>
        </h1>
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
      <p className="muted small">Cliquez sur une personne pour recentrer l’arbre sur elle.</p>

      {children.length > 0 && (
        <div className="ped-children">
          <span className="ped-children-title">↓ Enfants</span>
          {children.map((c) => (
            <PersonChip key={c.id} p={c} view="arbre" />
          ))}
        </div>
      )}
      <div className="pedigree" style={{ gridTemplateColumns: `repeat(${gens}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows}, minmax(${gens > 4 ? 34 : 56}px, auto))` }}>
          {Array.from({ length: total - 1 }, (_, k) => k + 1).map((n) => {
            const g = Math.floor(Math.log2(n))
            const i = n - 2 ** g
            const span = 2 ** (gens - 1 - g)
            const p = sosa[n]
            const hasParents = g < gens - 1 && (sosa[2 * n] || sosa[2 * n + 1])
            const moreBeyond = g === gens - 1 && p && p.famc.length > 0
            return (
              <div
                key={n}
                className={`ped-slot ${hasParents ? 'has-parents' : ''}`}
                style={{ gridColumn: g + 1, gridRow: `${i * span + 1} / span ${span}` }}
              >
                {p ? (
                  <div
                    className={`ped-box ped-${p.sex} ${n === 1 ? 'ped-root' : ''} ${gens > 4 && g >= 4 ? 'compact' : ''}`}
                    onClick={() => (n === 1 ? go('fiche', p.id) : go('arbre', p.id))}
                    title={`${fullName(p)} ${lifespan(p)}\n${n === 1 ? 'Ouvrir la fiche' : 'Recentrer sur cette personne'}`}
                  >
                    <div className="ped-name">
                      <SexDot sex={p.sex} /> {p.given.split(' ')[0]} <b>{p.surname}</b>
                    </div>
                    <div className="ped-meta">
                      <span className="sosa">{n}</span> {lifespan(p)}
                      {p.birth?.place && g < 4 && <span className="ped-place"> · {splitPlace(p.birth.place).name}</span>}
                    </div>
                    {moreBeyond && <span className="ped-more">▸</span>}
                  </div>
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
