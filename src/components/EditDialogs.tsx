import { useMemo, useState } from 'react'
import { unwrapDate } from '../gedcom/dates'
import { toGedcomDate } from '../gedcom/dateInput'
import {
  addChild, addEvent, addParent, addSibling, addSpouse, createPerson, deletePerson, removeChild, writeCitations,
  writeEvent, writeIdentity, writeNotes, writeSource, type CitationInput, type EventInput, type NewPersonInput,
} from '../gedcom/edit'
import { namesakes, writeWitnesses, type WitnessInput } from '../gedcom/act'
import { EVENT_LABELS, fullName, lifespan, type Citation, type Database, type GEvent, type Person, type Sex, type Source } from '../gedcom/model'
import type { GNode } from '../gedcom/parse'
import { useEditor } from '../editor'
import { go, href } from '../router'
import { WitnessEditor } from './ActDialog'
import { useDb } from './common'
import { askConfirm } from './dialogs'
import { applyDrafts, defaultDocType, draftsFrom, EventMediaEditor, storeDrafts, type MediaDraft } from './MediaUI'
import { CitationsEditor, DateField, Field, Modal, NEW_SOURCE, PersonPicker, PlaceField } from './forms'

/** Crée les sources marquées « nouvelles » et renvoie les citations avec leurs vrais identifiants. */
export function resolveCitations(db: Database, list: CitationInput[]): CitationInput[] {
  return list.map((c) => (c.sourceId.startsWith(NEW_SOURCE) ? { ...c, sourceId: writeSource(db, { title: c.sourceId.slice(NEW_SOURCE.length) }) } : c))
}

/** Toutes les citations sont reprises, y compris celles sans fiche de source (texte libre, @VOID@), pour être conservées à l'enregistrement. */
const toInputs = (list: Citation[]): CitationInput[] =>
  list.map((c) => ({
    node: c.node,
    sourceId: c.sourceId ?? '',
    label: c.sourceId ? undefined : c.title ?? 'Source sans fiche',
    page: c.page,
    text: c.text,
    quality: c.quality,
  }))

/** Notes saisies dans un seul champ : tant que le texte n'a pas changé, la liste d'origine est rendue telle quelle. */
const notesFromField = (text: string, original: string[]) => (text === original.join('\n\n') ? original : text.trim() ? [text] : [])

function SexChoice({ value, onChange }: { value: Sex; onChange: (s: Sex) => void }) {
  return (
    <Field label="Sexe">
      <div className="seg">
        {(['M', 'F', 'U'] as Sex[]).map((s) => (
          <button type="button" key={s} className={value === s ? 'on' : ''} onClick={() => onChange(s)}>
            {s === 'M' ? '♂ Homme' : s === 'F' ? '♀ Femme' : 'Inconnu'}
          </button>
        ))}
      </div>
    </Field>
  )
}

// ——— Identité ———

export function IdentityDialog({ person, onClose }: { person: Person; onClose: () => void }) {
  const editor = useEditor()
  const [given, setGiven] = useState(person.given)
  const [surname, setSurname] = useState(person.surname)
  const [nickname, setNickname] = useState(person.nickname ?? '')
  const [sex, setSex] = useState<Sex>(person.sex)

  const save = () => {
    editor.apply('Identité modifiée', () => writeIdentity(person.node, { given, surname, nickname, sex }))
    onClose()
  }
  return (
    <Modal title="Identité" onClose={onClose} onSubmit={save}>
      <div className="grid2">
        <Field label="Prénom(s)">
          <input value={given} onChange={(e) => setGiven(e.target.value)} />
        </Field>
        <Field label="Nom">
          <input value={surname} onChange={(e) => setSurname(e.target.value.toUpperCase())} />
        </Field>
      </div>
      <Field label="Surnom (dit…)">
        <input value={nickname} onChange={(e) => setNickname(e.target.value)} />
      </Field>
      <SexChoice value={sex} onChange={setSex} />
    </Modal>
  )
}

// ——— Événements ———

