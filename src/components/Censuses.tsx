import { useMemo, useState } from 'react'
import { households, type Household, type HouseholdYear } from '../gedcom/census'
import { fullName, lifespan, splitPlace } from '../gedcom/model'
import { lineageMembers, sosaNumbers, sosaRoot } from '../gedcom/sosa'
import { href } from '../router'
import { CensusDialog, type CensusStart } from './CensusDialog'
import { Empty, useDb } from './common'
import { emptyReading } from './JournalDialog'
import { LineageSeg, useLineage } from './Lineage'
import { matches, type Common } from './Research'

const stateOf = (y: HouseholdYear) => (!y.missing.length ? 'found' : y.missing.length < y.members.length ? 'part' : y.read ? 'read' : 'open')
const WORDS = { found: 'noté', part: 'noté pour une partie du foyer', read: 'déjà lu sans succès', open: 'à trouver' }

/** Recensements des foyers de l'arbre : ceux qui sont notés, ceux qui restent à trouver. */
export function Censuses({ journal, onRead, q }: Common) {
  const db = useDb()
  const root = sosaRoot(db)
  const [lineage, setLineage] = useLineage('censusLineage', 'direct')
  const [limit, setLimit] = useState(30)
  const [entering, setEntering] = useState<CensusStart | null>(null)
  const [picked, setPicked] = useState<{ head: string; year: number }>()
  const list = useMemo(() => {
    const sosa = root ? sosaNumbers(db, root) : new Map<string, bigint>()
    return households(db, lineageMembers(db, lineage), journal)
      .filter((h) => h.years.some((y) => y.missing.length))
      .sort((a: Household, b: Household) => {
        const [x, y] = [sosa.get(a.head.id), sosa.get(b.head.id)]
        if (x !== undefined && y !== undefined) return x < y ? -1 : x > y ? 1 : 0
        return x !== undefined ? -1 : y !== undefined ? 1 : fullName(a.head).localeCompare(fullName(b.head), 'fr')
      })
  }, [db, root, lineage, journal])
  const shown = list.filter((h) => matches(q, fullName(h.head), ...h.years.flatMap((y) => [y.place, ...y.members.map(fullName)])))
  const missing = shown.reduce((n, h) => n + h.years.filter((y) => stateOf(y) === 'open').length, 0)
  return (
    <>
      <div className="filters">
        <LineageSeg value={lineage} onChange={setLineage} label="Branche" />
        <button className="btn small primary edit-only" onClick={() => setEntering({ members: [] })}>
          + Recensement
        </button>
      </div>
      <section className="card">
        <p className="muted small">
          En France, les habitants ont été recensés tous les cinq ans de 1836 à 1936 (en 1872 au lieu de 1871, et pas en 1916), puis en 1946. Touchez une année pour voir le foyer attendu et l’endroit où le chercher. Certaines communes ont perdu leurs listes.
        </p>
        <p className="census-legend small muted">
          <span className="census-year open">1906</span> à trouver ({missing.toLocaleString('fr-FR')})<span className="census-year part">1906</span> en partie
          <span className="census-year found">1906</span> noté<span className="census-year read">1906</span> lu sans succès
        </p>
        {!shown.length && <Empty>Aucun recensement à chercher ici.</Empty>}
        <ul className="check-list">
          {shown.slice(0, limit).map((h) => {
            const open = picked?.head === h.head.id ? h.years.find((y) => y.year === picked.year) : undefined
            return (
              <li key={h.head.id}>
                <div className="front-body">
                  <div className="front-head">
                    <a href={href('fiche', h.head.id)}>
                      <b>{fullName(h.head)}</b>
                    </a>
                    <span className="muted small">{lifespan(h.head)}</span>
                  </div>
                  <div className="census-years">
                    {h.years.map((y) => {
                      const s = stateOf(y)
                      return (
                        <button
                          key={y.year}
                          className={`census-year ${s} ${open === y ? 'on' : ''}`}
                          aria-expanded={open === y}
                          aria-label={`${y.year}, ${WORDS[s]}`}
                          title={`${WORDS[s]}${y.place ? ` · ${splitPlace(y.place).name}` : ''}`}
                          onClick={() => setPicked(open === y ? undefined : { head: h.head.id, year: y.year })}
                        >
                          {y.year}
                        </button>
                      )
                    })}
                  </div>
                  {open && (
                    <div className="census-open">
                      <div>
                        <b>{open.year}</b> ·{' '}
                        {open.place ? (
                          <>
                            {open.missing.length > 0 && 'à essayer : '}
                            <a href={href('lieux', splitPlace(open.place).full)}>{splitPlace(open.place).name}</a>
                          </>
                        ) : (
                          'lieu inconnu'
                        )}{' '}
                        · {WORDS[stateOf(open)]}
                      </div>
                      <div className="small">
                        {open.members.map((p, i) => (
                          <span key={p.id}>
                            {i > 0 && ', '}
                            <a href={href('fiche', p.id)}>{i ? p.given || fullName(p) : fullName(p)}</a>
                            {p.birthYear !== undefined && <span className="muted"> {Math.max(0, open.year - p.birthYear)} ans</span>}
                          </span>
                        ))}
                      </div>
                      {open.missing.length > 0 && (
                        <div className="act-buttons edit-only">
                          <button className="btn small primary" onClick={() => setEntering({ year: open.year, place: open.place, members: open.members })}>
                            Saisir le foyer
                          </button>
                          <button
                            className="btn small"
                            onClick={() => onRead({ ...emptyReading(), kind: 'recensement', place: open.place ?? '', from: open.year, to: open.year, persons: open.members.map((p) => p.id) })}
                          >
                            Noter une lecture
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
        {shown.length > limit && (
          <button className="btn small" onClick={() => setLimit(limit + 100)}>
            Afficher la suite ({(shown.length - limit).toLocaleString('fr-FR')})
          </button>
        )}
      </section>
      {entering && <CensusDialog start={entering} onClose={() => setEntering(null)} />}
    </>
  )
}
