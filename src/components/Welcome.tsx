import { zipSync } from 'fflate'
import { useRef, useState, type ReactNode } from 'react'
import type { NewPersonInput } from '../gedcom/edit'
import type { Sex } from '../gedcom/model'

const EXAMPLE_PHOTOS = ['acte-412', 'famille-1957', 'jeanne-1946', 'lucien-1945', 'mariage-1916'].map((n) => `exemple/${n}.jpg`)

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
  const [creating, setCreating] = useState(false)
  const [over, setOver] = useState(false)
  const [problem, setProblem] = useState<string>()

  const read = async (file?: File) => {
    if (file) onFile(file.name, await file.arrayBuffer())
  }

  const loadExample = async () => {
    setProblem(undefined)
    const get = (path: string) =>
      fetch(`./${path}`).then(
        (res) => (res.ok ? res.arrayBuffer() : undefined),
        () => undefined,
      )
    const [tree, ...photos] = await Promise.all(['exemple.ged', ...EXAMPLE_PHOTOS].map(get))
    // L'arbre et ses photos s'ouvrent comme une archive importée ; une photo qui manque ne bloque rien
    if (tree) {
      const files: Record<string, Uint8Array> = { 'exemple.ged': new Uint8Array(tree) }
      EXAMPLE_PHOTOS.forEach((path, i) => photos[i] && (files[path] = new Uint8Array(photos[i]!)))
      onFile('exemple.zip', zipSync(files, { level: 0 }).buffer as ArrayBuffer)
    }
    else setProblem('L’exemple n’a pas pu être chargé : vérifiez votre connexion.')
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
      >
        <div className="welcome-icon">🌳</div>
        <h1>Explorez votre arbre généalogique</h1>
        <p>
          Ouvrez le fichier <code>.ged</code> exporté depuis Filae ou un autre logiciel, ou une archive <code>.zip</code> / <code>.gdz</code> avec ses photos.
          <span className="keys-only"> Vous pouvez aussi le glisser ici.</span>
        </p>
        <button type="button" className="btn primary welcome-open" disabled={loading}>
          Choisir un fichier
        </button>
        {loading && <p className="loading">Lecture du fichier…</p>}
        {(error ?? problem) && (
          <p className="error" role="alert">
            {error ?? problem}
          </p>
        )}
        <input ref={input} type="file" hidden onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = '' // le même fichier peut être choisi à nouveau après une erreur
            read(f)
          }} />
      </div>
      <div className="welcome-other">
        <button type="button" className="btn" aria-expanded={creating} onClick={() => setCreating(!creating)}>
          Commencer un nouvel arbre
        </button>
        <button type="button" className="btn" onClick={loadExample} disabled={loading}>
          Essayer avec un exemple
        </button>
      </div>
      {creating && <NewTree onCreate={onNewTree} />}
      <p className="welcome-foot">
        Le fichier reste sur votre appareil : rien n’est envoyé sur internet, sauf les noms de lieux si vous demandez à les localiser sur la carte.
      </p>
      <details className="help">
        <summary>Comment exporter mon arbre depuis Filae ?</summary>
        <ol>
          <li>Sur filae.com, ouvrez votre arbre.</li>
          <li>Dans les options de l’arbre, utilisez l’export au format <b>GEDCOM</b>.</li>
          <li>Récupérez le fichier (dézippez-le s’il est compressé) puis choisissez-le ici.</li>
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
    <section className="help new-tree">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (given.trim() || surname.trim()) onCreate({ given, surname, sex, birthDate, birthPlace })
        }}
      >
        <p className="muted small">Saisissez la première personne de l’arbre (vous-même, en général).</p>
        <div className="grid2">
          <input autoFocus aria-label="Prénom(s)" placeholder="Prénom(s)" value={given} onChange={(e) => setGiven(e.target.value)} />
          <input aria-label="Nom" placeholder="NOM" value={surname} onChange={(e) => setSurname(e.target.value.toUpperCase())} />
          <input aria-label="Date de naissance" placeholder="Date de naissance (ex. 12/03/1985)" value={birthDate} onChange={(e) => setBirthDate(e.target.value)} />
          <input aria-label="Lieu de naissance" placeholder="Lieu de naissance" value={birthPlace} onChange={(e) => setBirthPlace(e.target.value)} />
        </div>
        <div className="new-tree-foot">
          <select aria-label="Sexe" value={sex} onChange={(e) => setSex(e.target.value as Sex)}>
            <option value="U">Sexe…</option>
            <option value="M">Homme</option>
            <option value="F">Femme</option>
          </select>
          <button className="btn primary" type="submit">
            Créer l’arbre
          </button>
        </div>
      </form>
    </section>
  )
}