const PERSON_EVENTS = ['BIRT', 'CHR', 'DEAT', 'BURI', 'OCCU', 'RESI', '_MILT', 'EDUC', 'GRAD', 'CENS', 'RELI', 'TITL', 'FCOM', 'CONF', 'EMIG', 'IMMI', 'NATU', 'WILL', 'RETI', 'EVEN']
const FAMILY_EVENTS = ['MARR', 'MARC', 'MARB', 'ENGA', 'DIV', 'EVEN']
const VALUE_LABELS: Record<string, string> = {
  OCCU: 'Profession', TITL: 'Titre', RELI: 'Religion', EDUC: 'Établissement / niveau', GRAD: 'Diplôme', RESI: 'Adresse / description',
  _MILT: 'Régiment, grade…', NATI: 'Nationalité', DSCR: 'Description', PROP: 'Bien', EVEN: 'Description', FACT: 'Description',
}

interface EventDialogProps {
  owner: GNode
  kind: 'INDI' | 'FAM'
  event?: GEvent
  defaultTag?: string
  onClose: () => void
}

export function EventDialog({ owner, kind, event, defaultTag, onClose }: EventDialogProps) {
  const editor = useEditor()
  const tags = kind === 'FAM' ? FAMILY_EVENTS : PERSON_EVENTS
  const [tag, setTag] = useState(event?.tag ?? defaultTag ?? tags[0])
  const [type, setType] = useState(event?.type ?? '')
  const [value, setValue] = useState(event?.value ?? '')
  const [date, setDate] = useState(unwrapDate(event?.date?.raw ?? ''))
  const [place, setPlace] = useState(event?.place ?? '')
  const [cause, setCause] = useState(event?.cause ?? '')
  const [note, setNote] = useState(event?.notes.join('\n\n') ?? '')
  const [citations, setCitations] = useState<CitationInput[]>(toInputs(event?.citations ?? []))
  const [docs, setDocs] = useState<MediaDraft[]>(() => draftsFrom(event?.media ?? []))
  const [witnesses, setWitnesses] = useState<WitnessInput[]>(() => (event?.witnesses ?? []).map((w) => ({ ...w, name: w.name ?? '' })))
  const [busy, setBusy] = useState(false)
  const options = tags.includes(tag) ? tags : [tag, ...tags]
  const label = (t: string) => (t === 'EVEN' ? 'Autre événement…' : EVENT_LABELS[t] ?? t)

  const save = async () => {
    setBusy(true)
    let stored: Awaited<ReturnType<typeof storeDrafts>>
    try {
      // Les nouveaux fichiers sont d'abord enregistrés dans le navigateur, puis référencés sous l'événement
      stored = await storeDrafts(docs)
    } catch (e) {
      editor.toast(`Impossible d’enregistrer le fichier : ${e instanceof Error ? e.message : e}`, { error: true })
      setBusy(false)
      return
    }
    editor.apply(event ? `${label(tag)} modifié(e)` : `${label(tag)} ajouté(e)`, (db) => {
      const input: EventInput = {
        tag,
        type: type.trim() || undefined,
        value: VALUE_LABELS[tag] ? value : undefined,
        date: toGedcomDate(date).gedcom,
        place,
        cause: tag === 'DEAT' ? cause : undefined,
        notes: notesFromField(note, event?.notes ?? []),
        citations: resolveCitations(db, citations),
      }
      const node = event ? event.node : addEvent(db, owner, input)
      if (event) writeEvent(db, node, input)
      writeWitnesses(db, node, witnesses)
      applyDrafts(db, node, stored)
    })
    onClose()
  }
  const remove = () => {
    if (!event) return
    editor.apply(`${event.label} supprimé(e)`, () => removeChild(owner, event.node))
    onClose()
  }

  return (
    <Modal
      title={event ? `Modifier : ${event.label}` : 'Ajouter un événement'}
      onClose={onClose}
      onSubmit={busy ? undefined : save}
      wide
      danger={
        event && (
          <button type="button" className="btn danger" onClick={remove}>
            Supprimer
          </button>
        )
      }
    >
      <div className="grid2">
        <Field label="Type">
          <select value={tag} onChange={(e) => setTag(e.target.value)}>
            {options.map((t) => (
              <option key={t} value={t}>
                {label(t)}
              </option>
            ))}
          </select>
        </Field>
        {(tag === 'EVEN' || tag === 'FACT') && (
          <Field label="Nom de l’événement">
            <input value={type} onChange={(e) => setType(e.target.value)} placeholder="ex. Achat d’une maison" required />
          </Field>
        )}
        {VALUE_LABELS[tag] && tag !== 'EVEN' && (
          <Field label={VALUE_LABELS[tag]}>
            <input value={value} onChange={(e) => setValue(e.target.value)} />
          </Field>
        )}
      </div>
      <div className="grid2">
        <DateField label="Date" value={date} onChange={setDate} />
        <PlaceField label="Lieu" value={place} onChange={setPlace} />
      </div>
      {tag === 'EVEN' && (
        <Field label="Description">
          <input value={value} onChange={(e) => setValue(e.target.value)} />
        </Field>
      )}
      {tag === 'DEAT' && (
        <Field label="Cause du décès">
          <input value={cause} onChange={(e) => setCause(e.target.value)} />
        </Field>
      )}
      <Field label="Note">
        <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <Field label="Sources">
        <CitationsEditor value={citations} onChange={setCitations} />
      </Field>
      <div className="field" role="group" aria-label="Témoins">
        <span className="field-label">Témoins, parrain et marraine</span>
        <WitnessEditor value={witnesses} onChange={setWitnesses} />
      </div>
      <div className="field" role="group" aria-label="Documents">
        <span className="field-label">Documents {docs.filter((d) => !d.removed).length > 0 && `(${docs.filter((d) => !d.removed).length})`}</span>
        <EventMediaEditor value={docs} onChange={setDocs} defaultType={defaultDocType(tag)} />
      </div>
    </Modal>
  )
}

