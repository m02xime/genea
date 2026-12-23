import { lazy, Suspense, useMemo } from 'react'
import { fullName, splitPlace } from '../gedcom/model'
import { centuryLabel } from '../gedcom/stats'
import { surnameFacts, type SurnamePlace } from '../gedcom/surname'
import { href } from '../router'
import { Empty, PersonChip, useDb } from './common'

const SurnameMap = lazy(() => import('./SurnameMap').then((m) => ({ default: m.SurnameMap })))

const PLACES = 8
const period = (p: SurnamePlace) => (p.minYear === undefined ? '' : p.minYear === p.maxYear ? `${p.minYear}` : `${p.minYear} – ${p.maxYear}`)

/** Fiche d'un patronyme : où et quand il est porté, par qui, et sous quelles orthographes. */
export function SurnamePage({ name }: { name: string }) {
  const db = useDb()
  const persons = useMemo(() => [...(db.surnames.get(name) ?? [])].sort((a, b) => (a.birthYear ?? 9999) - (b.birthYear ?? 9999)), [db, name])
  const f = useMemo(() => surnameFacts(db, name), [db, name])
  const years = persons.map((p) => p.birthYear).filter((y): y is number => y !== undefined)
  const first = years[0], last = years[years.length - 1]
  const mostPlace = Math.max(1, ...f.places.map((p) => p.n))
  const mostCentury = Math.max(1, ...f.centuries.map(([, n]) => n))
  return (
    <div className="index-page">
      <div className="toolbar">
        <h1>
          <a href={href('noms')} className="crumb">
            Patronymes
          </a>{' '}
          › <span className="surname">{name}</span>
        </h1>
      </div>
      <p className="muted">
        {persons.length} porteur{persons.length > 1 ? 's' : ''}
        {years.length > 0 && (first === last ? ` · naissance en ${first}` : ` · naissances de ${first} à ${last}`)}
      </p>
      {!persons.length && <Empty>Personne ne porte ce nom dans l’arbre.</Empty>}
      {persons.length > 0 && (
        <div className="dash-grid">
          {f.places.length > 0 && (
            <section className="card">
              <h2>Où le nom est porté</h2>
              <Suspense fallback={<div className="surname-map" />}>
                <SurnameMap places={f.places} />
              </Suspense>
              <div className="bars">
                {f.places.slice(0, PLACES).map((p) => (
                  <a className="bar-row surname-place" key={p.key} href={href('lieux', p.key)} title={`${p.key} : ${p.n} porteur${p.n > 1 ? 's' : ''}`}>
                    <span className="bar-label">{splitPlace(p.key).name}</span>
                    <span className="bar">
                      <span style={{ width: `${(p.n / mostPlace) * 100}%` }} />
                    </span>
                    <span className="bar-n">{p.n}</span>
                    <span className="muted small">{period(p)}</span>
                  </a>
                ))}
              </div>
              {f.places.length > PLACES && (
                <p className="muted small">
                  et {f.places.length - PLACES} autre{f.places.length > PLACES + 1 ? 's lieux' : ' lieu'}
                </p>
              )}
            </section>
          )}
          <section className="card surname-facts">
            {f.oldest && (
              <>
                <h2>Porteur le plus ancien</h2>
                <div className="chips">
                  <PersonChip p={f.oldest.person} />
                </div>
              </>
            )}
            {f.centuries.length > 0 && (
              <>
                <h3>Naissances par siècle</h3>
                <div className="bars">
                  {f.centuries.map(([c, n]) => (
                    <div className="bar-row" key={c}>
                      <span className="bar-label">{centuryLabel(c)}</span>
                      <span className="bar">
                        <span style={{ width: `${(n / mostCentury) * 100}%` }} />
                      </span>
                      <span className="bar-n">{n}</span>
                    </div>
                  ))}
                </div>
              </>
            )}
            {f.givens.length > 0 && (
              <>
                <h3>Prénoms les plus donnés</h3>
                <p>{f.givens.map(([g, n]) => (n > 1 ? `${g} (${n})` : g)).join(', ')}</p>
              </>
            )}
            {f.trades.length > 0 && (
              <>
                <h3>Métiers</h3>
                <p>
                  {f.trades.map((t, i) => (
                    <span key={t.key}>
                      {i > 0 && ', '}
                      <a href={href('metiers', t.key)}>{t.label.toLowerCase()}</a>
                      {t.n > 1 && ` (${t.n})`}
                    </span>
                  ))}
                </p>
              </>
            )}
            {f.heads.length > 0 && (
              <>
                <h3>Où les lignées s’arrêtent</h3>
                <p>
                  {f.heads.slice(0, 6).map((p, i) => (
                    <span key={p.id}>
                      {i > 0 && ', '}
                      <a href={href('fiche', p.id)}>{fullName(p)}</a>
                    </span>
                  ))}
                  {f.heads.length > 6 && ` et ${f.heads.length - 6} autre${f.heads.length > 7 ? 's' : ''}`} <span className="muted small">(parents inconnus)</span>
                </p>
              </>
            )}
            <h3>Orthographes voisines</h3>
            {f.variants.length ? (
              <p>
                {f.variants.map((v, i) => (
                  <span key={v.name}>
                    {i > 0 && ', '}
                    <a className="surname" href={href('noms', v.name)}>
                      {v.name}
                    </a>{' '}
                    ({v.n})
                  </span>
                ))}
              </p>
            ) : (
              <p className="muted small">Aucun autre nom de l’arbre ne se prononce de la même façon.</p>
            )}
          </section>
        </div>
      )}
      <div className="chips grid">
        {persons.map((p) => (
          <PersonChip key={p.id} p={p} />
        ))}
      </div>
    </div>
  )
}
