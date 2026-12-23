import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { useEditor } from '../editor'
import type { RecordKind } from '../gedcom/act'
import { ACT_KINDS, readJournal, RESULTS, type Reading } from '../gedcom/journal'
import { fullName, lifespan, normalize, splitPlace } from '../gedcom/model'
import { clueText, periodText } from '../gedcom/period'
import { GAP_COLUMNS, GAP_KEYS, gapKey, gapsOf, researchFront, type Act, type Front as FrontRow, type GapColumn, type GapRow, type GapState } from '../gedcom/research'
import { lineageMembers, sosaNumbers, sosaRoot } from '../gedcom/sosa'
import { go, href } from '../router'
import { getPref, setPref } from '../storage'
import { ActDialog, type ActStart } from './ActDialog'
import { Censuses } from './Censuses'
import { Empty, Place, SexDot, useDb } from './common'
import { Enigmas } from './Enigmas'
import { emptyReading, JournalDialog } from './JournalDialog'
import { LineageSeg, useLineage } from './Lineage'
import { Questions } from './Questions'
import { actsOf, Sites } from './Sites'

const PAGE = 50
const TABS = [
  ['front', 'Prochains actes'],
  ['actes', 'Actes manquants'],
  ['sites', 'Sites en ligne'],
  ['recensements', 'Recensements'],
  ['questions', 'Questions à la famille'],
  ['lacunes', 'Lacunes'],
  ['enigmes', 'Énigmes'],
  ['journal', 'Journal'],
] as const
export type ResearchTab = (typeof TABS)[number][0]
/** « enigmes:@I1@ » : l'onglet, puis la personne sur qui ouvrir un dossier. */
export const researchTab = (arg?: string): ResearchTab => TABS.find(([t]) => t === arg?.split(':')[0])?.[0] ?? 'front'

/** Informations que l'utilisateur a renoncé à trouver (« personne:colonne »), propres à chaque arbre. */
export function readGapsIgnored(treeId?: string): Set<string> {
  try {
    return new Set(JSON.parse(getPref(`gapsOk:${treeId}`) ?? '[]'))
  } catch {
    return new Set()
  }
}

const fmt = (n: number) => n.toLocaleString('fr-FR')
/** Tous les mots cherchés se trouvent dans l'un ou l'autre des textes. */
export const matches = (q: string, ...texts: (string | undefined)[]) => {
  const words = normalize(q).split(/\s+/).filter(Boolean)
  if (!words.length) return true
  const all = normalize(texts.filter(Boolean).join(' '))
  return words.every((w) => all.includes(w))
}

export interface Common {
  ignored: Set<string>
  journal: Reading[]
  toggle: (keys: string[], on: boolean) => void
  onRead: (r: Reading) => void
  /** ouvre la saisie de l'acte trouvé */
  onEnter: (a: Act) => void
  q: string
}

function More({ shown, total, onMore }: { shown: number; total: number; onMore: () => void }) {
  return total > shown ? (
    <button className="btn small" onClick={onMore}>
      Afficher la suite ({fmt(total - shown)})
    </button>
  ) : null
}

