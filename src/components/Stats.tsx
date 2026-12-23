import { useMemo, useState, type ReactNode } from 'react'
import { splitPlace, type Person } from '../gedcom/model'
import { ages, calendar, centuryLabel, centuryOf, families, names, places, research, selectPersons, type Bar, type Measure, type Selection } from '../gedcom/stats'
import { loadGeoCache } from '../geo'
import { go, href } from '../router'
import { Empty, useDb } from './common'
import { LineageSeg, PersonsDialog, useLineage } from './Lineage'

const THEMES = [
  ['ages', 'Âges'],
  ['familles', 'Familles'],
  ['noms', 'Noms'],
  ['lieux', 'Lieux'],
  ['calendrier', 'Calendrier'],
  ['recherche', 'Recherche'],
] as const
type Theme = (typeof THEMES)[number][0]

type Show = (title: string, persons: Person[]) => void

const fmt = (n: number | undefined, digits = 0) => (n === undefined ? '—' : n.toLocaleString('fr-FR', { maximumFractionDigits: digits }))

/** Barres horizontales ; un clic ouvre la liste des personnes. */
function Bars({ title, bars, show }: { title: string; bars: Bar[]; show: Show }) {
  const max = Math.max(1, ...bars.map((b) => Math.abs(b.value ?? b.persons.length)))
  if (!bars.some((b) => b.persons.length)) return <p className="muted small">Pas assez de données.</p>
  return (
    <div className="bars">
      {bars.map((b, i) => {
        const v = b.value ?? b.persons.length
        return (
          <button
            type="button"
            key={i}
            className="bar-row bar-btn"
            disabled={!b.persons.length}
            onClick={() => show(`${title} : ${b.label}`, b.persons)}
            title={`${b.label} : ${fmt(v, 1)}${b.note ? ` (${b.note})` : ''}${b.persons.length ? ' — voir les personnes' : ''}`}
          >
            <span className="bar-label">{b.label}</span>
            <span className="bar">
              <span style={{ width: `${(Math.abs(v) / max) * 100}%` }} />
            </span>
            <span className="bar-n">{fmt(v, 1)}</span>
          </button>
        )
      })}
    </div>
  )
}

function Card({ title, hint, children }: { title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <section className="card">
      <h2>{title}</h2>
      {hint && <p className="muted small">{hint}</p>}
      {children}
    </section>
  )
}

/** Une mesure : médiane en grand, effectif toujours affiché, répartition et évolution par siècle. */
function MeasureCard({ title, m, unit, show, hint }: { title: string; m: Measure; unit: string; show: Show; hint?: string }) {
  return (
    <Card title={title} hint={hint}>
      {m.n === 0 ? (
        <p className="muted small">Pas assez de dates précises.</p>
      ) : (
        <>
          <p className="measure">
            <b>{fmt(m.median, 1)}</b> {unit} <span className="muted small">médiane · moyenne {fmt(m.mean, 1)} · sur {fmt(m.n)} cas</span>
          </p>
          {m.n < 10 && <p className="muted small">Trop peu de cas pour en tirer une tendance.</p>}
          <Bars title={title} bars={m.bars} show={show} />
          {m.byCentury.length > 1 && (
            <>
              <h3>Médiane par siècle de naissance</h3>
              <Bars title={title} bars={m.byCentury} show={show} />
            </>
          )}
        </>
      )}
      {m.excluded.length > 0 && (
        <button type="button" className="linklike small" onClick={() => show(`${title} : personnes non comptées`, m.excluded)}>
          {fmt(m.excluded.length)} personne{m.excluded.length > 1 ? 's' : ''} non comptée{m.excluded.length > 1 ? 's' : ''} (dates absentes ou imprécises)
        </button>
      )}
    </Card>
  )
}

