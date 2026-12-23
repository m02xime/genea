import { useEffect, useState } from 'react'
import { useEditor } from '../editor'
import { parseGedcom } from '../gedcom/model'
import { listVersions, versionText, type TreeVersion } from '../storage'
import { askConfirm } from './dialogs'
import { Modal } from './forms'

/** Modifications de la session, et versions de l'arbre gardées sur cet appareil. */
export function HistoryDialog({ treeId, onClose }: { treeId?: string; onClose: () => void }) {
  const editor = useEditor()
  const [versions, setVersions] = useState<TreeVersion[] | null>(null)
  useEffect(() => {
    if (treeId) listVersions(treeId).then(setVersions)
    else setVersions([])
  }, [treeId])

  const restore = async (v: TreeVersion) => {
    const when = new Date(v.at).toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' })
    const ok = await askConfirm('Revenir à cette version ?', {
      text: `L’arbre redevient celui du ${when} (${v.persons.toLocaleString('fr-FR')} personnes). La version actuelle est gardée dans l’historique.`,
      confirm: 'Revenir à cette version',
    })
    if (!ok) return
    const done = editor.apply(`Version du ${when} restaurée`, (d) => d.roots.splice(0, d.roots.length, ...parseGedcom(versionText(v)).roots), true)
    if (done) onClose()
  }

  return (
    <Modal title="Historique" onClose={onClose}>
      <h3>Depuis l’ouverture de l’arbre</h3>
      {!editor.history.length && <p className="muted small">Aucune modification.</p>}
      <ul className="history">
        {editor.history.map((label, i) => (
          <li key={editor.history.length - i}>
            <span>{label}</span>
            <button type="button" className="btn small" onClick={() => editor.undoMany(i + 1)}>
              {i === 0 ? 'Annuler' : `Annuler jusqu’ici (${i + 1})`}
            </button>
          </li>
        ))}
      </ul>
      <h3>Versions précédentes</h3>
      <p className="muted small">
        Une version est gardée sur cet appareil avant la première modification de chaque séance et avant chaque remplacement de l’arbre (les 20 dernières).
      </p>
      {versions?.length === 0 && <p className="muted small">Aucune version pour l’instant.</p>}
      <ul className="history">
        {versions?.map((v) => (
          <li key={v.at}>
            <span>
              {new Date(v.at).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })}
              <span className="muted small">
                {' '}
                · {v.persons.toLocaleString('fr-FR')} personnes · avant : {v.label.charAt(0).toLowerCase() + v.label.slice(1)}
              </span>
            </span>
            <button type="button" className="btn small" onClick={() => restore(v)}>
              Revenir
            </button>
          </li>
        ))}
      </ul>
    </Modal>
  )
}
