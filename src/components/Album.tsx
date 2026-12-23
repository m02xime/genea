import { useMemo, useState } from 'react'
import { albumOf, type AlbumItem } from '../gedcom/album'
import { fullName, normalize, type Media } from '../gedcom/model'
import { centuryLabel, centuryOf } from '../gedcom/stats'
import { isImage } from '../media'
import { href } from '../router'
import { Empty, useDb } from './common'
import { MediaDialog, MediaThumb, MediaViewer } from './MediaUI'

const PAGE = 60
const NO_TYPE = 'Sans type'
const typeOf = (i: AlbumItem) => i.m.type ?? (isImage(i.m.file, i.m.form) ? 'Photo' : NO_TYPE)
type Order = 'date' | 'personne' | 'type'
const ORDERS: [Order, string][] = [['date', 'Par date'], ['personne', 'Par personne'], ['type', 'Par type']]
const nameKey = (i: AlbumItem) => i.persons[0]?.sortKey ?? '~~'

/** Toutes les photos et tous les actes de l'arbre. */
export function Album() {
  const db = useDb()
  const [q, setQ] = useState('')
  const [type, setType] = useState('')
  const [century, setCentury] = useState('')
  const [order, setOrder] = useState<Order>('date')
  const [limit, setLimit] = useState(PAGE)
  const [viewer, setViewer] = useState<number | null>(null)
  const [editing, setEditing] = useState<AlbumItem | null>(null)

  const all = useMemo(() => albumOf(db), [db])
  const types = useMemo(() => {
    const n = new Map<string, number>()
    for (const i of all) n.set(typeOf(i), (n.get(typeOf(i)) ?? 0) + 1)
    return [...n].sort((a, b) => b[1] - a[1])
  }, [all])
  const centuries = useMemo(() => [...new Set(all.flatMap((i) => (i.year ? centuryOf(i.year) : [])))].sort((a, b) => a - b), [all])
  const list = useMemo(() => {
    const words = normalize(q).split(/\s+/).filter(Boolean)
    const kept = all.filter(
      (i) => (!type || typeOf(i) === type) && (!century || (century === '?' ? !i.year : !!i.year && centuryOf(i.year) === Number(century))) && words.every((w) => i.search.includes(w)),
    )
    const byDate = (a: AlbumItem, b: AlbumItem) => (a.year ?? 9999) - (b.year ?? 9999)
    const byName = (a: AlbumItem, b: AlbumItem) => nameKey(a).localeCompare(nameKey(b))
    return kept.sort((a, b) => (order === 'date' ? byDate(a, b) || byName(a, b) : order === 'personne' ? byName(a, b) || byDate(a, b) : typeOf(a).localeCompare(typeOf(b), 'fr') || byDate(a, b)))
  }, [all, q, type, century, order])
  const medias = useMemo(() => list.map((i) => i.m), [list])

  if (!all.length)
    return (
      <div className="index-page">
        <div className="toolbar">
          <h1>Album</h1>
        </div>
        <Empty>
          Aucune photo ni aucun acte dans cet arbre.
          <br />
          <span className="small">Ajoutez-en depuis la fiche d’une personne (carte « Médias »), ou importez une archive .zip ou .gdz qui en contient.</span>
        </Empty>
      </div>
    )
  const edit = (m: Media) => {
    setViewer(null)
    setEditing(list.find((i) => i.m === m) ?? null)
  }
  return (
    <div className="index-page album">
      <div className="toolbar">
        <h1>Album ({all.length.toLocaleString('fr-FR')})</h1>
        <input type="search" placeholder="Personne, titre, événement…" aria-label="Filtrer l’album" value={q} onChange={(e) => (setQ(e.target.value), setLimit(PAGE))} />
      </div>
      <div className="filters">
        <select aria-label="Type de document" value={type} onChange={(e) => (setType(e.target.value), setLimit(PAGE))}>
          <option value="">Tous les types</option>
          {types.map(([t, n]) => (
            <option key={t} value={t}>
              {t} ({n.toLocaleString('fr-FR')})
            </option>
          ))}
        </select>
        <select aria-label="Époque" value={century} onChange={(e) => (setCentury(e.target.value), setLimit(PAGE))}>
          <option value="">Toutes les époques</option>
          {centuries.map((c) => (
            <option key={c} value={c}>
              {centuryLabel(c)}
            </option>
          ))}
          <option value="?">Sans date</option>
        </select>
        <select aria-label="Ordre" value={order} onChange={(e) => setOrder(e.target.value as Order)}>
          {ORDERS.map(([o, label]) => (
            <option key={o} value={o}>
              {label}
            </option>
          ))}
        </select>
        {list.length < all.length && <span className="muted small">{list.length.toLocaleString('fr-FR')} sur {all.length.toLocaleString('fr-FR')}</span>}
      </div>
      {!list.length && <Empty>Aucun document ne correspond.</Empty>}
      <ul className="album-grid">
        {list.slice(0, limit).map((i, n) => (
          <li key={i.m.file}>
            <MediaThumb media={i.m} context={i.context} onClick={() => setViewer(n)} />
            <div className="small album-persons">
              {i.persons.slice(0, 2).map((p) => (
                <a key={p.id} href={href('fiche', p.id)}>
                  {fullName(p)}
                </a>
              ))}
              {i.persons.length > 2 && <span className="muted">et {i.persons.length - 2} autre{i.persons.length > 3 ? 's' : ''}</span>}
            </div>
          </li>
        ))}
      </ul>
      {list.length > limit && (
        <button className="btn" onClick={() => setLimit(limit + 2 * PAGE)}>
          Afficher la suite ({(list.length - limit).toLocaleString('fr-FR')})
        </button>
      )}
      {viewer !== null && <MediaViewer items={medias} start={viewer} onClose={() => setViewer(null)} onEdit={edit} />}
      {editing && <MediaDialog owner={editing.owner} media={editing.m} onClose={() => setEditing(null)} />}
    </div>
  )
}
