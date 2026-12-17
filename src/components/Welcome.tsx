import { useRef, useState, type ReactNode } from 'react'
import type { NewPersonInput } from '../gedcom/edit'
import type { Sex } from '../gedcom/model'
import { TREE_ACCEPT } from '../archive'

interface Props {
  onFile: (name: string, buffer: ArrayBuffer) => void
  onNewTree: (first: NewPersonInput) => void
  /** bibliothèque « Mes arbres » et invitation à se connecter */
  cloud?: ReactNode
  loading: boolean
  error?: string
}

export function Welcome({ onFile, onNewTree, loading, error, cloud }: Props) {
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)

  const read = async (file?: File) => {
    if (file) onFile(file.name, await file.arrayBuffer())
  }

  const loadExample = async () => {
    const res = await fetch('./exemple.ged')
    onFile('exemple.ged', await res.arrayBuffer())
  }

  return (
    <div className="welcome">
      {cloud}
      <div
        className={`dropzone ${over ? 'over' : ''}`}
        onDragOver={(e) => {
          e.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setOver(false)
          read(e.dataTransfer.files[0])
        }}
        onClick={() => input.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
      >
        <div className="welcome-icon">🌳</div>
        <h1>Explorez votre arbre généalogique</h1>
        <p>
          Glissez ici le fichier <code>.ged</code> exporté depuis Filae (ou une archive <code>.zip</code> / <code>.gdz</code> avec ses photos)
          <br />
          ou <u>cliquez pour le choisir</u>.
        </p>
        {loading && <p className="loading">Lecture du fichier…</p>}
        {error && <p className="error">{error}</p>}
        <input ref={input} type="file" accept={TREE_ACCEPT} hidden onChange={(e) => read(e.target.files?.[0])} />
      </div>
      <p className="welcome-foot">
        Le fichier reste sur votre ordinateur : rien n’est envoyé sur internet (sauf les noms de lieux si vous demandez à les localiser sur la carte).{' '}
        <button className="linklike" onClick={loadExample}>
          Essayer avec un exemple
        </button>
      </p>
      <NewTree onCreate={onNewTree} />
      <details className="help">
        <summary>Comment exporter mon arbre depuis Filae ?</summary>
        <ol>
          <li>Sur filae.com, ouvrez votre arbre.</li>
          <li>Dans les options de l’arbre, utilisez l’export au format <b>GEDCOM</b>.</li>
          <li>Récupérez le fichier (dézippez-le s’il est compressé) puis déposez-le ici.</li>
        </ol>
      </details>
    </div>
  )
}

/** Démarrer un arbre vide à partir de soi-même (ou d'une première personne). */
function NewTree({ onCreate }: { onCreate: (first: NewPersonInput) => void }) {
  const [given, setGiven] = useState('')
  const [surname, setSurname] = useState('')
  const [sex, setSex] = useState<Sex>('U')
  const [birthDate, setBirthDate] = useState('')
  const [birthPlace, setBirthPlace] = useState('')
  return (
    <details className="help new-tree">
      <summary>Ou commencer un nouvel arbre</summary>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (given.trim() || surname.trim()) onCreate({ given, surname, sex, birthDate, birthPlace })
        }}
      >
        <p className="muted small">Saisissez la première personne de l’arbre (vous-même, en général).</p>
        <div className="grid2">
          <input placeholder="Prénom(s)" value={given} onChange={(e) => setGiven(e.target.value)} />
          <input placeholder="NOM" value={surname} onChange={(e) => setSurname(e.target.value.toUpperCase())} />
          <input placeholder="Date de naissance (ex. 12/03/1985)" value={birthDate} onChange={(e) => setBirthDate(e.target.value)} />
          <input placeholder="Lieu de naissance" value={birthPlace} onChange={(e) => setBirthPlace(e.target.value)} />
        </div>
        <div className="new-tree-foot">
          <select value={sex} onChange={(e) => setSex(e.target.value as Sex)}>
            <option value="U">Sexe…</option>
            <option value="M">Homme</option>
            <option value="F">Femme</option>
          </select>
          <button className="btn primary" type="submit">
            Créer l’arbre
          </button>
        </div>
      </form>
    </details>
  )
}
