import { useState } from 'react'
import { useEditor } from '../editor'
import { fullName, lifespan, parentsOf, unionsOf, type Person } from '../gedcom/model'
import { mergeObstacle, mergePersons, mergeValue, type MergeChoices, type MergeField } from '../gedcom/merge'
import { go } from '../router'
import { useDb } from './common'
import { Modal, PersonPicker } from './forms'

const FIELDS: [MergeField, string][] = [
  ['name', 'Nom'],
  ['sex', 'Sexe'],
  ['birth', 'Naissance'],
  ['death', 'Décès'],
]

/** Fusion guidée de deux fiches : on choisit la bonne valeur là où elles diffèrent, le reste est réuni. */
export function MergeDialog({ a, b: given, onClose, open }: { a: Person; b?: Person; onClose: () => void; open?: boolean }) {
  const db = useDb()
  const editor = useEditor()
  const [b, setB] = useState(given)
  const [choices, setChoices] = useState<MergeChoices | null>(null)
  const obstacle = b && mergeObstacle(db, a, b)
  // Au départ : la valeur la plus complète des deux
  const start = (x: Person): MergeChoices => {
    const pick = (f: MergeField) => (mergeValue(x, f).length > mergeValue(a, f).length ? 'drop' : 'keep')
    return { name: pick('name'), sex: a.sex === 'U' ? 'drop' : 'keep', birth: pick('birth'), death: pick('death') }
  }
  const now = b ? choices ?? start(b) : null

  const relatives = (p: Person) => {
    const { father, mother } = parentsOf(db, p)
    const spouses = unionsOf(db, p).flatMap((u) => u.spouse ?? [])
    const kids = unionsOf(db, p).reduce((n, u) => n + u.children.length, 0)
    return [
      (father || mother) && `parents : ${[father, mother].flatMap((x) => (x ? fullName(x) : [])).join(' et ')}`,
      spouses.length && `avec ${spouses.map(fullName).join(', ')}`,
      kids && `${kids} enfant${kids > 1 ? 's' : ''}`,
    ].filter(Boolean).join(' · ') || 'sans famille connue'
  }

  const merge = () => {
    if (!b || !now || obstacle) return
    const done = editor.apply(`Fiches de ${fullName(a)} fusionnées`, (d) => mergePersons(d, a.id, b.id, now))
    if (!done) return
    onClose()
    if (open) go('fiche', a.id)
  }

  return (
    <Modal title="Fusionner deux fiches" onClose={onClose} onSubmit={b && !obstacle ? merge : undefined} submitLabel="Fusionner" wide guard={false}>
      {!b ? (
        <>
          <p>Quelle autre fiche désigne aussi {fullName(a)} {lifespan(a)} ?</p>
          <PersonPicker exclude={[a.id]} onPick={setB} />
        </>
      ) : (
        <>
          {obstacle && <p className="error" role="alert">Fusion impossible : {obstacle}</p>}
          <table className="merge-table">
            <tbody>
              {FIELDS.map(([f, label]) => {
                const va = mergeValue(a, f), vb = mergeValue(b, f)
                const differ = va && vb && va !== vb
                return (
                  <tr key={f}>
                    <th>{label}</th>
                    {([['keep', va], ['drop', vb]] as const).map(([side, v]) => (
                      <td key={side}>
                        {differ ? (
                          <label className="check">
                            <input type="radio" name={`merge-${f}`} checked={now![f] === side} onChange={() => setChoices({ ...now!, [f]: side })} /> {v}
                          </label>
                        ) : (
                          v || <span className="muted">—</span>
                        )}
                      </td>
                    ))}
                  </tr>
                )
              })}
              <tr>
                <th>Famille</th>
                <td className="small">{relatives(a)}</td>
                <td className="small">{relatives(b)}</td>
              </tr>
            </tbody>
          </table>
          <p className="muted small">
            Les autres événements, liens, notes, sources et documents des deux fiches sont réunis. Une date ou un lieu écarté est gardé en note, un autre nom comme variante. La fusion s’annule avec Ctrl+Z.
          </p>
        </>
      )}
    </Modal>
  )
}
