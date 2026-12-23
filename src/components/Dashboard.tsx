import { useMemo } from 'react'
import { occupationIndex, occupationKey } from '../gedcom/occupations'
import { ageAt, splitPlace, unionsOf, type GEvent, type Person } from '../gedcom/model'
import { checkTree } from '../gedcom/checks'
import { readJournal } from '../gedcom/journal'
import { researchFront } from '../gedcom/research'
import { sosaRoot } from '../gedcom/sosa'
import { href } from '../router'
import { readIgnored } from './Checks'
import { readGapsIgnored } from './Research'
import { PersonChip, PersonLink, useDb } from './common'

interface Props {
  fileName: string
  encoding: string
  homeId?: string
  treeId?: string
  onReimport: () => void
}

/** Page d'accueil : vue d'ensemble et statistiques de l'arbre. */
export function Dashboard({ fileName, encoding, homeId, treeId, onReimport }: Props) {
  const db = useDb()

  const s = useMemo(() => {
    const persons = [...db.persons.values()]
    const men = persons.filter((p) => p.sex === 'M').length
    const women = persons.filter((p) => p.sex === 'F').length
    const years = persons.flatMap((p) => [p.birthYear, p.deathYear]).filter((y): y is number => y !== undefined && y > 0)
    const ages = persons.map((p) => (p.death?.tag === 'DEAT' ? ageAt(p, p.death.date) : undefined)).filter((a): a is number => a !== undefined)

    const centuries = new Map<number, number>()
    for (const p of persons) {
      if (!p.birthYear) continue
      // 1900 appartient au 19ᵉ siècle, 1901 au 20ᵉ
      const c = Math.ceil(p.birthYear / 100)
      centuries.set(c, (centuries.get(c) ?? 0) + 1)
    }

    const topNames = [...db.surnames.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 12)
    const topPlaces = [...db.places.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 12)

    const topOcc = [...occupationIndex(db).values()]
      .sort((a, b) => b.persons.length - a.persons.length)
      .slice(0, 10)
      .map((o) => [o.label, o.persons.length] as [string, number])

    // Ancêtre le plus ancien (naissance la plus reculée)
    const oldest = persons.filter((p) => p.birth?.date?.sort).sort((a, b) => a.birth!.date!.sort - b.birth!.date!.sort)[0]

    return {
      count: persons.length, men, women, families: db.families.size,
      minYear: years.length ? Math.min(...years) : undefined,
      maxYear: years.length ? Math.max(...years) : undefined,
      avgAge: ages.length ? Math.round(ages.reduce((a, b) => a + b, 0) / ages.length) : undefined,
      centuries: [...centuries.entries()].sort((a, b) => a[0] - b[0]),
      topNames, topPlaces, topOcc, oldest,
    }
  }, [db])

  const home = homeId ? db.persons.get(homeId) : undefined
  const root = sosaRoot(db)
  const start = home ?? root
  const checks = useMemo(() => {
    const ignored = readIgnored(treeId)
    return { issues: checkTree(db).filter((i) => !ignored.has(i.key)).length, front: researchFront(db, readGapsIgnored(treeId), readJournal(db)).open.length }
  }, [db, treeId])
  // Naissances, mariages et décès dont c'est bientôt l'anniversaire (jour connu, d'ici la fin du mois)
  const today = new Date()
  const anniversaries = useMemo(() => {
    const seen = new Set<GEvent>()
    const out: { p: Person; e: GEvent; day: number; years: number }[] = []
    for (const p of db.persons.values()) {
      for (const e of [...p.events, ...unionsOf(db, p).flatMap((u) => u.family.events)]) {
        const d = e.date
        if (!['BIRT', 'MARR', 'DEAT'].includes(e.tag) || !d?.year || d.approx || seen.has(e)) continue
        seen.add(e)
        const month = Math.floor((d.sort % 10000) / 100), day = d.sort % 100
        if (month === today.getMonth() + 1 && day >= today.getDate()) out.push({ p, e, day, years: today.getFullYear() - d.year })
      }
    }
    return out.filter((x) => x.years > 0).sort((a, b) => a.day - b.day || b.years - a.years).slice(0, 6)
  }, [db]) // eslint-disable-line react-hooks/exhaustive-deps
  const maxCentury = Math.max(1, ...s.centuries.map(([, n]) => n))
  const maxName = s.topNames[0]?.[1].length ?? 1
  const maxPlace = s.topPlaces[0]?.[1].length ?? 1
  const maxOcc = s.topOcc[0]?.[1] ?? 1

  return (
    <div className="dashboard">
      <div className="toolbar">
        <h1>Vue d’ensemble</h1>
        <span className="muted small dash-file">
          {fileName} · {db.header.source ?? 'logiciel inconnu'}
          {db.header.date && ` · exporté le ${db.header.date.toLowerCase()}`}
          {db.header.gedcom && ` · GEDCOM ${db.header.gedcom}`} · {encoding}
        </span>
        <button className="btn small edit-only direct-only" onClick={onReimport} title="Reprendre une nouvelle version du fichier (nouvel export Filae…)">
          ⟳ Mettre à jour depuis un fichier
        </button>
      </div>

      <div className="stats-row">
        <div className="stat"><b>{s.count.toLocaleString('fr-FR')}</b><span>personnes</span></div>
        <div className="stat"><b>{s.families.toLocaleString('fr-FR')}</b><span>familles</span></div>
        <a className="stat" href={href('noms')}><b>{db.surnames.size.toLocaleString('fr-FR')}</b><span>patronymes</span></a>
        <a className="stat" href={href('lieux')}><b>{db.places.size.toLocaleString('fr-FR')}</b><span>lieux</span></a>
        {s.minYear !== undefined && <div className="stat"><b>{s.minYear} – {s.maxYear}</b><span>période couverte</span></div>}
        {s.avgAge !== undefined && <div className="stat"><b>{s.avgAge} ans</b><span>âge moyen au décès</span></div>}
      </div>

      <div className="dash-grid">
        {(home || s.oldest) && (
          <section className="card">
            <h2>Points de départ</h2>
            {home && (
              <>
                <h3>Dernière personne consultée</h3>
                <PersonChip p={home} />
              </>
            )}
            {root && root !== home && (
              <>
                <h3>Sosa 1 de l’arbre</h3>
                <PersonChip p={root} />
              </>
            )}
            {s.oldest && s.oldest !== home && (
              <>
                <h3>Ancêtre le plus ancien</h3>
                <PersonChip p={s.oldest} />
              </>
            )}
            <p className="muted small keys-only">
              Astuce : <kbd>Ctrl</kbd>+<kbd>K</kbd> ou <kbd>/</kbd> pour chercher n’importe qui.
            </p>
          </section>
        )}

        <section className="card">
          <h2>Explorer</h2>
          <div className="dash-tiles">
            {start && <a href={href('famille', start.id)}><b>Famille</b><span>{start.given.split(' ')[0] || 'La personne'} et ses proches, sur un plan</span></a>}
            {start && <a href={href('arbre', start.id)}><b>Ascendance</b><span>en arbre, en roue ou en liste</span></a>}
            <a href={href('frise')}><b>Frise</b><span>les vies face à l’histoire</span></a>
            <a href={href('carte')}><b>Carte</b><span>lieux et déplacements</span></a>
            <a href={href('album')}><b>Album</b><span>photos et actes</span></a>
            <a href={href('livre')}><b>Livre de famille</b><span>à imprimer ou à offrir</span></a>
          </div>
        </section>

        <section className="card">
          <h2>Faire avancer l’arbre</h2>
          <div className="dash-links">
            <a href={href('verifier')}>
              {checks.issues ? (
                <>
                  <b>{checks.issues.toLocaleString('fr-FR')}</b> incohérence{checks.issues > 1 ? 's' : ''} à vérifier
                </>
              ) : (
                '✓ Aucune incohérence trouvée'
              )}
            </a>
            <a href={href('recherche')}>
              <b>{checks.front.toLocaleString('fr-FR')}</b> ancêtre{checks.front > 1 ? 's' : ''} dont les parents restent à trouver
            </a>
            <a href={href('statistiques')}>Statistiques : âges, familles, prénoms, distances…</a>
            <a href={href('parente')}>Trouver le lien de parenté entre deux personnes</a>
          </div>
          {anniversaries.length > 0 && (
            <>
              <h3>Anniversaires d’ici la fin du mois</h3>
              <ul className="dash-days">
                {anniversaries.map(({ p, e, day, years }, i) => (
                  <li key={i}>
                    <span className="dash-day">{day === today.getDate() ? 'auj.' : `le ${day}`}</span>
                    <span>
                      {e.label} de <PersonLink p={p} />
                      <span className="muted small">
                        {' '}
                        · il y a {years} an{years > 1 ? 's' : ''}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>

        <section className="card">
          <h2>Répartition</h2>
          <div className="gender-bar" title={`${s.men} hommes, ${s.women} femmes`}>
            <span className="g-M" style={{ flex: s.men }} />
            <span className="g-F" style={{ flex: s.women }} />
            <span className="g-U" style={{ flex: s.count - s.men - s.women }} />
          </div>
          <p className="small">
            <span className="sex-dot sex-M" /> {s.men} hommes &nbsp; <span className="sex-dot sex-F" /> {s.women} femmes
            {s.count - s.men - s.women > 0 && <> &nbsp; <span className="sex-dot sex-U" /> {s.count - s.men - s.women} inconnus</>}
          </p>
          <h3>Naissances par siècle</h3>
          <div className="bars">
            {s.centuries.map(([c, n]) => (
              <div className="bar-row" key={c}>
                <span className="bar-label">{c}ᵉ s.</span>
                <span className="bar"><span style={{ width: `${(n / maxCentury) * 100}%` }} /></span>
                <span className="bar-n">{n}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="card">
          <h2>Patronymes les plus fréquents</h2>
          <div className="bars">
            {s.topNames.map(([name, ps]) => (
              <a className="bar-row" key={name} href={href('noms', name)}>
                <span className="bar-label">{name}</span>
                <span className="bar"><span style={{ width: `${(ps.length / maxName) * 100}%` }} /></span>
                <span className="bar-n">{ps.length}</span>
              </a>
            ))}
          </div>
          <a className="more" href={href('noms')}>Tous les patronymes →</a>
        </section>

        <section className="card">
          <h2>Lieux les plus cités</h2>
          <div className="bars">
            {s.topPlaces.map(([full, refs]) => (
              <a className="bar-row" key={full} href={href('lieux', full)} title={full}>
                <span className="bar-label">{splitPlace(full).name}</span>
                <span className="bar"><span style={{ width: `${(refs.length / maxPlace) * 100}%` }} /></span>
                <span className="bar-n">{refs.length}</span>
              </a>
            ))}
          </div>
          <a className="more" href={href('lieux')}>Tous les lieux →</a>
        </section>

        {s.topOcc.length > 0 && (
          <section className="card">
            <h2>Professions</h2>
            <div className="bars">
              {s.topOcc.map(([o, n]) => (
                <a className="bar-row" key={o} href={href('metiers', occupationKey(o))}>
                  <span className="bar-label">{o}</span>
                  <span className="bar"><span style={{ width: `${(n / maxOcc) * 100}%` }} /></span>
                  <span className="bar-n">{n}</span>
                </a>
              ))}
              <a className="linklike small" href={href('metiers')}>Tous les métiers, par secteur et par siècle →</a>
            </div>
          </section>
        )}
      </div>
    </div>
  )
}
