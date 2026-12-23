// Mise à jour de l'arbre ouvert à partir d'une nouvelle version du fichier (ex. nouvel export Filae).
// L'arbre garde son identité (et donc son lien avec le compte en ligne) ; l'opération est annulable (Ctrl+Z).

import { useEffect, useMemo, useRef, useState } from 'react'
import { keepJournal } from '../gedcom/journal'
import { isZip, NO_PERSON, readArchive } from '../archive'
import { decodeGedcom } from '../gedcom/decode'
import { compareTrees, type Modified } from '../gedcom/compare'
import { setSosaRoot, sosaRoot, sosaRootIsDeclared } from '../gedcom/sosa'
import { fullName, lifespan, parseGedcom, type Database, type Person } from '../gedcom/model'
import { useEditor } from '../editor'
import { storeMedia } from '../media'
import { go } from '../router'
import { useDb } from './common'
import { Modal, openOnKey } from './forms'

interface Parsed {
  fileName: string
  db: Database
  media: { path: string; blob: Blob }[]
}

async function readFile(file: File): Promise<Parsed> {
  const buffer = await file.arrayBuffer()
  let ged = buffer
  let fileName = file.name
  let media: Parsed['media'] = []
  if (isZip(buffer)) {
    const archive = readArchive(buffer, file.name)
    ged = archive.ged
    fileName = archive.gedName
    media = archive.media
  }
  const db = parseGedcom(decodeGedcom(ged).text)
  if (!db.persons.size) throw new Error(NO_PERSON)
  return { fileName, db, media }
}

/** Bouton « … et N autre(s) » qui déplie la liste complète. */
function More({ hidden, onClick }: { hidden: number; onClick: () => void }) {
  return hidden > 0 ? (
    <li>
      <button type="button" className="linklike small" onClick={onClick}>
        … et {hidden} autre(s)
      </button>
    </li>
  ) : null
}

function Names({ list, sign }: { list: Person[]; sign: string }) {
  const [all, setAll] = useState(false)
  const shown = all ? list : list.slice(0, 8)
  return (
    <ul className="reimport-names">
      {shown.map((p) => (
        <li key={p.id}>
          {sign} {fullName(p)} <span className="muted">{lifespan(p)}</span>
        </li>
      ))}
      <More hidden={list.length - shown.length} onClick={() => setAll(true)} />
    </ul>
  )
}

const MAX_CHANGES = 4

function ModifiedList({ list }: { list: Modified[] }) {
  const [all, setAll] = useState(false)
  const shown = all ? list : list.slice(0, 8)
  return (
    <ul className="reimport-modified">
      {shown.map(({ after, changes }) => (
        <li key={after.id}>
          <span>
            ✎ {fullName(after)} <span className="muted">{lifespan(after)}</span>
          </span>
          <ul>
            {(all ? changes : changes.slice(0, MAX_CHANGES)).map((c, i) => (
              <li key={i}>{c}</li>
            ))}
            {!all && changes.length > MAX_CHANGES && <li className="muted">… et {changes.length - MAX_CHANGES} autre(s) changement(s)</li>}
          </ul>
        </li>
      ))}
      <More hidden={list.length - shown.length} onClick={() => setAll(true)} />
    </ul>
  )
}

interface Props {
  initialFile?: File
  /** garder le fichier comme arbre séparé plutôt que de remplacer l'arbre ouvert */
  onAddAsNew: (file: File) => void
  onClose: () => void
}