/** Un acte à chercher : quoi, quand, où, et ce qui permet de le dire. */
export function ActLine({ act, onRead, onEnter, named, tree }: { act: Act; named?: boolean; /** autre arbre : ses fiches ne s'ouvrent pas d'ici */ tree?: string } & Pick<Common, 'onRead' | 'onEnter'>) {
  const when = periodText(act.when)
  const last = act.readings[0]
  const note = () => {
    const y = act.left ?? act.when
    // Des années trop larges ne disent rien du registre lu : elles restent à saisir
    const narrow = y.min !== undefined && y.max !== undefined && y.max - y.min <= 20
    onRead({ ...emptyReading(), kind: act.kind, place: act.place ?? '', from: narrow ? y.min : undefined, to: narrow ? y.max : undefined, persons: act.about.map((p) => p.id) })
  }
  return (
    <div className={`act ${act.closed ? 'closed' : ''}`}>
      <div className="act-text">
        <b>{ACT_KINDS[act.kind].split(' /')[0]}</b>
        {named && (
          <>
            {' '}
            {/^[aeiouyh]/i.test(normalize(fullName(act.about[0]))) ? 'd’' : 'de '}
            {act.about.map((p, i) => (
              <span key={p.id}>
                {i > 0 && ' et '}
                {tree ? fullName(p) : <a href={href('fiche', p.id)}>{fullName(p)}</a>}
              </span>
            ))}
            {tree && <span className="muted small"> (arbre « {tree} »)</span>}
          </>
        )}
        {when ? <> · {act.known && !act.clues.length ? act.known : when}</> : <span className="muted"> · date inconnue</span>}
        {act.place ? (
          <>
            {' '}
            · {act.placeWhy && <span className="muted">à essayer : </span>}
            {tree ? splitPlace(act.place).name : <Place place={act.place} />}
          </>
        ) : (
          <span className="muted"> · lieu inconnu</span>
        )}
        {act.placeWhy && <span className="muted small"> ({act.placeWhy})</span>}
        {act.clues.length > 0 && (
          <details className="clues small">
            <summary>D’où vient cette période ?</summary>
            {act.clues.map((c, i) => (
              <div key={i}>{clueText(c)}</div>
            ))}
          </details>
        )}
        {last && (
          <div className="small muted">
            {act.closed ? '✓ Déjà lu sans succès' : act.left ? `Reste à lire : ${periodText(act.left)}` : `Déjà lu : ${RESULTS[last.result].toLowerCase()}`}
            {last.ref && ` · ${last.ref}`}
          </div>
        )}
      </div>
      {!tree && (
        <div className="act-buttons edit-only">
          <button className="btn small" title="L’acte est trouvé : saisir ce qu’il dit" onClick={() => onEnter(act)}>
            Saisir l’acte
          </button>
          <button className="btn small" title="Noter dans le journal que ce registre a été lu" onClick={note}>
            Noter une lecture
          </button>
        </div>
      )}
    </div>
  )
}