// ——— Notes ———

export function NotesDialog({ owner, notes, onClose }: { owner: GNode; notes: string[]; onClose: () => void }) {
  const editor = useEditor()
  const [list, setList] = useState(notes.length ? notes : [''])
  const save = () => {
    editor.apply('Notes enregistrées', (db) => writeNotes(db, owner, list))
    onClose()
  }
  return (
    <Modal title="Notes" onClose={onClose} onSubmit={save} wide>
      {list.map((n, i) => (
        <div className="note-edit" key={i}>
          <textarea rows={5} value={n} onChange={(e) => setList(list.map((x, k) => (k === i ? e.target.value : x)))} />
          {list.length > 1 && (
            <button type="button" className="iconbtn" title="Supprimer cette note" onClick={() => setList(list.filter((_, k) => k !== i))}>
              🗑
            </button>
          )}
        </div>
      ))}
      <button type="button" className="btn small" onClick={() => setList([...list, ''])}>
        + Autre note
      </button>
    </Modal>
  )
}

// ——— Sources citées par une personne ———

export function CitationsDialog({ owner, citations, onClose }: { owner: GNode; citations: Citation[]; onClose: () => void }) {
  const editor = useEditor()
  const [list, setList] = useState(toInputs(citations))
  const save = () => {
    editor.apply('Sources enregistrées', (db) => writeCitations(db, owner, resolveCitations(db, list)))
    onClose()
  }
  return (
    <Modal title="Sources de la personne" onClose={onClose} onSubmit={save} wide>
      <p className="muted small">Pour sourcer un événement précis (naissance, mariage…), modifiez plutôt cet événement.</p>
      <CitationsEditor value={list} onChange={setList} />
    </Modal>
  )
}

// ——— Ajout d'une personne (seule ou liée) ———

export type Relation = 'father' | 'mother' | 'spouse' | 'child' | 'sibling' | 'none'

const RELATION_TITLES: Record<Relation, string> = {
  father: 'Ajouter le père',
  mother: 'Ajouter la mère',
  spouse: 'Ajouter un conjoint',
  child: 'Ajouter un enfant',
  sibling: 'Ajouter un frère ou une sœur',
  none: 'Nouvelle personne',
}

