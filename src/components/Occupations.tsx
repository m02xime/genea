import { useMemo, useState } from 'react'
import { fullName, lifespan, normalize, splitPlace } from '../gedcom/model'
import { OTHER_SECTOR, SECTORS, occupationIndex, transmissions, type Occupation, type Sector } from '../gedcom/occupations'
import { href } from '../router'
import { Empty, PersonChip, SexDot, useDb } from './common'

type Sort = 'alpha' | 'count' | 'date'

const ALL_SECTORS = [...SECTORS, OTHER_SECTOR]
const century = (y: number) => Math.floor((y - 1) / 100) + 1
const roman = (n: number) =>
  [[10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']].reduce<[number, string]>(
    ([rest, out], [v, s]) => {
      while (rest >= (v as number)) {
        rest -= v as number
        out += s
      }
      return [rest, out]
    },
    [n, ''],
  )[1]

const span = (o: Occupation) =>
  o.minYear === undefined ? '' : o.minYear === o.maxYear ? `${o.minYear}` : `${o.minYear} – ${o.maxYear}`

/** Métiers : index par secteur et par siècle, et page de chaque métier. */
export function Occupations({ name }: { name?: string }) {
  const db = useDb()
  const index = useMemo(() => occupationIndex(db), [db])
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<Sort>('count')
  const [sector, setSector] = useState<string>()

  const all = [...index.values()]
  const totalPersons = new Set(all.flatMap((o) => o.persons.map((p) => p.id))).size

  // Personnes par secteur (une personne compte une fois par secteur)
  const bySector = useMemo(() => {
    const m = new Map<string, Set<string>>()
    for (const o of all) for (const p of o.persons) m.set(o.sector.id, (m.get(o.sector.id) ?? new Set()).add(p.id))
    return ALL_SECTORS.map((s) => ({ sector: s, n: m.get(s.id)?.size ?? 0 })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n)
  }, [index]) // eslint-disable-line react-hooks/exhaustive-deps

  // Secteurs par siècle (d'après l'année de la mention, sinon la naissance)
  const byCentury = useMemo(() => {
    const m = new Map<number, Map<string, number>>()
    for (const o of all)
      for (const r of o.records) {
        const y = r.year ?? r.person.birthYear
        if (y === undefined) continue
        const c = century(y)
        const row = m.get(c) ?? new Map<string, number>()
        row.set(o.sector.id, (row.get(o.sector.id) ?? 0) + 1)
        m.set(c, row)
      }
    return [...m.entries()].sort((a, b) => a[0] - b[0])
  }, [index]) // eslint-disable-line react-hooks/exhaustive-deps

  if (name !== undefined) return <OccupationPage occ={index.get(name)} />

  const n = normalize(q)
  const list = all
    .filter((o) => (!sector || o.sector.id === sector) && normalize(o.label).includes(n))
    .sort((a, b) =>
      sort === 'alpha'
        ? normalize(a.label).localeCompare(normalize(b.label))
        : sort === 'date'
          ? (a.minYear ?? 9999) - (b.minYear ?? 9999)
          : b.persons.length - a.persons.length || normalize(a.label).localeCompare(normalize(b.label)),
    )
  const maxSector = bySector[0]?.n ?? 1

  if (!all.length)
    return (
      <div className="index-page">
        <div className="toolbar">
          <h1>Métiers</h1>
        </div>
        <Empty>Aucune profession n’est renseignée dans cet arbre. Ajoutez-en depuis la fiche d’une personne (+ Événement → Profession).</Empty>
      </div>
    )

  return (
    <div className="index-page">
      <div className="toolbar">
        <h1>Métiers ({all.length.toLocaleString('fr-FR')})</h1>
        <input type="search" placeholder="Filtrer les métiers…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus={window.matchMedia('(hover: hover)').matches} />
        <div className="seg">
          <button className={sort === 'count' ? 'on' : ''} onClick={() => setSort('count')}>
            Fréquence
          </button>
          <button className={sort === 'alpha' ? 'on' : ''} onClick={() => setSort('alpha')}>
            A → Z
          </button>
          <button className={sort === 'date' ? 'on' : ''} onClick={() => setSort('date')}>
            Époque
          </button>
        </div>
      </div>
      <p className="muted">
        {totalPersons} personne{totalPersons > 1 ? 's' : ''} avec au moins une profession sur {db.persons.size} · cliquez sur un secteur pour filtrer
      </p>

      <div className="occ-overview">
        <section className="card">
          <h2>Par secteur</h2>
          <div className="bars">
            {bySector.map(({ sector: s, n: count }) => (
              <button
                key={s.id}
                type="button"
                className={`bar-row occ-sector-row ${sector === s.id ? 'on' : ''}`}
                onClick={() => setSector(sector === s.id ? undefined : s.id)}
                title={sector === s.id ? 'Afficher tous les secteurs' : `Ne montrer que : ${s.name}`}
              >
                <span className="bar-label">
                  {s.icon} {s.name}
                </span>
                <span className="bar">
                  <span style={{ width: `${(count / maxSector) * 100}%` }} />
                </span>
                <span className="bar-n">{count}</span>
              </button>
            ))}
          </div>
        </section>

        {byCentury.length > 0 && (
          <section className="card">
            <h2>Par siècle</h2>
            <div className="occ-centuries">
              {byCentury.map(([c, row]) => {
                const total = [...row.values()].reduce((a, b) => a + b, 0)
                const parts = ALL_SECTORS.filter((s) => row.get(s.id)).map((s) => ({ s, n: row.get(s.id)! }))
                return (
                  <div key={c} className="occ-century">
                    <span className="occ-century-label">{roman(c)}ᵉ s.</span>
                    <span className="occ-stack" title={parts.map((x) => `${x.s.name} : ${x.n}`).join('\n')}>
                      {parts.map((x) => (
                        <span key={x.s.id} className={`occ-part sector-${x.s.id}`} style={{ flexGrow: x.n }}>
                          {x.n / total > 0.12 ? x.s.icon : ''}
                        </span>
                      ))}
                    </span>
                    <span className="bar-n">{total}</span>
                  </div>
                )
              })}
            </div>
            <p className="muted small">Mentions de profession datées, réparties par secteur<span className="keys-only"> (survolez une barre pour le détail)</span>.</p>
          </section>
        )}
      </div>

      {sector && (
        <p className="occ-filter">
          Secteur : <b>{ALL_SECTORS.find((s) => s.id === sector)?.name}</b>{' '}
          <button type="button" className="linklike small" onClick={() => setSector(undefined)}>
            tout afficher
          </button>
        </p>
      )}
      <div className="name-grid wide">
        {list.map((o) => (
          <a key={o.key} href={href('metiers', o.key)} className="name-item" title={`${o.sector.name}${span(o) ? ` · ${span(o)}` : ''}`}>
            <span>
              <span className="occ-icon">{o.sector.icon}</span> {o.label}
              {span(o) && <span className="muted small"> · {span(o)}</span>}
            </span>
            <span className="count">{o.persons.length}</span>
          </a>
        ))}
      </div>
      {!list.length && <Empty>Aucun métier ne correspond.</Empty>}
    </div>
  )
}

function OccupationPage({ occ }: { occ?: Occupation }) {
  const db = useDb()
  if (!occ)
    return (
      <div className="index-page">
        <div className="toolbar">
          <h1>
            <a href={href('metiers')} className="crumb">
              Métiers
            </a>
          </h1>
        </div>
        <Empty>Ce métier n’existe plus dans l’arbre.</Empty>
      </div>
    )

  const heirs = transmissions(db, occ)
  const places = new Map<string, number>()
  for (const r of occ.records) if (r.event.place) places.set(r.event.place, (places.get(r.event.place) ?? 0) + 1)
  const topPlaces = [...places.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)
  const ages = occ.records.map((r) => r.age).filter((a): a is number => a !== undefined)
  const sectorPeers = [...occupationIndex(db).values()]
    .filter((o) => o.sector.id === occ.sector.id && o.key !== occ.key)
    .sort((a, b) => b.persons.length - a.persons.length)
    .slice(0, 12)

  return (
    <div className="index-page">
      <div className="toolbar">
        <h1>
          <a href={href('metiers')} className="crumb">
            Métiers
          </a>{' '}
          › {occ.label}
        </h1>
      </div>
      <p className="muted">
        <SectorBadge s={occ.sector} /> · {occ.persons.length} personne{occ.persons.length > 1 ? 's' : ''} · {occ.records.length} mention
        {occ.records.length > 1 ? 's' : ''}
        {span(occ) && ` · ${span(occ)}`}
        {ages.length > 0 && ` · âge à la mention : ${Math.min(...ages)} à ${Math.max(...ages)} ans`}
      </p>

      <div className="occ-detail">
        <section className="card">
          <h2>Mentions</h2>
          <table className="table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Personne</th>
                <th>Âge</th>
                <th>Lieu</th>
              </tr>
            </thead>
            <tbody>
              {occ.records.map((r, i) => (
                <tr key={i}>
                  <td className="nowrap">{r.event.date?.text ?? '—'}</td>
                  <td>
                    <a href={href('fiche', r.person.id)}>
                      <SexDot sex={r.person.sex} /> {fullName(r.person)}
                    </a>{' '}
                    <span className="muted">{lifespan(r.person)}</span>
                    {r.event.value && r.event.value.trim() !== occ.label && <span className="muted small"> · « {r.event.value.trim()} »</span>}
                  </td>
                  <td className="nowrap">{r.age !== undefined ? `${r.age} ans` : ''}</td>
                  <td>{r.event.place ? <a href={href('lieux', r.event.place)}>{splitPlace(r.event.place).name}</a> : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <div className="occ-side">
          {heirs.length > 0 && (
            <section className="card">
              <h2>Transmis dans la famille</h2>
              <ul className="occ-heirs">
                {heirs.map(({ ancestor, relation, child }) => (
                  <li key={child.id}>
                    <a href={href('fiche', ancestor.id)}>{fullName(ancestor)}</a> → <a href={href('fiche', child.id)}>{fullName(child)}</a>
                    <span className="muted small"> · {relation.replace(/^(son|sa) /, '')}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {topPlaces.length > 0 && (
            <section className="card">
              <h2>Lieux d’exercice</h2>
              <div className="bars">
                {topPlaces.map(([place, count]) => (
                  <a key={place} className="bar-row" href={href('lieux', place)} title={place}>
                    <span className="bar-label">{splitPlace(place).name}</span>
                    <span className="bar">
                      <span style={{ width: `${(count / topPlaces[0][1]) * 100}%` }} />
                    </span>
                    <span className="bar-n">{count}</span>
                  </a>
                ))}
              </div>
            </section>
          )}
          <section className="card">
            <h2>Personnes</h2>
            <div className="chips">
              {occ.persons.map((p) => (
                <PersonChip key={p.id} p={p} />
              ))}
            </div>
          </section>
          {sectorPeers.length > 0 && (
            <section className="card">
              <h2>Même secteur</h2>
              <div className="occ-peers">
                {sectorPeers.map((o) => (
                  <a key={o.key} href={href('metiers', o.key)} className="tag">
                    {o.label} <span className="muted">{o.persons.length}</span>
                  </a>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  )
}

export function SectorBadge({ s }: { s: Sector }) {
  return (
    <span className={`sector-badge sector-${s.id}`} title={s.name}>
      {s.icon} {s.name}
    </span>
  )
}
