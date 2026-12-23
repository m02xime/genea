import { useEffect, useMemo, useState } from 'react'
import { useEditor } from '../editor'
import { differences, eventOf, namesakes, recordLabel, saveRecord, WITNESS_ROLES, type CitedPerson, type Life, type RecordKind, type Subject, type WitnessInput } from '../gedcom/act'
import { toGedcomDate } from '../gedcom/dateInput'
import { parseDate } from '../gedcom/dates'
import type { CitationInput } from '../gedcom/edit'
import { writeReading } from '../gedcom/journal'
import { fullName, lifespan, parentsOf, unionsOf, type Database, type Person, type Sex } from '../gedcom/model'
import { displayUrl, releaseUrl } from '../media'
import { useDb } from './common'
import { resolveCitations } from './EditDialogs'
import { CitationsEditor, DateField, Field, Modal, NEW_SOURCE, PersonPicker, PlaceField } from './forms'
import { emptyReading } from './JournalDialog'
import { applyDrafts, EventMediaEditor, storeDrafts, type MediaDraft } from './MediaUI'

const KINDS: Record<RecordKind, string> = { naissance: 'Naissance ou baptême', mariage: 'Mariage', deces: 'Décès ou inhumation' }
const LIVES: Record<Life, string> = { '': 'Non précisé', vivant: 'Vivant', decede: 'Décédé' }

const nobody = (sex: Sex = 'U', surname = ''): CitedPerson => ({ given: '', surname, sex, life: '' })
const known = (p: Person): CitedPerson => ({ id: p.id, given: p.given, surname: p.surname, sex: p.sex, life: '' })
/** La personne et ses parents tels que l'arbre les connaît. */
function subjectOf(db: Database, p: Person | undefined, sex: Sex = 'U'): Subject {
  if (!p) return { ...nobody(sex), father: nobody('M'), mother: nobody('F') }
  const { father, mother } = parentsOf(db, p)
  return { ...known(p), father: father ? known(father) : nobody('M', p.surname), mother: mother ? known(mother) : nobody('F') }
}
/** Le nom du père, repris de l'enfant, ne suffit pas à créer sa fiche. */
const cited = (c: CitedPerson): CitedPerson => (c.id || c.given.trim() || c.life ? c : { ...c, given: '', surname: '' })

/** Personne citée : une fiche de l'arbre, ou un nom qui créera la fiche. */
function PersonField({ label, value, onChange, onPick, locked, life, before }: {
  label: string
  value: CitedPerson
  onChange: (c: CitedPerson) => void
  /** choix d'une fiche existante */
  onPick?: (p: Person) => void
  /** déjà lié dans l'arbre : l'acte ne le remplace pas */
  locked?: boolean
  life?: boolean
  /** année de l'acte : un parent est né au moins douze ans plus tôt */
  before?: number
}) {
  const db = useDb()
  const [searching, setSearching] = useState(false)
  const person = value.id ? db.persons.get(value.id) : undefined
  const pick = (p: Person) => {
    setSearching(false)
    if (onPick) onPick(p)
    else onChange({ ...known(p), life: value.life })
  }
  const same = person ? [] : namesakes(db, value.given, value.surname).filter((p) => !before || !p.birthYear || p.birthYear <= before - 12).slice(0, 4)
  return (
    <fieldset className="cited">
      <legend>{label}</legend>
      {person ? (
        <div className="picked">
          <b>{fullName(person)}</b> <span className="muted small">{lifespan(person)}</span>
          {!locked && (
            <button type="button" className="linklike small" onClick={() => onChange({ ...nobody(value.sex), life: value.life })}>
              changer
            </button>
          )}
        </div>
      ) : searching ? (
        <>
          <PersonPicker onPick={pick} />
          <button type="button" className="linklike small" onClick={() => setSearching(false)}>
            écrire un nouveau nom
          </button>
        </>
      ) : (
        <>
          <div className="cited-names">
            <input aria-label={`${label} : prénoms`} placeholder="Prénom(s)" value={value.given} onChange={(e) => onChange({ ...value, given: e.target.value })} />
            <input aria-label={`${label} : nom`} placeholder="NOM" value={value.surname} onChange={(e) => onChange({ ...value, surname: e.target.value.toUpperCase() })} />
          </div>
          {!life && (
            <div className="seg">
              {(['M', 'F', 'U'] as Sex[]).map((s) => (
                <button type="button" key={s} className={value.sex === s ? 'on' : ''} aria-pressed={value.sex === s} onClick={() => onChange({ ...value, sex: s })}>
                  {s === 'M' ? 'Homme' : s === 'F' ? 'Femme' : 'Inconnu'}
                </button>
              ))}
            </div>
          )}
          {same.length > 0 && (
            <div className="small">
              Déjà dans l’arbre ?{' '}
              {same.map((p) => (
                <button type="button" key={p.id} className="btn small" onClick={() => pick(p)}>
                  {fullName(p)} {lifespan(p)}
                </button>
              ))}
            </div>
          )}
          <button type="button" className="linklike small" onClick={() => setSearching(true)}>
            chercher dans l’arbre
          </button>
        </>
      )}
      {life && (
        <label className="small cited-life">
          Ce jour-là :{' '}
          <select value={value.life} onChange={(e) => onChange({ ...value, life: e.target.value as Life })}>
            {Object.entries(LIVES).map(([k, text]) => (
              <option key={k} value={k}>
                {text}
              </option>
            ))}
          </select>
        </label>
      )}
    </fieldset>
  )
}

