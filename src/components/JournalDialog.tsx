import { useState } from 'react'
import { useEditor } from '../editor'
import { ACT_KINDS, deleteReading, RESULTS, writeReading, type ActKind, type Reading, type Result } from '../gedcom/journal'
import { fullName } from '../gedcom/model'
import { useDb } from './common'
import { Field, Modal, PersonPicker, PlaceField } from './forms'

const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export const emptyReading = (): Reading => ({ kind: 'naissance', place: '', ref: '', repository: '', link: '', result: 'rien', persons: [], note: '', day: today() })

const options = (labels: Record<string, string>) =>
  Object.entries(labels).map(([k, label]) => (
    <option key={k} value={k}>
      {label}
    </option>
  ))

/** Saisie d'un registre lu. */
export function JournalDialog({ value, onClose }: { value: Reading; onClose: () => void }) {
  const db = useDb()
  const editor = useEditor()
  const [r, setR] = useState(value)
  const [years, setYears] = useState([value.from?.toString() ?? '', value.to?.toString() ?? ''])
  const [error, setError] = useState('')
  const set = (patch: Partial<Reading>) => setR((old) => ({ ...old, ...patch }))

  const save = () => {
    const [from, to] = years.map((y) => (y.trim() ? Number(y) : undefined))
    if ([from, to].some((y) => y !== undefined && !(Number.isInteger(y) && y > 0 && y < 3000))) return setError('Les années s’écrivent en chiffres, par exemple 1812.')
    if (from !== undefined && to !== undefined && from > to) return setError('La première année est après la dernière.')
    if (from === undefined && to !== undefined) return setError('Indiquez aussi la première année lue.')
    if (!r.place.trim() && !r.ref.trim() && !r.repository.trim()) return setError('Indiquez au moins une commune, une cote ou un dépôt.')
    editor.apply(r.id ? 'Lecture modifiée dans le journal' : 'Lecture ajoutée au journal', (d) => writeReading(d, { ...r, from, to }))
    onClose()
  }
  const remove = () => {
    editor.apply('Lecture retirée du journal', (d) => deleteReading(d, r.id!))
    onClose()
  }

  return (
    <Modal
      title={r.id ? 'Modifier la lecture' : 'Registre lu'}
      onClose={onClose}
      onSubmit={save}
      danger={
        r.id && (
          <button type="button" className="btn danger" onClick={remove}>
            Supprimer
          </button>
        )
      }
    >
      <div className="grid2">
        <Field label="Résultat">
          <select value={r.result} onChange={(e) => set({ result: e.target.value as Result })}>
            {options(RESULTS)}
          </select>
        </Field>
        <Field label="Sorte d’acte">
          <select value={r.kind} onChange={(e) => set({ kind: e.target.value as ActKind })}>
            {options(ACT_KINDS)}
          </select>
        </Field>
      </div>
      <PlaceField label="Commune" value={r.place} onChange={(place) => set({ place })} />
      <div className="grid2">
        <Field label="De l’année" hint="Sans années, la lecture est notée mais ne ferme aucune recherche.">
          <input inputMode="numeric" value={years[0]} onChange={(e) => setYears([e.target.value, years[1]])} />
        </Field>
        <Field label="À l’année">
          <input inputMode="numeric" value={years[1]} onChange={(e) => setYears([years[0], e.target.value])} />
        </Field>
        <Field label="Cote et vues">
          <input value={r.ref} onChange={(e) => set({ ref: e.target.value })} placeholder="4 E 218/12, vues 1 à 84" />
        </Field>
        <Field label="Dépôt ou site">
          <input value={r.repository} onChange={(e) => set({ repository: e.target.value })} placeholder="AD de la Loire" />
        </Field>
      </div>
      <Field label="Lien">
        <input type="url" value={r.link} onChange={(e) => set({ link: e.target.value })} placeholder="https://…" />
      </Field>
      <div className="field">
        <span className="field-label">Personnes cherchées</span>
        <div className="picked">
          {r.persons.map((id) => {
            const p = db.persons.get(id)
            return (
              <button type="button" key={id} className="btn small" onClick={() => set({ persons: r.persons.filter((x) => x !== id) })} title="Retirer">
                {p ? fullName(p) : 'Fiche supprimée'} ✕
              </button>
            )
          })}
          {!r.persons.length && <span className="muted small">Aucune : la lecture vaut pour toute la famille.</span>}
        </div>
        <PersonPicker key={r.persons.length} focus={false} exclude={r.persons} onPick={(p) => set({ persons: [...r.persons, p.id] })} />
      </div>
      <Field label="Note">
        <textarea rows={3} value={r.note} onChange={(e) => set({ note: e.target.value })} />
      </Field>
      <Field label="Lu le">
        <input type="date" value={r.day} onChange={(e) => set({ day: e.target.value })} />
      </Field>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </Modal>
  )
}