function Front({ ignored, journal, toggle, onRead, onEnter, q }: Common) {
  const db = useDb()
  const [lineage, setLineage] = useLineage()
  const [limit, setLimit] = useState(PAGE)
  const { open, dropped } = useMemo(() => researchFront(db, ignored, journal), [db, ignored, journal])
  const members = useMemo(() => lineageMembers(db, lineage), [db, lineage])
  const list = open.filter((f) => (!members || members.has(f.person.id)) && matches(q, fullName(f.person), ...f.acts.map((a) => a.place)))
  const both = (f: FrontRow) => [gapKey(f.person.id, 'pere'), gapKey(f.person.id, 'mere')]
  return (
    <>
      <div className="filters">
        <LineageSeg value={lineage} onChange={setLineage} label="Branche" />
      </div>
      <section className="card">
        <p className="muted small">
          Ascendants directs du Sosa 1 dont un parent manque, du plus proche au plus lointain, avec les actes qui nomment en général les parents et que l’arbre ne cite pas encore.
        </p>
        {!list.length && <Empty>Aucun ancêtre à remonter ici.</Empty>}
        <ul className="check-list">
          {list.slice(0, limit).map((f) => (
            <li key={f.person.id}>
              <div className="front-body">
                <div className="front-head">
                  <span className="sosa">{f.sosa.toLocaleString('fr-FR')}</span>
                  <a href={href('fiche', f.person.id)}>
                    <b>{fullName(f.person)}</b>
                  </a>
                  <span className="muted small">{lifespan(f.person)}</span>
                  <span className="front-missing">cherche : {f.missing}</span>
                  <button className="linklike small" title="Ses parents resteront inconnus : ne plus proposer cette personne" onClick={() => toggle(both(f), true)}>
                    Ne plus chercher
                  </button>
                  <a className="small edit-only" href={href('recherche', `enigmes:${f.person.id}`)} title="Poser la question, les hypothèses et les indices">
                    Ouvrir une énigme
                  </a>
                </div>
                {f.acts.map((a) => (
                  <ActLine key={a.key} act={a} onRead={onRead} onEnter={onEnter} />
                ))}
                {!f.acts.length && (
                  <p className="muted small">Ses actes connus sont déjà cités : relisez-les, ou cherchez du côté des frères et sœurs, des témoins et des contrats de mariage.</p>
                )}
              </div>
            </li>
          ))}
        </ul>
        <More shown={limit} total={list.length} onMore={() => setLimit(limit + 200)} />
      </section>
      {dropped.length > 0 && (
        <details className="card">
          <summary>
            {fmt(dropped.length)} ancêtre{dropped.length > 1 ? 's' : ''} dont on ne cherche plus les parents
          </summary>
          <ul className="check-list">
            {dropped.map((f) => (
              <li key={f.person.id}>
                <a href={href('fiche', f.person.id)}>{fullName(f.person)}</a>
                <button className="btn small" onClick={() => toggle(both(f), false)}>
                  Chercher à nouveau
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  )
}

type Group = 'personne' | 'commune' | 'periode'

function groupName(a: Act, by: Group): string {
  if (by === 'personne') return a.person.surname || 'Nom inconnu'
  if (by === 'commune') return a.place ? splitPlace(a.place).name : 'Lieu inconnu'
  const y = a.when.min ?? a.when.max
  if (y === undefined) return 'Date inconnue'
  const decade = Math.floor(y / 10) * 10
  return `${decade} – ${decade + 9}`
}

function Missing({ ignored, journal, onRead, onEnter, q }: Common) {
  const db = useDb()
  const [lineage, setLineage] = useLineage()
  const [kind, setKind] = useState('')
  const [group, setGroup] = useState<Group>('commune')
  const [limit, setLimit] = useState(20)
  const acts = useMemo(() => actsOf(db, ignored, journal, lineage), [db, lineage, ignored, journal])
  const groups = useMemo(() => {
    const out = new Map<string, Act[]>()
    for (const a of acts) {
      if ((kind && a.kind !== kind) || !matches(q, a.place, ...a.about.map(fullName))) continue
      const k = groupName(a, group)
      const list = out.get(k)
      if (list) list.push(a)
      else out.set(k, [a])
    }
    const last = (k: string) => Number(/ inconnue?$/.test(k))
    return [...out].sort((a, b) => last(a[0]) - last(b[0]) || (group === 'commune' ? b[1].length - a[1].length : a[0].localeCompare(b[0], 'fr', { numeric: true })))
  }, [acts, kind, group, q])
  const total = groups.reduce((n, g) => n + g[1].length, 0)
  return (
    <>
      <div className="filters">
        <LineageSeg value={lineage} onChange={setLineage} label="Branche" />
        <select aria-label="Sorte d’acte" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">Tous les actes</option>
          <option value="naissance">Naissances</option>
          <option value="mariage">Mariages</option>
          <option value="deces">Décès</option>
        </select>
        <select
          aria-label="Classement"
          value={group}
          onChange={(e) => {
            setGroup(e.target.value as Group)
            setLimit(20)
          }}
        >
          <option value="commune">Classés par commune</option>
          <option value="periode">Classés par période</option>
          <option value="personne">Classés par patronyme</option>
        </select>
      </div>
      <p className="muted small">
        {fmt(total)} acte{total > 1 ? 's' : ''} de naissance, de mariage ou de décès sans source ni document dans l’arbre.
      </p>
      {!total && <Empty>Aucun acte manquant ici.</Empty>}
      {groups.slice(0, limit).map(([title, list]) => (
        <ActGroup key={title} title={title} list={list} onRead={onRead} onEnter={onEnter} />
      ))}
      <More shown={limit} total={groups.length} onMore={() => setLimit(limit + 50)} />
    </>
  )
}

function ActGroup({ title, list, onRead, onEnter }: { title: string; list: Act[] } & Pick<Common, 'onRead' | 'onEnter'>) {
  const [limit, setLimit] = useState(20)
  const at = (a: Act) => a.when.min ?? a.when.max ?? 9999
  const sorted = [...list].sort((a, b) => Number(a.closed) - Number(b.closed) || at(a) - at(b))
  return (
    <section className="card">
      <h2>
        {title} <span className="count">{fmt(list.length)}</span>
      </h2>
      {sorted.slice(0, limit).map((a) => (
        <ActLine key={a.key} act={a} onRead={onRead} onEnter={onEnter} named />
      ))}
      <More shown={limit} total={list.length} onMore={() => setLimit(limit + 100)} />
    </section>
  )
}

const STATES: Record<GapState, [string, string]> = {
  complet: ['✓', 'Complet'],
  imprecis: ['≈', 'Imprécis'],
  manquant: ['✗', 'Manquant'],
  ignore: ['–', 'Ignoré'],
  sans: ['·', 'Sans objet'],
}
const DATED = ['naissance', 'mariage', 'deces'] as const

/** Un texte qui commence par = + - @ serait pris pour une formule par le tableur. */
const csvCell = (v: string) => `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`

export function downloadCsv(name: string, lines: string[][]) {
  const a = document.createElement('a')
  // Marque d'ordre des octets : sans elle, Excel lit mal les accents
  a.href = URL.createObjectURL(new Blob(['\ufeff' + lines.map((l) => l.map(csvCell).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

function gapsCsv(list: GapRow[]): string[][] {
  const head = ['Sosa', 'Nom', 'Prénoms', 'Dates', ...GAP_KEYS.map((k) => GAP_COLUMNS[k]), 'Naissance probable', 'Mariage probable', 'Décès probable']
  const lines = list.map((r) => [
    r.sosa?.toString() ?? '',
    r.person.surname,
    r.person.given,
    lifespan(r.person),
    ...GAP_KEYS.map((k) => STATES[r[k].state][1]),
    ...DATED.map((k) => (r[k].state !== 'ignore' && r[k].period ? periodText(r[k].period!) : '')),
  ])
  return [head, ...lines]
}

function Gaps({ ignored, toggle, q }: Common) {
  const db = useDb()
  const editor = useEditor()
  const [lineage, setLineage] = useLineage()
  const [column, setColumn] = useState<GapColumn | ''>('')
  const [sort, setSort] = useState<'nom' | 'annee' | 'sosa'>('nom')
  const [limit, setLimit] = useState(100)
  const [open, setOpen] = useState<string | null>(null)
  const rows = useMemo(() => {
    const root = sosaRoot(db)
    const sosa = root ? sosaNumbers(db, root) : new Map<string, bigint>()
    const members = lineageMembers(db, lineage)
    return db.personList.filter((p) => !members || members.has(p.id)).map((p) => ({ ...gapsOf(db, p, ignored), sosa: sosa.get(p.id) }) as GapRow)
  }, [db, lineage, ignored])
  const list = useMemo(() => {
    const out = rows.filter(
      (r) => (!column || r[column].state === 'manquant' || r[column].state === 'imprecis') && matches(q, fullName(r.person), ...r.person.events.map((e) => e.place)),
    )
    if (sort === 'annee') out.sort((a, b) => (a.person.birthYear ?? 9999) - (b.person.birthYear ?? 9999))
    // Ceux qui n'ont pas de numéro Sosa viennent après
    if (sort === 'sosa') out.sort((a, b) => (a.sosa === b.sosa ? 0 : a.sosa === undefined ? 1 : b.sosa === undefined ? -1 : a.sosa < b.sosa ? -1 : 1))
    return out
  }, [rows, column, sort, q])

  const exportCsv = () => {
    downloadCsv('lacunes.csv', gapsCsv(list))
    editor.toast(`Tableau exporté : ${fmt(list.length)} personne${list.length > 1 ? 's' : ''}`)
  }

  return (
    <>
      <div className="filters">
        <LineageSeg value={lineage} onChange={setLineage} label="Branche" />
        <select aria-label="Information manquante" value={column} onChange={(e) => setColumn(e.target.value as GapColumn | '')}>
          <option value="">Toutes les personnes</option>
          {GAP_KEYS.map((k) => (
            <option key={k} value={k}>
              À compléter : {GAP_COLUMNS[k].toLowerCase()}
            </option>
          ))}
        </select>
        <select aria-label="Tri" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
          <option value="nom">Par nom</option>
          <option value="annee">Par année de naissance</option>
          <option value="sosa">Par numéro Sosa</option>
        </select>
        <button className="btn small export-only" onClick={exportCsv} disabled={!list.length}>
          Exporter en CSV
        </button>
      </div>
      <p className="muted small gap-legend">
        {fmt(list.length)} personne{list.length > 1 ? 's' : ''} :
        {Object.entries(STATES).map(([k, [icon, label]]) => (
          <span key={k} className={`gap gap-${k}`}>
            <b>{icon}</b> {label}
          </span>
        ))}
      </p>
      {!list.length ? (
        <Empty>Rien à compléter ici.</Empty>
      ) : (
        <div className="table-scroll">
          <table className="table gaps">
            <thead>
              <tr>
                <th>Personne</th>
                {GAP_KEYS.map((k) => (
                  <th key={k}>{GAP_COLUMNS[k]}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {list.slice(0, limit).map((r) => (
                <tr key={r.person.id}>
                  <td>
                    <SexDot sex={r.person.sex} /> <a href={href('fiche', r.person.id)}>{fullName(r.person)}</a>
                    <div className="muted small">
                      {r.sosa !== undefined && <span className="sosa">{r.sosa.toLocaleString('fr-FR')}</span>} {lifespan(r.person)}
                    </div>
                  </td>
                  {GAP_KEYS.map((k) => {
                    const g = r[k]
                    const [icon, label] = STATES[g.state]
                    const key = gapKey(r.person.id, k)
                    const can = g.state === 'manquant' || g.state === 'imprecis' || g.state === 'ignore'
                    return (
                      <td key={k}>
                        <button
                          type="button"
                          className={`gap gap-${g.state}`}
                          disabled={!can}
                          aria-expanded={can ? open === key : undefined}
                          title={[label, g.detail].filter(Boolean).join(' : ')}
                          aria-label={`${GAP_COLUMNS[k]} : ${label}`}
                          onClick={() => setOpen(open === key ? null : key)}
                        >
                          <b>{icon}</b>
                          {g.period && g.state !== 'ignore' && <span className="small"> {periodText(g.period)}</span>}
                        </button>
                        {open === key && (
                          <div className="gap-detail small">
                            {g.detail && <div>{g.detail}</div>}
                            {g.state !== 'ignore' &&
                              [g.period?.from, g.period?.to].map(
                                (c, i) =>
                                  c && (
                                    <div key={i} className="muted">
                                      {clueText(c)}
                                    </div>
                                  ),
                              )}
                            <button
                              className="linklike"
                              onClick={() => {
                                toggle([key], g.state !== 'ignore')
                                setOpen(null)
                              }}
                            >
                              {g.state === 'ignore' ? 'Chercher à nouveau' : 'Ne plus chercher'}
                            </button>
                          </div>
                        )}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <More shown={limit} total={list.length} onMore={() => setLimit(limit + 200)} />
    </>
  )
}

/** Un lien du journal n'est ouvrable que si c'est une adresse web. */
export const isWeb = (url: string) => /^https?:\/\//i.test(url)

const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.']

/** Actes trouvés, mois par mois, sur un an. */
function FoundByMonth({ journal }: { journal: Reading[] }) {
  const now = new Date()
  const months = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - 11 + i, 1)
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
    return { key, label: MONTHS[d.getMonth()], year: d.getFullYear(), n: journal.filter((r) => r.result === 'trouve' && r.day.startsWith(key)).length }
  })
  const most = Math.max(...months.map((m) => m.n))
  if (!most) return null
  const total = months.reduce((n, m) => n + m.n, 0)
  return (
    <section className="card">
      <h2>
        Actes trouvés sur douze mois <span className="count">{fmt(total)}</span>
      </h2>
      <ol className="months">
        {months.map((m) => (
          <li key={m.key} title={`${m.label} ${m.year} : ${fmt(m.n)} trouvé${m.n > 1 ? 's' : ''}`}>
            <span className="months-n">{m.n || ''}</span>
            <span className="months-bar" style={{ height: `${(m.n / most) * 72}px` }} />
            <span className="muted">{m.label}</span>
          </li>
        ))}
      </ol>
    </section>
  )
}

function Journal({ journal, onRead, q }: Common) {
  const db = useDb()
  const [result, setResult] = useState('')
  const personsOf = (r: Reading) => r.persons.flatMap((id) => db.persons.get(id) ?? [])
  const list = journal.filter((r) => (!result || r.result === result) && matches(q, r.place, r.ref, r.repository, r.note, ...personsOf(r).map(fullName)))
  return (
    <>
      <div className="filters">
        <select aria-label="Résultat" value={result} onChange={(e) => setResult(e.target.value)}>
          <option value="">Tous les résultats</option>
          {Object.entries(RESULTS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
        <button className="btn small primary edit-only" onClick={() => onRead(emptyReading())}>
          + Registre lu
        </button>
      </div>
      <FoundByMonth journal={journal} />
      <section className="card">
        <p className="muted small">
          Les registres que vous avez lus, même sans rien y trouver : les prochains actes en tiennent compte. Le journal est enregistré dans l’arbre ; les personnes avec qui vous partagez l’arbre le voient aussi.
        </p>
        {!list.length && <Empty>{journal.length ? 'Aucune lecture ne correspond.' : 'Le journal est vide.'}</Empty>}
        <ul className="check-list">
          {list.map((r) => (
            <li key={r.id}>
              <div>
                <b>{ACT_KINDS[r.kind]}</b>
                {r.place && <> · {splitPlace(r.place).name}</>}
                {r.from !== undefined && <> · {r.to !== undefined && r.to !== r.from ? `${r.from} – ${r.to}` : r.from}</>}
                <span className={`reading reading-${r.result}`}>{RESULTS[r.result]}</span>
                <div className="muted small">
                  {[r.repository, r.ref, r.day && `lu le ${r.day.split('-').reverse().join('/')}`].filter(Boolean).join(' · ')}
                  {isWeb(r.link) && (
                    <>
                      {' '}
                      ·{' '}
                      <a href={r.link} target="_blank" rel="noreferrer">
                        ouvrir le registre
                      </a>
                    </>
                  )}
                </div>
                {r.persons.length > 0 && (
                  <div className="check-persons">
                    {personsOf(r).map((p) => (
                      <a key={p.id} href={href('fiche', p.id)}>
                        {fullName(p)}
                      </a>
                    ))}
                  </div>
                )}
                {r.note && <div className="small note">{r.note}</div>}
              </div>
              <button className="btn small edit-only" onClick={() => onRead(r)}>
                Modifier
              </button>
            </li>
          ))}
        </ul>
      </section>
    </>
  )
}

/** Recherche en archives : quoi chercher ensuite, ce qui manque, ce qui a déjà été lu. */
export function Research({ treeId, tab, about }: { treeId?: string; tab: ResearchTab; /** personne sur qui ouvrir une énigme */ about?: string }) {
  const db = useDb()
  const [ignored, setIgnored] = useState(() => readGapsIgnored(treeId))
  const [reading, setReading] = useState<Reading | null>(null)
  const [entering, setEntering] = useState<ActStart | null>(null)
  const [text, setText] = useState('')
  const q = useDeferredValue(text)
  const journal = useMemo(() => readJournal(db), [db])
  const tabs = useRef<HTMLDivElement>(null)
  // Sur téléphone les onglets défilent : celui de la page reste visible
  useEffect(() => {
    const seg = tabs.current, on = seg?.querySelector<HTMLElement>('.on')
    if (seg && on) seg.scrollLeft = on.offsetLeft - seg.offsetLeft - (seg.clientWidth - on.offsetWidth) / 2
  }, [tab])
  const toggle = (keys: string[], on: boolean) => {
    const next = new Set(ignored)
    for (const k of keys) {
      if (on) next.add(k)
      else next.delete(k)
    }
    setIgnored(next)
    setPref(`gapsOk:${treeId}`, next.size ? JSON.stringify([...next]) : null)
  }
  const enter = (a: Act) => setEntering({ kind: a.kind as RecordKind, personId: a.about[0].id, familyId: a.family?.id, place: a.placeWhy ? '' : a.place })
  const common: Common = { ignored, journal, toggle, onRead: setReading, onEnter: enter, q }
  const Tab = { front: Front, actes: Missing, lacunes: Gaps, journal: Journal, recensements: Censuses, sites: undefined, enigmes: undefined, questions: undefined }[tab]
  return (
    <div className="index-page checks research">
      <div className="toolbar">
        <h1>Recherche en archives</h1>
        <input type="search" aria-label="Filtrer par nom ou commune" placeholder="Nom ou commune…" value={text} onChange={(e) => setText(e.target.value)} />
        <div className="seg" ref={tabs}>
          {TABS.map(([t, label]) => (
            <button key={t} className={t === tab ? 'on' : ''} aria-pressed={t === tab} onClick={() => go('recherche', t)}>
              {label}
              {t === 'journal' && journal.length > 0 && ` (${journal.length})`}
            </button>
          ))}
        </div>
      </div>
      {Tab && <Tab {...common} />}
      {tab === 'sites' && <Sites {...common} treeId={treeId} />}
      {tab === 'questions' && <Questions key={about} {...common} about={about} />}
      {tab === 'enigmes' && <Enigmas key={about} {...common} about={about} />}
      {entering && <ActDialog start={entering} onClose={() => setEntering(null)} />}
      {reading && <JournalDialog value={reading} onClose={() => setReading(null)} />}
    </div>
  )
}
