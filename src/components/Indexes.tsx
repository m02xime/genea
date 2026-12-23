import { useMemo, useState } from 'react'
import { fullName, lifespan, normalize, splitPlace, type Media } from '../gedcom/model'
import { deleteSource } from '../gedcom/edit'
import { useEditor } from '../editor'
import { go, href } from '../router'
import { Empty, EventLine, PersonChip, SexDot, useDb } from './common'
import { askConfirm } from './dialogs'
import { SourceDialog } from './EditDialogs'
import { Icon } from './Icon'
import { MediaDialog, MediaThumb, MediaViewer } from './MediaUI'

type Sort = 'alpha' | 'count'

/** Sur un écran tactile, placer le curseur dans le filtre ouvrirait le clavier à chaque page. */
const autoFocus = window.matchMedia('(hover: hover)').matches

function SortToggle({ sort, setSort }: { sort: Sort; setSort: (s: Sort) => void }) {
  return (
    <div className="seg">
      <button className={sort === 'alpha' ? 'on' : ''} onClick={() => setSort('alpha')}>
        A → Z
      </button>
      <button className={sort === 'count' ? 'on' : ''} onClick={() => setSort('count')}>
        Fréquence
      </button>
    </div>
  )
}

// ——— Patronymes ———

export function Surnames({ name }: { name?: string }) {
  const db = useDb()
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<Sort>('alpha')

  const list = useMemo(() => {
    const n = normalize(q)
    const all = [...db.surnames.entries()].filter(([s]) => normalize(s).includes(n))
    return sort === 'alpha' ? all.sort((a, b) => normalize(a[0]).localeCompare(normalize(b[0]))) : all.sort((a, b) => b[1].length - a[1].length)
  }, [db, q, sort])

  if (name !== undefined) {
    const persons = [...(db.surnames.get(name) ?? [])].sort((a, b) => (a.birthYear ?? 9999) - (b.birthYear ?? 9999))
    const years = persons.map((p) => p.birthYear).filter((y): y is number => y !== undefined)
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
          {years.length > 0 && ` · de ${Math.min(...years)} à ${Math.max(...years)}`}
        </p>
        {!persons.length && <Empty>Personne ne porte ce nom dans l’arbre.</Empty>}
        <div className="chips grid">
          {persons.map((p) => (
            <PersonChip key={p.id} p={p} />
          ))}
        </div>
      </div>
    )
  }

  const letters = [...new Set(list.map(([s]) => normalize(s)[0]?.toUpperCase()).filter(Boolean))]

  return (
    <div className="index-page">
      <div className="toolbar">
        <h1>Patronymes ({db.surnames.size.toLocaleString('fr-FR')})</h1>
        <input type="search" placeholder="Filtrer les noms…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus={autoFocus} />
        <SortToggle sort={sort} setSort={setSort} />
      </div>
      {sort === 'alpha' && (
        <div className="letters">
          {letters.map((l) => (
            <button key={l} onClick={() => document.getElementById('letter-' + l)?.scrollIntoView({ behavior: 'smooth' })}>
              {l}
            </button>
          ))}
        </div>
      )}
      <div className="name-grid">
        {list.map(([s, persons], i) => {
          const l = normalize(s)[0]?.toUpperCase()
          const firstOfLetter = sort === 'alpha' && (i === 0 || normalize(list[i - 1][0])[0]?.toUpperCase() !== l)
          return (
            <a key={s} id={firstOfLetter ? 'letter-' + l : undefined} href={href('noms', s)} className="name-item">
              <span>{s}</span>
              <span className="count">{persons.length}</span>
            </a>
          )
        })}
      </div>
      {!list.length && <Empty>Aucun patronyme ne correspond.</Empty>}
    </div>
  )
}

// ——— Lieux ———