interface AddPersonProps {
  person?: Person
  relation: Relation
  familyId?: string
  onClose: () => void
}

export function AddPersonDialog({ person, relation, familyId, onClose }: AddPersonProps) {
  const db = useDb()
  const editor = useEditor()
  const [mode, setMode] = useState<'new' | 'existing'>('new')
  const [picked, setPicked] = useState<Person>()
  const [error, setError] = useState<string>()

  // Valeurs proposées par défaut selon le lien
  const fam = familyId ? db.families.get(familyId) : undefined
  const familySurname = () => {
    const fatherId = fam?.husb ?? (person?.sex === 'M' ? person.id : undefined)
    return (fatherId && db.persons.get(fatherId)?.surname) || person?.surname || ''
  }
  const defaultSurname = relation === 'father' || relation === 'sibling' ? person?.surname ?? '' : relation === 'child' ? familySurname() : ''
  const defaultSex: Sex = relation === 'father' ? 'M' : relation === 'mother' ? 'F' : relation === 'spouse' ? (person?.sex === 'F' ? 'M' : person?.sex === 'M' ? 'F' : 'U') : 'U'

  const [form, setForm] = useState<NewPersonInput>({ given: '', surname: defaultSurname, sex: defaultSex, birthDate: '', birthPlace: '', deathDate: '', deathPlace: '' })
  const set = (patch: Partial<NewPersonInput>) => setForm((f) => ({ ...f, ...patch }))

  const exclude = person ? [person.id] : []
  const year = Number(/\b(\d{4})\b/.exec(form.birthDate ?? '')?.[1]) || undefined
  const same = useMemo(() => namesakes(db, form.given, form.surname, year).filter((p) => p !== person).slice(0, 4), [db, form.given, form.surname, year, person])

  const save = () => {
    if (mode === 'existing' && !picked) return setError('Choisissez une personne dans la liste.')
    if (mode === 'new' && !form.given.trim() && !form.surname.trim()) return setError('Indiquez au moins un prénom ou un nom.')
    const who = mode === 'existing' ? fullName(picked!) : `${form.given} ${form.surname}`.trim()
    const newId = editor.apply(relation === 'none' ? `${who} créé(e)` : `${who} ajouté(e)`, (d) => {
      const id =
        mode === 'existing'
          ? picked!.id
          : createPerson(d, {
              ...form,
              birthDate: toGedcomDate(form.birthDate ?? '').gedcom,
              deathDate: toGedcomDate(form.deathDate ?? '').gedcom,
            })
      if (person) {
        if (relation === 'father') addParent(d, person.id, id, 'HUSB')
        else if (relation === 'mother') addParent(d, person.id, id, 'WIFE')
        else if (relation === 'spouse') addSpouse(d, person.id, id)
        else if (relation === 'child') addChild(d, person.id, id, familyId)
        else if (relation === 'sibling') addSibling(d, person.id, id)
      }
      return id
    })
    if (newId) {
      onClose()
      if (relation === 'none') go('fiche', newId)
    }
  }

  return (
    <Modal title={RELATION_TITLES[relation]} onClose={onClose} onSubmit={save} submitLabel={mode === 'existing' ? 'Relier' : 'Ajouter'} wide>
      {person && (
        <div className="seg tabs-seg">
          <button type="button" className={mode === 'new' ? 'on' : ''} onClick={() => setMode('new')}>
            Nouvelle personne
          </button>
          <button type="button" className={mode === 'existing' ? 'on' : ''} onClick={() => setMode('existing')}>
            Personne déjà dans l’arbre
          </button>
        </div>
      )}
      {mode === 'existing' ? (
        <>
          <PersonPicker onPick={setPicked} exclude={exclude} />
          {picked && (
            <p className="small">
              Sélection : <b>{fullName(picked)}</b>
            </p>
          )}
        </>
      ) : (
        <>
          <div className="grid2">
            <Field label="Prénom(s)">
              <input value={form.given} onChange={(e) => set({ given: e.target.value })} />
            </Field>
            <Field label="Nom">
              <input value={form.surname} onChange={(e) => set({ surname: e.target.value.toUpperCase() })} />
            </Field>
          </div>
          {same.length > 0 && (
            <div className="act-diff small" role="status">
              Déjà dans l’arbre, sous le même nom :
              {same.map((p) => (
                <div key={p.id}>
                  <b>{fullName(p)}</b> <span className="muted">{lifespan(p)}</span>{' '}
                  {person ? (
                    <button
                      type="button"
                      className="linklike"
                      onClick={() => {
                        setPicked(p)
                        setMode('existing')
                      }}
                    >
                      utiliser cette fiche
                    </button>
                  ) : (
                    <a href={href('fiche', p.id)} target="_blank" rel="noreferrer">
                      voir la fiche
                    </a>
                  )}
                </div>
              ))}
            </div>
          )}
          <SexChoice value={form.sex} onChange={(sex) => set({ sex })} />
          <div className="grid2">
            <DateField label="Date de naissance" value={form.birthDate ?? ''} onChange={(v) => set({ birthDate: v })} />
            <PlaceField label="Lieu de naissance" value={form.birthPlace ?? ''} onChange={(v) => set({ birthPlace: v })} />
          </div>
          <div className="grid2">
            <DateField label="Date de décès" value={form.deathDate ?? ''} onChange={(v) => set({ deathDate: v })} />
            <PlaceField label="Lieu de décès" value={form.deathPlace ?? ''} onChange={(v) => set({ deathPlace: v })} />
          </div>
        </>
      )}
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
    </Modal>
  )
}

