import { createContext, useContext, type ReactNode } from 'react'
import { fullName, lifespan, splitPlace, type Citation, type Database, type GEvent, type Person } from '../gedcom/model'
import { href } from '../router'

export const DbContext = createContext<Database | null>(null)
export function useDb(): Database {
  const db = useContext(DbContext)
  if (!db) throw new Error('Base non chargée')
  return db
}

export function SexDot({ sex }: { sex: Person['sex'] }) {
  return <span className={`sex-dot sex-${sex}`} aria-label={sex === 'M' ? 'homme' : sex === 'F' ? 'femme' : 'inconnu'} />
}

export function PersonLink({ p, view = 'fiche', children }: { p: Person; view?: string; children?: ReactNode }) {
  return (
    <a className="person-link" href={href(view, p.id)}>
      {children ?? fullName(p)}
    </a>
  )
}

/** Carte compacte cliquable : nom, années, profession. */
export function PersonChip({ p, view = 'fiche', hint }: { p?: Person; view?: string; hint?: string }) {
  if (!p) return <div className="chip chip-empty">{hint ?? 'Inconnu'}</div>
  const life = lifespan(p)
  return (
    <a className={`chip chip-${p.sex}`} href={href(view, p.id)}>
      <span className="chip-name">
        {p.given || '?'} <b>{p.surname}</b>
      </span>
      <span className="chip-meta">
        {life && <span>{life}</span>}
        {p.occupations[0] && <span className="chip-occ">{p.occupations[0]}</span>}
        {hint && <span className="chip-hint">{hint}</span>}
      </span>
    </a>
  )
}

export function Place({ place }: { place?: string }) {
  if (!place) return null
  const pp = splitPlace(place)
  return (
    <a className="place" href={href('lieux', pp.full)} title={place}>
      {pp.name}
      {pp.context && <span className="place-ctx"> ({pp.context})</span>}
    </a>
  )
}

export function EventLine({ e }: { e: GEvent }) {
  return (
    <>
      {e.date && <span className={e.date.approx ? 'date approx' : 'date'}>{e.date.text}</span>}
      {e.place && (
        <>
          {e.date ? ' à ' : ''}
          <Place place={e.place} />
        </>
      )}
    </>
  )
}

export function Citations({ list }: { list: Citation[] }) {
  if (!list.length) return null
  return (
    <ul className="citations">
      {list.map((c, i) => (
        <li key={i}>
          <span className="cite-icon">📜</span>
          {c.sourceId ? <a href={href('sources', c.sourceId)}>{c.title ?? c.sourceId}</a> : <span>{c.title ?? 'Source'}</span>}
          {c.page && <span className="muted"> — {c.page}</span>}
          {c.text && <blockquote>{c.text}</blockquote>}
        </li>
      ))}
    </ul>
  )
}

export function Notes({ list }: { list: string[] }) {
  if (!list.length) return null
  return (
    <>
      {list.map((n, i) => (
        <p className="note" key={i}>
          {n}
        </p>
      ))}
    </>
  )
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>
}