export function Places({ place }: { place?: string }) {
  const db = useDb()
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<Sort>('count')

  const list = useMemo(() => {
    const n = normalize(q)
    const all = [...db.places.entries()].filter(([s]) => normalize(s).includes(n))
    return sort === 'alpha' ? all.sort((a, b) => normalize(a[0]).localeCompare(normalize(b[0]))) : all.sort((a, b) => b[1].length - a[1].length)
  }, [db, q, sort])

  if (place !== undefined) {
    // Lieu écrit comme dans le fichier (avec code postal, virgule finale) : on retrouve son entrée d'index
    const key = db.places.has(place) ? place : splitPlace(place).full
    const refs = [...(db.places.get(key) ?? [])].sort((a, b) => (a.event.date?.sort || 9e9) - (b.event.date?.sort || 9e9))
    return (
      <div className="index-page">
        <div className="toolbar">
          <h1>
            <a href={href('lieux')} className="crumb">
              Lieux
            </a>{' '}
            › {splitPlace(place).name}
          </h1>
          <a className="btn" href={href('carte', key)}>
            🗺 Voir sur la carte
          </a>
        </div>
        <p className="muted">{key}</p>
        {!refs.length && <Empty>Aucun événement à cet endroit dans l’arbre.</Empty>}
        <table className="table" hidden={!refs.length}>
          <thead>
            <tr>
              <th>Date</th>
              <th>Événement</th>
              <th>Personne</th>
            </tr>
          </thead>
          <tbody>
            {refs.map((r, i) => {
              const p = db.persons.get(r.personId)!
              return (
                <tr key={i}>
                  <td className="nowrap">{r.event.date?.text ?? '—'}</td>
                  <td>{r.event.label}</td>
                  <td>
                    <a href={href('fiche', p.id)}>
                      <SexDot sex={p.sex} /> {fullName(p)}
                    </a>{' '}
                    <span className="muted">{lifespan(p)}</span>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    )
  }

  return (
    <div className="index-page">
      <div className="toolbar">
        <h1>Lieux ({db.places.size.toLocaleString('fr-FR')})</h1>
        <input type="search" placeholder="Filtrer les lieux…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus={autoFocus} />
        <SortToggle sort={sort} setSort={setSort} />
        <a className="btn" href={href('carte')}>
          🗺 Carte
        </a>
      </div>
      <div className="name-grid wide">
        {list.map(([s, refs]) => {
          const pp = splitPlace(s)
          return (
            <a key={s} href={href('lieux', s)} className="name-item" title={s}>
              <span>
                {pp.name}
                {pp.context && <span className="muted"> · {pp.context}</span>}
              </span>
              <span className="count">{refs.length}</span>
            </a>
          )
        })}
      </div>
      {!list.length && <Empty>Aucun lieu ne correspond.</Empty>}
    </div>
  )
}

// ——— Sources ———

export function Sources({ id }: { id?: string }) {
  const db = useDb()
  const editor = useEditor()
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<'new' | 'edit' | null>(null)
  const [viewer, setViewer] = useState<number | null>(null)
  /** document de la source en cours de modification, ou 'new' pour un ajout */
  const [doc, setDoc] = useState<Media | 'new' | null>(null)

  if (id !== undefined) {
    const s = db.sources.get(id)
    if (!s) return <Empty>Source introuvable.</Empty>
    const owners = [...(db.citedBy.get(id) ?? [])]
    return (
      <div className="index-page">
        <div className="toolbar">
          <h1>
            <a href={href('sources')} className="crumb">
              Sources
            </a>{' '}
            › {s.title}
          </h1>
          <button className="btn edit-only" onClick={() => setEditing('edit')}>
            <Icon name="edit" size={16} /> Modifier
          </button>
          <button
            className="btn edit-only"
            onClick={async () => {
              const n = owners.length
              const text = n ? `Elle est citée par ${n} fiche${n > 1 ? 's' : ''} : ces citations seront retirées aussi.` : undefined
              if (!(await askConfirm(`Supprimer « ${s.title} » ?`, { text, confirm: 'Supprimer', danger: true }))) return
              editor.apply('Source supprimée', (d) => deleteSource(d, id))
              go('sources')
            }}
          >
            <Icon name="trash" size={16} /> Supprimer
          </button>
        </div>
        {editing === 'edit' && <SourceDialog source={s} onClose={() => setEditing(null)} />}
        <section className="card">
          {s.abbreviation && <p className="muted">Titre abrégé : {s.abbreviation}</p>}
          {s.author && <p>Auteur : {s.author}</p>}
          {s.agency && <p>Organisme : {s.agency}</p>}
          {s.publication && <p>Publication : {s.publication}</p>}
          {s.coverage.length > 0 && <p>Couvre : {s.coverage.join(' ; ')}</p>}
          {s.repositories.map((r, i) => (
            <div className="repo" key={i}>
              <p>
                🏛 Conservée {r.name ? <>à : <b>{r.name}</b></> : 'dans un dépôt non précisé'}
                {r.callNumbers.length > 0 && <> — cote {r.callNumbers.join(', ')}</>}
              </p>
              {(r.address || r.web) && (
                <p className="muted small">
                  {r.address}
                  {r.address && r.web && ' · '}
                  {r.web && (
                    <a href={/^https?:\/\//i.test(r.web) ? r.web : `https://${r.web}`} target="_blank" rel="noreferrer">
                      {r.web}
                    </a>
                  )}
                </p>
              )}
              {r.notes.map((n, k) => (
                <p className="note" key={k}>
                  {n}
                </p>
              ))}
            </div>
          ))}
          {s.text && <blockquote>{s.text}</blockquote>}
          {s.notes.map((n, i) => (
            <p className="note" key={i}>
              {n}
            </p>
          ))}
        </section>
        <section className="card">
          <div className="card-head">
            <h2>Documents {s.media.length > 0 && <span className="muted">({s.media.length})</span>}</h2>
            <button type="button" className="btn small edit-only" onClick={() => setDoc('new')}>
              + Photo / document
            </button>
          </div>
          {s.media.length ? (
            <div className="media-grid">
              {s.media.map((m, i) => (
                <MediaThumb key={i} media={m} onClick={() => setViewer(i)} />
              ))}
            </div>
          ) : (
            <p className="muted small">Aucun document joint à cette source (couverture du registre, page de titre…).</p>
          )}
        </section>
        {viewer !== null && (
          <MediaViewer
            items={s.media}
            start={viewer}
            onClose={() => setViewer(null)}
            onEdit={(m) => {
              setViewer(null)
              setDoc(m)
            }}
          />
        )}
        {doc && <MediaDialog owner={s.node} media={doc === 'new' ? undefined : doc} defaultType="Autre document" onClose={() => setDoc(null)} />}
        <h2>Citée par</h2>
        <div className="chips grid">
          {owners.map((o) => {
            const p = db.persons.get(o)
            if (p) return <PersonChip key={o} p={p} />
            const f = db.families.get(o)
            if (!f) return null
            const h = f.husb ? db.persons.get(f.husb) : undefined
            const w = f.wife ? db.persons.get(f.wife) : undefined
            return (
              <div key={o} className="chip chip-U">
                <span className="chip-name">
                  Famille {h && <a href={href('fiche', h.id)}>{fullName(h)}</a>} {h && w && '∞'} {w && <a href={href('fiche', w.id)}>{fullName(w)}</a>}
                </span>
                {f.marriage && (
                  <span className="chip-meta">
                    <EventLine e={f.marriage} />
                  </span>
                )}
              </div>
            )
          })}
        </div>
      </div>
    )
  }

  const n = normalize(q)
  const list = [...db.sources.values()].filter((s) => normalize(s.title).includes(n)).sort((a, b) => a.title.localeCompare(b.title))
  return (
    <div className="index-page">
      <div className="toolbar">
        <h1>Sources ({db.sources.size})</h1>
        <input type="search" placeholder="Filtrer les sources…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus={autoFocus} />
        <button className="btn primary edit-only" onClick={() => setEditing('new')}>
          + Nouvelle source
        </button>
      </div>
      {editing === 'new' && <SourceDialog onClose={() => setEditing(null)} />}
      <div className="name-grid wide">
        {list.map((s) => (
          <a key={s.id} href={href('sources', s.id)} className="name-item">
            <span>{s.title}</span>
            <span className="count">{db.citedBy.get(s.id)?.size ?? 0}</span>
          </a>
        ))}
      </div>
      {!list.length && <Empty>Aucune source.</Empty>}
    </div>
  )
}