export function ReimportDialog({ initialFile, onAddAsNew, onClose }: Props) {
  const db = useDb()
  const editor = useEditor()
  const [parsed, setParsed] = useState<Parsed>()
  const [file, setFile] = useState<File>()
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [over, setOver] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  const load = async (file?: File) => {
    if (!file) return
    setFile(file)
    setBusy(true)
    setError(undefined)
    setParsed(undefined)
    try {
      setParsed(await readFile(file))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (initialFile) load(initialFile)
  }, [initialFile]) // eslint-disable-line react-hooks/exhaustive-deps

  const diff = useMemo(() => (parsed ? compareTrees(db, parsed.db) : null), [db, parsed])

  const replace = async () => {
    if (!parsed) return
    setBusy(true)
    // Médias de l'archive : ajoutés (et envoyés en ligne si l'arbre est synchronisé) ; les médias existants sont conservés
    for (const m of parsed.media) await storeMedia(m.path, m.blob)
    const done = editor.apply(`Arbre mis à jour depuis ${parsed.fileName}`, (d) => {
      // Le Sosa 1 choisi est gardé si le nouveau fichier n'en désigne pas et si la personne y est encore
      const chosen = sosaRootIsDeclared(d) ? sosaRoot(d)?.id : undefined
      const keep = chosen && !sosaRootIsDeclared(parsed.db) && parsed.db.persons.has(chosen)
      const before = [...d.roots]
      d.roots.splice(0, d.roots.length, ...parsed.db.roots)
      keepJournal(before, d)
      if (keep) setSosaRoot(d, chosen)
      return true
    }, true)
    if (done) {
      onClose()
      go('accueil')
    } else setBusy(false)
  }

  return (
    <Modal
      title="Mettre à jour depuis un fichier"
      onClose={onClose}
      onSubmit={parsed && !busy ? replace : undefined}
      submitLabel={busy ? 'Mise à jour…' : 'Remplacer par cette version'}
      wide
      guard={false}
      danger={
        parsed &&
        file && (
          <button type="button" className="btn" onClick={() => onAddAsNew(file)} disabled={busy}>
            ＋ Ajouter comme nouvel arbre
          </button>
        )
      }
    >
      <p className="muted small">
        Pour reprendre une nouvelle version de votre arbre (par exemple un nouvel export Filae). L’arbre reste le même dans votre compte et se
        synchronise ; vos médias sont conservés.
      </p>
      <div
        className={`dropzone small ${over ? 'over' : ''}`}
        onDragOver={(e) => {
          e.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setOver(false)
          load(e.dataTransfer.files[0])
        }}
        onClick={() => input.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={openOnKey}
      >
        {busy && !parsed ? (
          'Lecture du fichier…'
        ) : parsed ? (
          <span>
            📄 <b>{parsed.fileName}</b> — cliquez pour choisir un autre fichier
          </span>
        ) : (
          <span>
            📂 Glissez ici le nouveau <code>.ged</code> (ou une archive <code>.zip</code> / <code>.gdz</code>), ou <u>cliquez pour le choisir</u>
          </span>
        )}
        <input ref={input} type="file" hidden onChange={(e) => load(e.target.files?.[0])} />
      </div>
      {error && <p className="error small">{error}</p>}

      {parsed && diff && (
        <div className="reimport-diff">
          {diff.unrelated && (
            <p className="login-notice">
              ⚠ Très peu de personnes en commun avec l’arbre ouvert : ce fichier semble être <b>un autre arbre</b>. Pour le garder à part, utilisez
              plutôt « Ajouter comme nouvel arbre ».
            </p>
          )}
          <table className="table">
            <thead>
              <tr>
                <th />
                <th>Actuel</th>
                <th>Nouvelle version</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Personnes</td>
                <td>{db.persons.size.toLocaleString('fr-FR')}</td>
                <td>{parsed.db.persons.size.toLocaleString('fr-FR')}</td>
              </tr>
              <tr>
                <td>Familles</td>
                <td>{db.families.size.toLocaleString('fr-FR')}</td>
                <td>{parsed.db.families.size.toLocaleString('fr-FR')}</td>
              </tr>
              <tr>
                <td>Sources</td>
                <td>{db.sources.size.toLocaleString('fr-FR')}</td>
                <td>{parsed.db.sources.size.toLocaleString('fr-FR')}</td>
              </tr>
              {parsed.media.length > 0 && (
                <tr>
                  <td>Médias dans l’archive</td>
                  <td>—</td>
                  <td>{parsed.media.length}</td>
                </tr>
              )}
            </tbody>
          </table>
          {diff.modified.length > 0 && (
            <>
              <h4>Personnes modifiées ({diff.modified.length})</h4>
              <ModifiedList list={diff.modified} />
            </>
          )}
          {diff.added.length > 0 && (
            <>
              <h4>Nouvelles personnes ({diff.added.length})</h4>
              <Names list={diff.added} sign="+" />
            </>
          )}
          {diff.removed.length > 0 && (
            <>
              <h4>Personnes absentes de la nouvelle version ({diff.removed.length})</h4>
              <Names list={diff.removed} sign="−" />
            </>
          )}
          {!diff.added.length && !diff.removed.length && !diff.modified.length && <p className="small">Aucune différence sur les personnes.</p>}
          {diff.unchanged > 0 && (diff.added.length > 0 || diff.removed.length > 0 || diff.modified.length > 0) && (
            <p className="muted small">{diff.unchanged.toLocaleString('fr-FR')} personne(s) inchangée(s).</p>
          )}
          <p className="muted small">
            Les modifications faites dans Généa depuis le dernier import seront remplacées par le contenu du fichier. Vous pourrez revenir en arrière
            avec <kbd>Ctrl</kbd>+<kbd>Z</kbd>.
          </p>
        </div>
      )}
    </Modal>
  )
}