function Ages({ list, direct, show }: { list: Person[]; direct: boolean; show: Show }) {
  const db = useDb()
  const s = useMemo(() => ages(db, list), [db, list])
  return (
    <>
      <MeasureCard
        title="Âge au décès"
        m={s.death}
        unit="ans"
        show={show}
        hint={direct ? 'Les ascendants directs ont tous vécu assez longtemps pour avoir des enfants : leur âge au décès est plus élevé que celui de leur famille entière.' : undefined}
      />
      <MeasureCard title="Âge au premier mariage" m={s.marriage} unit="ans" show={show} />
      <MeasureCard title="Âge à la première naissance" m={s.firstChild} unit="ans" show={show} />
      <MeasureCard title="Écart d’âge entre époux" m={s.spouses} unit="ans" show={show} hint="Positif quand le mari est l’aîné ; compté une fois par homme, avec sa première épouse." />
    </>
  )
}

function Families({ list, show }: { list: Person[]; show: Show }) {
  const db = useDb()
  const s = useMemo(() => families(db, list), [db, list])
  const n = s.childless.length
  return (
    <>
      <MeasureCard title="Enfants par couple" m={s.children} unit="enfants" show={show} hint={`Couples ayant au moins un enfant connu${n ? ` ; ${fmt(n)} autre${n > 1 ? 's n’en ont' : ' n’en a'} pas` : ''}.`} />
      <MeasureCard title="Intervalle entre deux naissances" m={s.interval} unit="ans" show={show} />
      <Card title="Morts dans l’enfance" hint={`Parmi les ${fmt(s.mortality.known)} personnes dont l’âge au décès est connu.`}>
        <Bars title="Morts dans l’enfance" bars={s.mortality.bars} show={show} />
      </Card>
      <Card title="Unions et veuvages">
        <Bars title="Unions" bars={s.unions} show={show} />
      </Card>
    </>
  )
}

