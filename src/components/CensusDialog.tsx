import { useState } from 'react'
import { useEditor } from '../editor'
import { namesakes } from '../gedcom/act'
import { CENSUS_YEARS, HOUSE_ROLES, roleSex, saveCensus, type HouseRole, type Member } from '../gedcom/census'
import type { CitationInput } from '../gedcom/edit'
import { writeReading } from '../gedcom/journal'
import { fullName, lifespan, type Person, type Sex } from '../gedcom/model'
import { Preview } from './ActDialog'
import { useDb } from './common'
import { resolveCitations } from './EditDialogs'
import { CitationsEditor, Field, Modal, NEW_SOURCE, PersonPicker, PlaceField } from './forms'
import { emptyReading } from './JournalDialog'
import { applyDrafts, EventMediaEditor, storeDrafts, type MediaDraft } from './MediaUI'

export interface CensusStart {
  year?: number
  place?: string
  /** foyer attendu : le chef de ménage d'abord */
  members: Person[]
}

const known = (p: Person, i: number, all: Person[]): Member => {
  const couple = i === 1 && p.fams.some((f) => all[0].fams.includes(f))
  const role: HouseRole = !i ? 'chef de ménage' : couple ? (p.sex === 'M' ? 'époux' : 'épouse') : p.sex === 'F' ? 'fille' : 'fils'
  return { id: p.id, given: p.given, surname: p.surname, sex: p.sex, role, age: '', occupation: '' }
}
const blank = (surname = '', role: HouseRole = 'fils'): Member => ({ given: '', surname, sex: roleSex(role), role, age: '', occupation: '' })
const filled = (m: Member) => !!(m.id || m.given.trim() || m.surname.trim())

function MemberRow({ value: m, index, year, onChange, onRemove }: { value: Member; index: number; year?: number; onChange: (m: Member) => void; onRemove?: () => void }) {
  const db = useDb()
  const [searching, setSearching] = useState(false)
  const person = m.id ? db.persons.get(m.id) : undefined
  const age = /^\d{1,3}$/.test(m.age.trim()) ? Number(m.age) : undefined
  const born = year !== undefined && age !== undefined ? year - age : undefined
  const expected = year !== undefined && person?.birthYear !== undefined ? year - person.birthYear : undefined
  const who = `Personne ${index + 1}`
  const pick = (p: Person) => {
    setSearching(false)
    onChange({ ...m, id: p.id, given: p.given, surname: p.surname, sex: p.sex })
  }
  const same = person ? [] : namesakes(db, m.given, m.surname, born).slice(0, 3)
  return (
    <fieldset className="cited census-member">
      <legend>{index ? who : 'Première personne inscrite'}</legend>
      <div className="census-row">
        {person ? (
          <div className="picked census-who">
            <b>{fullName(person)}</b> <span className="muted small">{lifespan(person)}</span>
            <button type="button" className="linklike small" onClick={() => onChange({ ...m, id: undefined, given: '', surname: '' })}>
              changer
            </button>
          </div>
        ) : (
          <div className="cited-names census-who">
            <input aria-label={`${who} : prénoms`} placeholder="Prénom(s)" value={m.given} onChange={(e) => onChange({ ...m, given: e.target.value })} />
            <input aria-label={`${who} : nom`} placeholder="NOM" value={m.surname} onChange={(e) => onChange({ ...m, surname: e.target.value.toUpperCase() })} />
          </div>
        )}
        <select
          aria-label={`${who} : place dans le foyer`}
          value={m.role}
          onChange={(e) => {
            const role = e.target.value as HouseRole
            onChange({ ...m, role, sex: m.id || roleSex(role) === 'U' ? m.sex : roleSex(role) })
          }}
        >
          {HOUSE_ROLES.map((r) => (
            <option key={r}>{r}</option>
          ))}
        </select>
        <input
          aria-label={`${who} : âge`}
          inputMode="numeric"
          placeholder={expected !== undefined && expected >= 0 ? `~${expected} ans` : 'Âge'}
          value={m.age}
          onChange={(e) => onChange({ ...m, age: e.target.value })}
        />
        <input className="census-job" aria-label={`${who} : profession`} placeholder="Profession" value={m.occupation} onChange={(e) => onChange({ ...m, occupation: e.target.value })} />
        {onRemove && (
          <button type="button" className="iconbtn" title="Retirer" aria-label={`Retirer la personne ${index + 1}`} onClick={onRemove}>
            ✕
          </button>
        )}
      </div>
      {expected !== undefined && age !== undefined && Math.abs(expected - age) > 3 && (
        <div className="small census-warn">⚠ {expected} ans attendus d’après sa naissance : est-ce bien la même personne ?</div>
      )}
      {!person && (
        <div className="census-extra small">
          {roleSex(m.role) === 'U' && (
            <div className="seg">
              {(['M', 'F'] as Sex[]).map((s) => (
                <button type="button" key={s} className={m.sex === s ? 'on' : ''} aria-pressed={m.sex === s} onClick={() => onChange({ ...m, sex: s })}>
                  {s === 'M' ? 'Homme' : 'Femme'}
                </button>
              ))}
            </div>
          )}
          {same.length > 0 && <span>Déjà dans l’arbre ?</span>}
          {same.map((p) => (
            <button type="button" key={p.id} className="btn small" onClick={() => pick(p)}>
              {fullName(p)} {lifespan(p)}
            </button>
          ))}
          <button type="button" className="linklike small" onClick={() => setSearching(!searching)}>
            {searching ? 'fermer la recherche' : 'chercher dans l’arbre'}
          </button>
          {born !== undefined && (
            <span className="muted">
              né{m.sex === 'F' ? 'e' : ''} vers {born}
            </span>
          )}
        </div>
      )}
      {searching && !person && <PersonPicker onPick={pick} />}
    </fieldset>
  )
}

