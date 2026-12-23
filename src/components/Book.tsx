// Livre de famille : couverture, arbre, une notice par ancêtre et index, à imprimer ou à enregistrer en PDF.

import { useMemo, useRef, useState, type ReactNode } from 'react'
import { useEditor } from '../editor'
import { ancestorLabel, generationOf, layoutAscent } from '../gedcom/ascent'
import { de, fullName, lifespan, parentsOf, splitPlace, unionsOf, type GEvent, type Media, type Person } from '../gedcom/model'
import { inWords } from '../gedcom/dates'
import { yearsBetween } from '../gedcom/period'
import { isHidden } from '../gedcom/privacy'
import { sosaNumbers, sosaRoot } from '../gedcom/sosa'
import { isStory, storyBody, storyNote } from '../gedcom/story'
import { isImage, useMediaUrl } from '../media'
import { getPref, setPref } from '../storage'
import { Empty, inSentence, Place, useDb } from './common'
import { PersonPicker } from './forms'
import { useCropped } from './MediaUI'

interface Options {
  title: string
  author: string
  preface: string
  gens: number
  tree: boolean
  photos: boolean
  notes: boolean
  /** le récit de vie remplace les phrases de la notice */
  stories: boolean
  index: boolean
  /** des personnes vivantes, ne donner que le nom */
  discreet: boolean
}
const DEFAULTS: Options = { title: '', author: '', preface: '', gens: 5, tree: true, photos: true, notes: true, stories: true, index: true, discreet: true }
const ALL = 999
const PHOTOS = 4

const readOptions = (treeId?: string): Options => {
  try {
    return { ...DEFAULTS, ...JSON.parse(getPref(`book:${treeId}`) ?? '{}') }
  } catch {
    return DEFAULTS
  }
}

const portraitOf = (p: Person) => {
  const images = p.media.filter((m) => isImage(m.file, m.form))
  return images.find((m) => m.primary) ?? images[0]
}

/** `data-waiting` : l'impression attend que l'image soit là. */
function Picture({ media, className, caption, whole }: { media: Media; className: string; caption?: string; /** toute la photo, même si un visage y est désigné */ whole?: boolean }) {
  const file = useMediaUrl(media.file)
  const url = useCropped(file, whole && media.face ? undefined : media.crop)
  if (file === null) return null
  return (
    <figure className={className} data-waiting={url ? undefined : true}>
      {url && <img src={url} alt={caption ?? ''} />}
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  )
}

function When({ e }: { e: GEvent }) {
  return (
    <>
      {e.date && inWords(inSentence(e.date.text))}
      {e.place && (
        <>
          {e.date && ' '}à <Place place={e.place} />
        </>
      )}
    </>
  )
}

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/** Quatre générations sur une page. */
function BookTree({ root, life }: { root: Person; life: (p: Person) => string }) {
  const db = useDb()
  const { cells, links, bounds: b } = useMemo(() => {
    const drawn = layoutAscent(db, root, { gens: 4, above: [], below: [], children: [] })
    return { ...drawn, cells: drawn.cells.filter((c) => c.kind === 'person') }
  }, [db, root])
  const keys = new Set(cells.map((c) => c.key))
  return (
    <svg className="book-tree" viewBox={`${b.x - 4} ${b.y - 4} ${b.w + 8} ${b.h + 8}`} role="img" aria-label={`Ascendance ${de(fullName(root))} sur quatre générations`}>
      {links.filter((l) => keys.has(l.key)).map((l) => <path key={l.key} d={l.d} className={l.branch !== undefined ? `branch-${l.branch}` : undefined} />)}
      {cells.map((c) => (
        <g key={c.key} className={c.branch !== undefined ? `branch-${c.branch}` : undefined}>
          <rect x={c.x} y={c.y} width={c.w} height={c.h} rx="8" />
          <text x={c.x + 12} y={c.y + 25}>
            {cut(`${c.p.given.split(' ')[0]} ${c.p.surname}`, 23)}
          </text>
          <text x={c.x + 12} y={c.y + 46} className="life">
            {life(c.p)}
          </text>
        </g>
      ))}
    </svg>
  )
}