function Names({ list, show }: { list: Person[]; show: Show }) {
  const db = useDb()
  const s = useMemo(() => names(db, list), [db, list])
  return (
    <>
      <Card title="Prénoms masculins">
        <Bars title="Prénom" bars={s.men} show={show} />
      </Card>
      <Card title="Prénoms féminins">
        <Bars title="Prénom" bars={s.women} show={show} />
      </Card>
      <Card title="Patronymes">
        <Bars title="Patronyme" bars={s.surnames} show={show} />
      </Card>
      <Card title="Prénoms transmis" hint={`Un prénom de l’enfant est le premier prénom d’un parent ou d’un grand-parent (parmi ${fmt(s.passed.known)} personnes dont une famille est connue).`}>
        <Bars title="Prénom transmis" bars={s.passed.bars} show={show} />
      </Card>
      <Card title="Prénoms en vogue, par siècle">
        {!s.centuries.length && <p className="muted small">Pas assez de données.</p>}
        <table className="mini-table">
          <tbody>
            {s.centuries.map((c) => (
              <tr key={c.century}>
                <th>{centuryLabel(c.century)}</th>
                {[c.men, c.women].map((top, i) => (
                  <td key={i}>
                    {top.map((b, k) => (
                      <span key={b.label}>
                        {k > 0 && ', '}
                        <button type="button" className="linklike" onClick={() => show(`${b.label}, ${centuryLabel(c.century)}`, b.persons)}>
                          {b.label}
                        </button>{' '}
                        <span className="muted small">{b.persons.length}</span>
                      </span>
                    ))}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  )
}

function PlacesTheme({ list, show }: { list: Person[]; show: Show }) {
  const db = useDb()
  const s = useMemo(() => {
    const cache = loadGeoCache()
    return places(db, list, (place) => {
      const key = splitPlace(place).full
      return db.placeCoords.get(key) ?? cache[key] ?? undefined
    })
  }, [db, list])
  const distance = (title: string, d: typeof s.spouses, hint: string) => (
    <Card title={title} hint={hint}>
      {d.n > 0 && (
        <p className="measure">
          <b>{fmt(d.median)}</b> km <span className="muted small">médiane, à vol d’oiseau · sur {fmt(d.n)} cas</span>
        </p>
      )}
      <Bars title={title} bars={d.bars} show={show} />
      {d.unplaced.length > 0 && (
        <p className="muted small">
          {fmt(d.unplaced.length)} cas non compté{d.unplaced.length > 1 ? 's' : ''}, faute de coordonnées : <a href={href('carte')}>localiser les lieux sur la carte</a>.
        </p>
      )}
    </Card>
  )
  return (
    <>
      <Card title="Communes de naissance">
        <Bars title="Né à" bars={s.births} show={show} />
      </Card>
      {distance('Distance entre les époux', s.spouses, 'Entre leurs lieux de naissance.')}
      {distance('Distance avec les parents', s.parents, 'Entre le lieu de naissance de la personne et celui de son père (à défaut, de sa mère).')}
    </>
  )
}

function Calendar({ list, show }: { list: Person[]; show: Show }) {
  const db = useDb()
  const s = useMemo(() => calendar(db, list), [db, list])
  return (
    <>
      <Card title="Naissances par mois">
        <Bars title="Naissances" bars={s.births} show={show} />
      </Card>
      <Card title="Mariages par mois" hint="Autrefois, l’Église évitait les mariages pendant le Carême et l’Avent.">
        <Bars title="Mariages" bars={s.marriages} show={show} />
      </Card>
      <Card title="Décès par mois">
        <Bars title="Décès" bars={s.deaths} show={show} />
      </Card>
    </>
  )
}

function ResearchTheme({ list, show }: { list: Person[]; show: Show }) {
  const db = useDb()
  const s = useMemo(() => research(db, list), [db, list])
  const meter = (rows: (Bar & { total: number })[], title: string) => (
    <div className="bars">
      {rows.map((b) => {
        const v = b.value ?? b.persons.length
        return (
          <button
            type="button"
            key={b.label}
            className="bar-row bar-btn wide-n"
            disabled={!b.persons.length}
            onClick={() => show(`${title} : ${b.label}`, b.persons)}
            title={`${b.label} : ${fmt(v)} sur ${fmt(b.total)}`}
          >
            <span className="bar-label">{b.label}</span>
            <span className="bar">
              <span style={{ width: `${b.total ? (v / b.total) * 100 : 0}%` }} />
            </span>
            <span className="bar-n">
              {fmt(v)} / {fmt(b.total)}
            </span>
          </button>
        )
      })}
    </div>
  )
  return (
    <>
      <Card title="Ascendance complétée" hint={`${fmt(s.ancestors)} ancêtre${s.ancestors > 1 ? 's' : ''} du Sosa 1. Ce cadre ne suit pas les filtres.`}>
        {meter(s.generations, 'Ascendance')}
        {s.doubled.length > 0 && (
          <button type="button" className="linklike small" onClick={() => show('Ancêtres présents par plusieurs lignées', s.doubled)}>
            Implexe : {fmt(s.doubled.length)} ancêtre{s.doubled.length > 1 ? 's' : ''} par plusieurs lignées
          </button>
        )}
      </Card>
      <Card title="Événements prouvés" hint="Une source ou un document est attaché à l’événement.">
        {meter(s.proofs, 'Prouvés')}
        <p className="small">
          <a href={href('recherche', 'actes')}>Voir les actes manquants →</a>
        </p>
      </Card>
      <Card title="Personnes sans doute vivantes" hint="Sans décès connu, et nées il y a moins de 100 ans d’après leurs dates ou celles de leur famille.">
        <button type="button" className="linklike" onClick={() => show('Sans doute vivantes', s.living)} disabled={!s.living.length}>
          {fmt(s.living.length)} personne{s.living.length > 1 ? 's' : ''}
        </button>
      </Card>
    </>
  )
}

function Filters({ value, onChange, centuries, name }: { value: Selection; onChange: (s: Selection) => void; centuries: number[]; name: string }) {
  return (
    <div className="filters" role="group" aria-label={name}>
      <LineageSeg value={value.lineage} onChange={(lineage) => onChange({ ...value, lineage })} label="Personnes comptées" />
      <select aria-label="Sexe" value={value.sex} onChange={(e) => onChange({ ...value, sex: e.target.value as Selection['sex'] })}>
        <option value="all">Hommes et femmes</option>
        <option value="M">Hommes</option>
        <option value="F">Femmes</option>
      </select>
      <select aria-label="Siècle de naissance" value={value.century ?? ''} onChange={(e) => onChange({ ...value, century: e.target.value ? Number(e.target.value) : undefined })}>
        <option value="">Tous les siècles</option>
        {centuries.map((c) => (
          <option key={c} value={c}>
            Nés au {c}ᵉ siècle
          </option>
        ))}
      </select>
    </div>
  )
}

/** Statistiques de l'arbre : par thème, filtrées, et comparées si on le demande. */
export function Stats({ arg }: { arg?: string }) {
  const db = useDb()
  const theme: Theme = THEMES.find(([t]) => t === arg)?.[0] ?? 'ages'
  const [lineage, setLineage] = useLineage()
  const [rest, setRest] = useState<Omit<Selection, 'lineage'>>({ sex: 'all' })
  const [other, setOther] = useState<Selection | null>(null)
  const [shown, setShown] = useState<{ title: string; persons: Person[] } | null>(null)
  const a = useMemo<Selection>(() => ({ lineage, ...rest }), [lineage, rest])
  const listA = useMemo(() => selectPersons(db, a), [db, a])
  const listB = useMemo(() => (other ? selectPersons(db, other) : null), [db, other])
  const centuries = useMemo(
    () => [...new Set([...db.persons.values()].flatMap((p) => (p.birthYear && p.birthYear > 0 ? [centuryOf(p.birthYear)] : [])))].sort((x, y) => x - y),
    [db],
  )
  const show: Show = (title, persons) => setShown({ title, persons })
  const setA = ({ lineage: l, ...r }: Selection) => {
    setLineage(l)
    setRest(r)
  }

  const view = (list: Person[], sel: Selection) => {
    if (!list.length) return <Empty>Personne dans cette sélection.</Empty>
    if (theme === 'ages') return <Ages list={list} direct={sel.lineage !== 'all'} show={show} />
    if (theme === 'familles') return <Families list={list} show={show} />
    if (theme === 'noms') return <Names list={list} show={show} />
    if (theme === 'lieux') return <PlacesTheme list={list} show={show} />
    if (theme === 'calendrier') return <Calendar list={list} show={show} />
    return <ResearchTheme list={list} show={show} />
  }
  const count = (n: number) => (
    <p className="muted small">
      {fmt(n)} personne{n > 1 ? 's' : ''} dans la sélection. Choisissez une barre pour voir les personnes.
    </p>
  )

  return (
    <div className="stats-page">
      <div className="toolbar">
        <h1>Statistiques</h1>
        <div className="seg">
          {THEMES.map(([t, label]) => (
            <button key={t} className={t === theme ? 'on' : ''} aria-pressed={t === theme} onClick={() => go('statistiques', t)}>
              {label}
            </button>
          ))}
        </div>
        <a className="btn" href={href('metiers')}>
          Métiers
        </a>
        <button className="btn" aria-pressed={!!other} onClick={() => setOther(other ? null : { ...a, lineage: a.lineage === 'all' ? 'direct' : 'all' })}>
          {other ? 'Ne plus comparer' : 'Comparer'}
        </button>
      </div>
      {listB && other ? (
        <div className="stats-compare">
          <div>
            <Filters name="Première sélection" value={a} onChange={setA} centuries={centuries} />
            {count(listA.length)}
            <div className="dash-grid one">{view(listA, a)}</div>
          </div>
          <div>
            <Filters name="Seconde sélection" value={other} onChange={setOther} centuries={centuries} />
            {count(listB.length)}
            <div className="dash-grid one">{view(listB, other)}</div>
          </div>
        </div>
      ) : (
        <>
          <Filters name="Sélection" value={a} onChange={setA} centuries={centuries} />
          {count(listA.length)}
          <div className="dash-grid">{view(listA, a)}</div>
        </>
      )}
      {shown && <PersonsDialog {...shown} onClose={() => setShown(null)} />}
    </div>
  )
}