/** Saisie d'un foyer recensé : tous ses membres, leur âge, leur métier et l'adresse, en une seule fois. */
export function CensusDialog({ start, onClose, onSaved }: { start: CensusStart; onClose: () => void; onSaved?: (personId: string) => void }) {
  const db = useDb()
  const editor = useEditor()
  const [year, setYear] = useState(start.year?.toString() ?? '')
  const [place, setPlace] = useState(start.place ?? '')
  const [address, setAddress] = useState('')
  // Une clé par ligne : retirer une personne ne doit pas mélanger les recherches ouvertes sur les autres
  const [rows, setRows] = useState(() => (start.members.length ? start.members.map(known) : [blank('', 'chef de ménage')]).map((m, key) => ({ key, m })))
  const [attach, setAttach] = useState(true)
  const [citations, setCitations] = useState<CitationInput[]>([])
  const [docs, setDocs] = useState<MediaDraft[]>([])
  const [log, setLog] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const members = rows.map((r) => r.m)
  const y = /^\d{4}$/.test(year.trim()) ? Number(year) : undefined
  const image = docs.find((d) => d.file?.type.startsWith('image/') && !d.removed)?.file
  const add = () => {
    const wife = members.length === 1 && members[0].sex !== 'F'
    setRows([...rows, { key: Math.max(-1, ...rows.map((r) => r.key)) + 1, m: wife ? blank('', 'épouse') : blank(members[0]?.surname) }])
  }

  const save = async () => {
    if (y === undefined) return setError('Indiquez l’année du recensement, en quatre chiffres.')
    if (!members.length || !filled(members[0])) return setError('Indiquez la première personne inscrite.')
    const ids = members.flatMap((m) => m.id ?? [])
    if (new Set(ids).size < ids.length) return setError('Une même personne est inscrite deux fois.')
    setError('')
    setBusy(true)
    let stored: Awaited<ReturnType<typeof storeDrafts>>
    try {
      stored = await storeDrafts(docs)
    } catch (e) {
      setBusy(false)
      return setError(`Impossible d’enregistrer le fichier : ${e instanceof Error ? e.message : e}`)
    }
    const id = editor.apply(`Recensement de ${y} saisi`, (d) => {
      const saved = saveCensus(d, { year: y, place: place.trim(), address, members, attach, citations: resolveCitations(d, citations) })
      applyDrafts(d, saved.event, stored)
      const source = citations[0]
      if (log && place.trim())
        writeReading(d, {
          ...emptyReading(), kind: 'recensement', place, from: y, to: y, result: 'trouve', persons: saved.ids,
          ref: source?.page ?? '',
          repository: !source ? '' : source.sourceId.startsWith(NEW_SOURCE) ? source.sourceId.slice(NEW_SOURCE.length) : db.sources.get(source.sourceId)?.title ?? '',
        })
      return saved.ids[0]
    })
    setBusy(false)
    if (!id) return
    onClose()
    onSaved?.(id)
  }

  return (
    <Modal title="Saisir un recensement" onClose={onClose} onSubmit={busy ? undefined : save} submitLabel="Enregistrer le foyer" wide>
      <div className={image ? 'act-form with-image' : 'act-form'}>
        {image && <Preview file={image} />}
        <div className="act-fields">
          <div className="field" role="group" aria-label="Image de la page">
            <EventMediaEditor value={docs} onChange={setDocs} defaultType="Recensement" />
          </div>
          <div className="grid2">
            <Field label="Année" hint={y !== undefined && y >= 1836 && y <= 1946 && !CENSUS_YEARS.includes(y) ? 'Pas de recensement général en France cette année-là' : undefined}>
              <input inputMode="numeric" placeholder="1906" value={year} onChange={(e) => setYear(e.target.value)} />
            </Field>
            <PlaceField label="Commune" value={place} onChange={setPlace} />
          </div>
          <Field label="Rue, hameau ou quartier">
            <input value={address} onChange={(e) => setAddress(e.target.value)} />
          </Field>
          {rows.map((r, i) => (
            <MemberRow
              key={r.key}
              value={r.m}
              index={i}
              year={y}
              onChange={(m) => setRows(rows.map((x) => (x.key === r.key ? { ...x, m } : x)))}
              onRemove={rows.length > 1 ? () => setRows(rows.filter((x) => x.key !== r.key)) : undefined}
            />
          ))}
          <button type="button" className="btn small" onClick={add}>
            + Personne du foyer
          </button>
          {members.some((m) => !m.id && filled(m)) && (
            <label className="small">
              <input type="checkbox" checked={attach} onChange={(e) => setAttach(e.target.checked)} /> Relier les nouvelles fiches à la première personne inscrite (épouse ou époux, fils, filles)
            </label>
          )}
          <div className="field" role="group" aria-label="Sources">
            <span className="field-label">Source</span>
            <CitationsEditor value={citations} onChange={setCitations} />
          </div>
          <label className="small">
            <input type="checkbox" checked={log} onChange={(e) => setLog(e.target.checked)} /> Noter le recensement comme trouvé dans le journal de recherche
          </label>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </div>
      </div>
    </Modal>
  )
}