export function Book({ treeId, treeName }: { treeId?: string; treeName: string }) {
  const db = useDb()
  const { canExport, toast } = useEditor()
  const [options, setOptions] = useState(() => readOptions(treeId))
  const [rootId, setRootId] = useState<string>()
  const [picking, setPicking] = useState(false)
  const [printing, setPrinting] = useState(false)
  const sheets = useRef<HTMLDivElement>(null)
  const root = (rootId ? db.persons.get(rootId) : undefined) ?? sosaRoot(db)

  const numbers = useMemo(() => (root ? sosaNumbers(db, root) : new Map<string, bigint>()), [db, root])
  const chapters = useMemo(() => {
    const out: [bigint, Person][][] = []
    for (const [id, n] of numbers) (out[generationOf(n)] ??= []).push([n, db.persons.get(id)!])
    return out.map((list) => list.sort((a, b) => (a[0] < b[0] ? -1 : 1)))
  }, [db, numbers])
  if (!root) return <Empty>Cet arbre est vide.</Empty>

  const o = options
  const set = (patch: Partial<Options>) => {
    const next = { ...o, ...patch }
    setOptions(next)
    setPref(`book:${treeId}`, JSON.stringify(next))
  }
  const most = chapters.length
  const kept = chapters.slice(0, o.gens)
  const people = kept.flat()
  const quiet = (p: Person) => o.discreet && isHidden(db, p.id)
  const life = (p: Person) => (quiet(p) ? '' : inWords(lifespan(p)))
  const anchor = (n: bigint) => `livre-${n}`
  const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ block: 'start' })
  /** Nom suivi du numéro, si la personne a sa notice dans le livre. */
  const name = (p: Person, before = (s: string) => s) => {
    const n = numbers.get(p.id)
    const inside = n !== undefined && generationOf(n) < kept.length
    return (
      <>
        {before(fullName(p))}
        {inside && <span className="book-ref"> (n° {n.toLocaleString('fr-FR')})</span>}
      </>
    )
  }
  const e = (p: Person) => (p.sex === 'F' ? 'e' : '')

  const notice = (n: bigint, p: Person): ReactNode => {
    const { father, mother } = parentsOf(db, p)
    const portrait = o.photos && !quiet(p) ? portraitOf(p) : undefined
    const photos = o.photos && !quiet(p) ? p.media.filter((m) => m !== portrait && isImage(m.file, m.form)).slice(0, PHOTOS) : []
    const age = p.death?.tag === 'DEAT' ? yearsBetween(p.birth?.date, p.death.date) : undefined
    const child = p.sex === 'F' ? 'Fille' : p.sex === 'M' ? 'Fils' : 'Enfant'
    const story = o.stories && !quiet(p) ? storyNote(p) : undefined
    return (
      <article className="book-person" key={p.id} id={anchor(n)}>
        {portrait && <Picture media={portrait} className="book-portrait" />}
        <h3>
          <span className="book-number">{n.toLocaleString('fr-FR')}</span> {p.given} <span className="surname">{p.surname}</span>
        </h3>
        <p className="book-relation">
          {[n > 1n && ancestorLabel(generationOf(n), p.sex), life(p)].filter(Boolean).join(' · ')}
        </p>
        {story && <p className="book-note">{storyBody(story)}</p>}
        {(father || mother) && (
          <p>
            {child} {father && name(father, de)}
            {father && mother && ' et '}
            {mother && name(mother, de)}.
          </p>
        )}
        {!quiet(p) && !story && (
          <>
            {p.birth && (p.birth.date || p.birth.place) && (
              <p>
                {p.birth.tag === 'BIRT' ? 'Né' : 'Baptisé'}
                {e(p)} <When e={p.birth} />.
              </p>
            )}
            {p.occupations.length > 0 && <p>Profession : {p.occupations.join(', ').toLowerCase()}.</p>}
          </>
        )}
        {unionsOf(db, p).map((u) => {
          const wedding = u.family.marriage
          const told = wedding && (wedding.date || wedding.place) && !quiet(p) && !(u.spouse && quiet(u.spouse))
          return (
            <div key={u.family.id}>
              {(told || u.spouse) && (
                <p>
                  {told ? (
                    <>
                      Marié{e(p)} <When e={wedding} />
                      {u.spouse && <> avec {name(u.spouse)}</>}
                    </>
                  ) : (
                    <>En couple avec {name(u.spouse!)}</>
                  )}
                  .
                </p>
              )}
              {u.children.length > 0 && (
                <p className="book-children">
                  {u.children.length > 1 ? `${u.children.length} enfants` : 'Un enfant'} :{' '}
                  {u.children.map((c, i) => (
                    <span key={c.id}>
                      {i > 0 && ', '}
                      {c.given || fullName(c)}
                      {life(c) && ` (${life(c)})`}
                    </span>
                  ))}
                  .
                </p>
              )}
            </div>
          )
        })}
        {!quiet(p) && !story && p.death && (p.death.date || p.death.place) && (
          <p>
            {p.death.tag === 'DEAT' ? 'Décédé' : 'Inhumé'}
            {e(p)} <When e={p.death} />
            {age !== undefined && `, à ${age} an${age > 1 ? 's' : ''}`}.
          </p>
        )}
        {o.notes && !quiet(p) && p.notes.filter((text) => !isStory(text)).map((text, i) => <p className="book-note" key={i}>{text}</p>)}
        {photos.length > 0 && (
          <div className="book-photos">
            {photos.map((m) => <Picture key={m.file} media={m} className="book-photo" whole caption={m.title ?? m.type} />)}
          </div>
        )}
      </article>
    )
  }

  // Index : numéros des notices, plus sûrs que des pages qui changent avec le papier
  const names = new Map<string, bigint[]>(), places = new Map<string, bigint[]>()
  const note = (map: Map<string, bigint[]>, key: string, n: bigint) => {
    const list = map.get(key) ?? []
    if (!list.includes(n)) map.set(key, [...list, n])
  }
  if (o.index)
    for (const [n, p] of people) {
      if (p.surname) note(names, p.surname, n)
      if (!quiet(p)) for (const ev of p.events) if (ev.place) note(places, splitPlace(ev.place).name, n)
    }
  const index = (title: string, map: Map<string, bigint[]>) =>
    map.size > 0 && (
      <>
        <h3>{title}</h3>
        <ul className="book-index">
          {[...map].sort((a, b) => a[0].localeCompare(b[0], 'fr')).map(([key, list]) => (
            <li key={key}>
              {key} <span className="muted">{list.map((n) => n.toLocaleString('fr-FR')).join(', ')}</span>
            </li>
          ))}
        </ul>
      </>
    )

  /** Les images arrivent après la page : l'impression les attend, dix secondes au plus. */
  const print = async () => {
    setPrinting(true)
    const limit = Date.now() + 10_000
    const waiting = () => !!sheets.current?.querySelector('[data-waiting]') || [...(sheets.current?.querySelectorAll('img') ?? [])].some((i) => !i.complete)
    while (waiting() && Date.now() < limit) await new Promise((r) => setTimeout(r, 150))
    if (waiting()) toast('Certaines images n’ont pas pu être chargées : elles manquent dans le livre.', { error: true })
    setPrinting(false)
    setTimeout(() => window.print(), 60)
  }

  const check = (key: 'tree' | 'photos' | 'notes' | 'stories' | 'index' | 'discreet', label: string) => (
    <label className="book-check">
      <input type="checkbox" checked={o[key]} onChange={(ev) => set({ [key]: ev.target.checked })} /> {label}
    </label>
  )
  const title = o.title.trim() || `La famille ${root.surname || treeName}`
  const chapterTitle = (g: number) => (g === 0 ? 'Point de départ' : g === 1 ? 'Parents' : g === 2 ? 'Grands-parents' : g === 3 ? 'Arrière-grands-parents' : `Génération ${g + 1}`)
  const cover = o.photos && !quiet(root) ? portraitOf(root) : undefined

  return (
    <div className="book-page index-page">
      <div className="toolbar">
        <h1>Livre de famille</h1>
        <button className="btn primary export-only" onClick={print} disabled={printing}>
          {printing ? 'Préparation des images…' : 'Imprimer ou enregistrer en PDF'}
        </button>
      </div>
      <section className="card book-options">
        <div className="book-fields">
          <label>
            Titre
            <input value={o.title} placeholder={`La famille ${root.surname || treeName}`} onChange={(ev) => set({ title: ev.target.value })} />
          </label>
          <label>
            Auteur
            <input value={o.author} onChange={(ev) => set({ author: ev.target.value })} />
          </label>
          <label>
            Générations
            <select value={Math.min(o.gens, most)} onChange={(ev) => set({ gens: Number(ev.target.value) === most ? ALL : Number(ev.target.value) })}>
              {Array.from({ length: most }, (_, i) => i + 1).map((g) => (
                <option key={g} value={g}>
                  {g === most ? `Toutes (${g})` : g}
                </option>
              ))}
            </select>
          </label>
          <label className="wide-field">
            Préface
            <textarea rows={3} value={o.preface} onChange={(ev) => set({ preface: ev.target.value })} />
          </label>
        </div>
        <div className="book-checks">
          {check('tree', 'Arbre')}
          {check('photos', 'Photos')}
          {check('notes', 'Notes')}
          {check('stories', 'Récits de vie')}
          {check('index', 'Index')}
          {check('discreet', 'Personnes vivantes : le nom seulement')}
        </div>
        <p className="muted small">
          Ascendance <b>{de(fullName(root))}</b>{' '}
          <button className="linklike small" onClick={() => setPicking(!picking)}>
            {picking ? 'Annuler' : 'Changer'}
          </button>{' '}
          · {people.length.toLocaleString('fr-FR')} notice{people.length > 1 ? 's' : ''}.
          {canExport ? ' Pour un PDF, choisissez « Enregistrer au format PDF » comme imprimante.' : ' Le propriétaire de cet arbre n’autorise pas l’export.'}
          {(o.notes || o.stories) && o.discreet && ' Relisez les notes et les récits : ils peuvent citer des personnes vivantes.'}
        </p>
        {picking && (
          <PersonPicker
            focus
            onPick={(p) => {
              setRootId(p.id)
              setPicking(false)
            }}
          />
        )}
      </section>

      <div className="book" ref={sheets}>
        <section className="book-sheet book-cover">
          {cover && <Picture media={cover} className="book-cover-photo" />}
          <h1>{title}</h1>
          <p>Ascendance {de(fullName(root))}</p>
          {o.author.trim() && <p className="book-author">{o.author}</p>}
          <p className="book-year">{new Date().getFullYear()}</p>
        </section>
        {o.preface.trim() && (
          <section className="book-sheet">
            <h2>Préface</h2>
            <p className="book-note">{o.preface}</p>
          </section>
        )}
        <section className="book-sheet">
          <h2>Sommaire</h2>
          <ol className="book-contents">
            {kept.map((list, g) => (
              <li key={g}>
                <button type="button" onClick={() => jump(`livre-gen-${g}`)}>
                  {chapterTitle(g)}
                </button>
                <span className="muted">
                  n° {list[0][0].toLocaleString('fr-FR')}
                  {list.length > 1 && ` à ${list[list.length - 1][0].toLocaleString('fr-FR')}`}
                </span>
              </li>
            ))}
          </ol>
          <p className="muted small">Chaque ancêtre porte un numéro : le père d’une personne a le double du sien, la mère le double plus un.</p>
        </section>
        {o.tree && (
          <section className="book-sheet">
            <h2>Arbre</h2>
            <BookTree root={root} life={life} />
          </section>
        )}
        {kept.map((list, g) => (
          <section className="book-sheet" key={g} id={`livre-gen-${g}`}>
            <h2>{chapterTitle(g)}</h2>
            {list.map(([n, p]) => notice(n, p))}
          </section>
        ))}
        {o.index && (
          <section className="book-sheet">
            <h2>Index</h2>
            <p className="muted small">Les nombres sont les numéros des notices.</p>
            {index('Noms', names)}
            {index('Lieux', places)}
          </section>
        )}
      </div>
    </div>
  )
}