// ——— Suppression d'une personne ———

/** @param next personne à afficher ensuite (un proche), sinon l'accueil */
export async function confirmDeletePerson(editor: ReturnType<typeof useEditor>, p: Person, next?: string) {
  const text = 'La personne et ses liens familiaux seront retirés de l’arbre. Vous pourrez annuler juste après.'
  if (!(await askConfirm(`Supprimer ${fullName(p)} ?`, { text, confirm: 'Supprimer', danger: true }))) return
  const done = editor.apply(`${fullName(p)} supprimé(e)`, (db) => {
    deletePerson(db, p.id)
    return true
  })
  if (done) go(next ? 'fiche' : 'accueil', next)
}

// ——— Source (fiche de la source elle-même) ———

export function SourceDialog({ source, onClose }: { source?: Source; onClose: () => void }) {
  const editor = useEditor()
  const [title, setTitle] = useState(source?.title ?? '')
  const [author, setAuthor] = useState(source?.author ?? '')
  const [publication, setPublication] = useState(source?.publication ?? '')
  const [text, setText] = useState(source?.text ?? '')
  const [note, setNote] = useState(source?.notes.join('\n\n') ?? '')

  const save = () => {
    if (!title.trim()) return
    const id = editor.apply(source ? 'Source modifiée' : 'Source créée', (db) =>
      writeSource(db, { title, author, publication, text, notes: notesFromField(note, source?.notes ?? []) }, source?.id),
    )
    onClose()
    if (id && !source) go('sources', id)
  }
  return (
    <Modal title={source ? 'Modifier la source' : 'Nouvelle source'} onClose={onClose} onSubmit={save} wide>
      <Field label="Titre">
        <input value={title} onChange={(e) => setTitle(e.target.value)} required placeholder="ex. Registres paroissiaux de Montbrison, 1750-1792" />
      </Field>
      <div className="grid2">
        <Field label="Auteur / dépositaire">
          <input value={author} onChange={(e) => setAuthor(e.target.value)} placeholder="ex. Archives départementales de la Loire" />
        </Field>
        <Field label="Publication / cote">
          <input value={publication} onChange={(e) => setPublication(e.target.value)} placeholder="ex. 3 E 147/12, ou URL" />
        </Field>
      </div>
      <Field label="Texte / transcription">
        <textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
      <Field label="Note">
        <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </Modal>
  )
}
