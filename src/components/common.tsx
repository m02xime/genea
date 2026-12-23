import { createContext, Fragment, useContext, type ReactNode } from 'react'
import { fullName, lifespan, splitPlace, type Database, type GEvent, type Person } from '../gedcom/model'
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

/** Date dans une phrase : « né le 14 février 1921 », « né en 1921 », « né vers 1921 ». */
export const inSentence = (text: string) =>
  /^\d{1,2}(er)?\s+\D/.test(text) ? `le ${text}` : /^(\d{3,4}(\s|$)|(janv|févr|mars|avril|mai|juin|juil|août|sept|oct|nov|déc))/.test(text) ? `en ${text}` : text

export function EventLine({ e, sentence }: { e: GEvent; sentence?: boolean }) {
  return (
    <>
      {e.date && <span className={e.date.approx ? 'date approx' : 'date'}>{sentence ? inSentence(e.date.text) : e.date.text}</span>}
      {e.place && (
        <>
          {e.date ? ' à ' : ''}
          <Place place={e.place} />
        </>
      )}
    </>
  )
}

/** Texte dont les adresses web sont cliquables. */
export function Linked({ text }: { text: string }) {
  return (
    <>
      {text.split(/(https?:\/\/[^\s<>"«»]+)/i).map((part, i) => {
        if (i % 2 === 0) return part
        // La ponctuation qui suit l'adresse, ou la parenthèse qui l'entoure, n'en fait pas partie
        const url = part.replace(part.includes('(') ? /[.,;:!?]+$/ : /[.,;:!?)\]]+$/, '')
        return (
          <Fragment key={i}>
            <a href={url} target="_blank" rel="noreferrer">
              {url}
            </a>
            {part.slice(url.length)}
          </Fragment>
        )
      })}
    </>
  )
}

export function Notes({ list }: { list: string[] }) {
  if (!list.length) return null
  return (
    <>
      {list.map((n, i) => (
        <p className="note" key={i}>
          <Linked text={n} />
        </p>
      ))}
    </>
  )
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>
}