/** Témoins, parrain, marraine… : personnes de l'arbre, ou simples noms. */
export function WitnessEditor({ value, onChange }: { value: WitnessInput[]; onChange: (v: WitnessInput[]) => void }) {
  const db = useDb()
  const [searching, setSearching] = useState<number>()
  // Une ligne modifiée est réécrite : elle perd son nœud d'origine
  const update = (i: number, patch: Partial<WitnessInput>) => onChange(value.map((w, k) => (k === i ? { ...w, ...patch, node: undefined } : w)))
  return (
    <div className="witnesses">
      {value.map((w, i) => {
        const p = w.personId ? db.persons.get(w.personId) : undefined
        return (
          <div className="witness-row" key={i}>
            <select aria-label="Rôle" value={w.role} onChange={(e) => update(i, { role: e.target.value })}>
              {[...new Set([w.role, ...Object.keys(WITNESS_ROLES)])].map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
            {w.personId ? (
              <span className="picked">
                <b>{p ? fullName(p) : 'Fiche supprimée'}</b>
                <button type="button" className="linklike small" onClick={() => update(i, { personId: undefined, name: p ? fullName(p) : '' })}>
                  détacher
                </button>
              </span>
            ) : (
              <span className="picked">
                <input aria-label="Nom du témoin" placeholder="Nom, métier, lien…" value={w.name} onChange={(e) => update(i, { name: e.target.value })} />
                <button type="button" className="linklike small" onClick={() => setSearching(searching === i ? undefined : i)}>
                  relier
                </button>
              </span>
            )}
            <button
              type="button"
              className="iconbtn"
              title="Retirer"
              aria-label="Retirer cette personne"
              onClick={() => {
                setSearching(undefined)
                onChange(value.filter((_, k) => k !== i))
              }}
            >
              ✕
            </button>
            {searching === i && (
              <PersonPicker
                onPick={(found) => {
                  update(i, { personId: found.id, name: '' })
                  setSearching(undefined)
                }}
              />
            )}
          </div>
        )
      })}
      <button type="button" className="btn small" onClick={() => onChange([...value, { name: '', role: 'témoin' }])}>
        + Témoin, parrain…
      </button>
    </div>
  )
}

/** Image de l'acte à côté du formulaire, pour lire en saisissant. */
export function Preview({ file }: { file: File }) {
  const [url, setUrl] = useState<string>()
  const [zoom, setZoom] = useState(1)
  useEffect(() => {
    let alive = true
    let made: string | undefined
    setUrl(undefined)
    displayUrl(file, file.name).then(
      (u) => {
        made = u
        if (alive) setUrl(u)
        else releaseUrl(u)
      },
      () => undefined,
    )
    return () => {
      alive = false
      if (made) releaseUrl(made)
    }
  }, [file])
  if (!url) return null
  return (
    <div className="act-preview">
      <div className="act-image">
        <img src={url} alt="Acte à saisir" style={{ width: `${zoom * 100}%` }} />
      </div>
      <div className="seg" role="group" aria-label="Zoom de l’image">
        <button type="button" onClick={() => setZoom(Math.max(1, zoom / 1.4))} disabled={zoom <= 1} aria-label="Réduire">−</button>
        <button type="button" onClick={() => setZoom(1)}>{Math.round(zoom * 100)} %</button>
        <button type="button" onClick={() => setZoom(Math.min(6, zoom * 1.4))} aria-label="Agrandir">+</button>
      </div>
    </div>
  )
}

export interface ActStart {
  kind?: RecordKind
  personId?: string
  /** union du mariage */
  familyId?: string
  date?: string
  place?: string
}

/** Saisie d'un acte : l'événement, les parents cités, les témoins, la source et l'image, en une seule fois. */
export function ActDialog({ start, onClose, onSaved }: { start: ActStart; onClose: () => void; onSaved?: (personId: string) => void }) {
  const db = useDb()
  const editor = useEditor()
  const first = start.personId ? db.persons.get(start.personId) : undefined
  const spouseOf = (p: Person | undefined, familyId?: string) => {
    const unions = p ? unionsOf(db, p).filter((u) => u.spouse) : []
    return (familyId ? unions.find((u) => u.family.id === familyId) : unions.length === 1 ? unions[0] : undefined)?.spouse
  }
  const other = (sex: Sex | undefined): Sex => (sex === 'M' ? 'F' : sex === 'F' ? 'M' : 'U')
  const [kind, setKind] = useState<RecordKind>(start.kind ?? 'naissance')
  const [one, setOne] = useState(() => subjectOf(db, first))
  const [two, setTwo] = useState(() => subjectOf(db, spouseOf(first, start.familyId), other(first?.sex)))
  const [date, setDate] = useState(start.date ?? '')
  const [place, setPlace] = useState(start.place ?? '')
  const [prefer, setPrefer] = useState(true)
  const [note, setNote] = useState('')
  const [witnesses, setWitnesses] = useState<WitnessInput[]>([])
  const [citations, setCitations] = useState<CitationInput[]>([])
  const [docs, setDocs] = useState<MediaDraft[]>([])
  const [log, setLog] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const subjects = kind === 'mariage' ? [one, two] : [one]
  const person = one.id ? db.persons.get(one.id) : undefined
  const family = person && two.id ? unionsOf(db, person).find((u) => u.spouse?.id === two.id)?.family.id : undefined
  const parsed = toGedcomDate(date)
  const year = parseDate(parsed.gedcom)?.year
  const diff = useMemo(() => differences(eventOf(kind, person, family, db), parsed.gedcom, place), [kind, person, family, db, parsed.gedcom, place])
  const image = docs.find((d) => d.file?.type.startsWith('image/') && !d.removed)?.file

  const save = async () => {
    const who = (s: Subject) => s.id || s.given.trim() || s.surname.trim()
    if (!who(one)) return setError('Indiquez la personne que l’acte concerne.')
    if (kind === 'mariage' && !who(two)) return setError('Indiquez les deux époux.')
    if (!date.trim() && !place.trim() && !citations.length && !docs.length) return setError('Indiquez au moins une date, un lieu, une source ou une image.')
    setError('')
    setBusy(true)
    let stored: Awaited<ReturnType<typeof storeDrafts>>
    try {
      stored = await storeDrafts(docs)
    } catch (e) {
      setBusy(false)
      return setError(`Impossible d’enregistrer le fichier : ${e instanceof Error ? e.message : e}`)
    }
    const id = editor.apply(recordLabel(kind), (d) => {
      const { event, ids } = saveRecord(d, {
        kind,
        subjects: subjects.map((s) => ({ ...s, father: cited(s.father), mother: cited(s.mother) })),
        date: parsed.gedcom,
        place: place.trim(),
        prefer,
        citations: resolveCitations(d, citations),
        notes: [note.trim()],
        witnesses,
      })
      applyDrafts(d, event, stored)
      if (log && place.trim())
        writeReading(d, {
          ...emptyReading(), kind, place, from: year, to: year, result: 'trouve', persons: ids,
          ref: citations[0]?.page ?? '',
          repository: citations[0] ? (citations[0].sourceId.startsWith(NEW_SOURCE) ? citations[0].sourceId.slice(NEW_SOURCE.length) : db.sources.get(citations[0].sourceId)?.title ?? '') : '',
        })
      return ids[0]
    })
    setBusy(false)
    if (!id) return
    onClose()
    onSaved?.(id)
  }

  const parents = (s: Subject, set: (s: Subject) => void, of: string) => {
    const now = s.id ? db.persons.get(s.id) : undefined
    const { father, mother } = now ? parentsOf(db, now) : { father: undefined, mother: undefined }
    return (
      <div className="grid2">
        <PersonField label={`Père ${of}`} value={s.father} onChange={(father) => set({ ...s, father })} locked={!!father} life before={year} />
        <PersonField label={`Mère ${of}`} value={s.mother} onChange={(mother) => set({ ...s, mother })} locked={!!mother} life before={year} />
      </div>
    )
  }

  return (
    <Modal title="Saisir un acte" onClose={onClose} onSubmit={busy ? undefined : save} submitLabel="Enregistrer l’acte" wide>
      <div className={image ? 'act-form with-image' : 'act-form'}>
        {image && <Preview file={image} />}
        <div className="act-fields">
          <div className="seg tabs-seg">
            {(Object.keys(KINDS) as RecordKind[]).map((k) => (
              <button type="button" key={k} className={k === kind ? 'on' : ''} aria-pressed={k === kind} onClick={() => setKind(k)}>
                {KINDS[k]}
              </button>
            ))}
          </div>
          <div className="field" role="group" aria-label="Image de l’acte">
            <EventMediaEditor value={docs} onChange={setDocs} defaultType={`Acte de ${kind === 'deces' ? 'décès' : kind}`} />
          </div>
          <div className={kind === 'mariage' ? 'grid2' : undefined}>
            <PersonField
              label={kind === 'mariage' ? 'Premier époux' : 'Personne'}
              value={one}
              onChange={(c) => setOne({ ...one, ...c, id: c.id, ...(one.id && !c.id ? { father: nobody('M'), mother: nobody('F') } : {}) })}
              onPick={(p) => {
                setOne(subjectOf(db, p))
                if (!two.id && !two.given) setTwo(subjectOf(db, spouseOf(p), other(p.sex)))
              }}
            />
            {kind === 'mariage' && (
              <PersonField
                label="Second époux"
                value={two}
                onChange={(c) => setTwo({ ...two, ...c, id: c.id, ...(two.id && !c.id ? { father: nobody('M'), mother: nobody('F') } : {}) })}
                onPick={(p) => setTwo(subjectOf(db, p))}
              />
            )}
          </div>
          <div className="grid2">
            <DateField label="Date" value={date} onChange={setDate} />
            <PlaceField label="Lieu" value={place} onChange={setPlace} />
          </div>
          {diff.length > 0 && (
            <div className="act-diff small" role="group" aria-label="Différences avec l’arbre">
              {diff.map((d) => (
                <div key={d.field}>
                  {d.field === 'date' ? 'Date' : 'Lieu'} : <b>{d.tree}</b> dans l’arbre, <b>{d.act}</b> dans l’acte.
                </div>
              ))}
              <label><input type="radio" name="prefer" checked={prefer} onChange={() => setPrefer(true)} /> Prendre ce que dit l’acte</label>
              <label><input type="radio" name="prefer" checked={!prefer} onChange={() => setPrefer(false)} /> Garder ce que dit l’arbre</label>
              <div className="muted">L’autre version est gardée en note.</div>
            </div>
          )}
          {parents(one, setOne, kind === 'mariage' ? 'du premier époux' : '')}
          {kind === 'mariage' && parents(two, setTwo, 'du second époux')}
          <div className="field" role="group" aria-label="Témoins">
            <span className="field-label">Témoins, parrain et marraine</span>
            <WitnessEditor value={witnesses} onChange={setWitnesses} />
          </div>
          <div className="field" role="group" aria-label="Sources">
            <span className="field-label">Source</span>
            <CitationsEditor value={citations} onChange={setCitations} />
          </div>
          <Field label="Note">
            <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <label className="small">
            <input type="checkbox" checked={log} onChange={(e) => setLog(e.target.checked)} /> Noter l’acte comme trouvé dans le journal de recherche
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
