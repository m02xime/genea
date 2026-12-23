import { useState } from 'react'
import { useEditor } from '../editor'
import { writeNotes } from '../gedcom/edit'
import { fullName, type Person } from '../gedcom/model'
import { draftStory, storyBody, storyNote, withStory } from '../gedcom/story'
import { useDb } from './common'
import { Modal } from './forms'

/** Récit de vie : un premier jet d'après la fiche, que l'on corrige avant de le garder. */
export function StoryDialog({ person: p, onClose }: { person: Person; onClose: () => void }) {
  const db = useDb()
  const editor = useEditor()
  const kept = storyNote(p)
  const [text, setText] = useState(() => (kept ? storyBody(kept) : draftStory(db, p)))
  const save = () => {
    editor.apply(text.trim() ? 'Récit de vie enregistré' : 'Récit de vie retiré', (d) => writeNotes(d, p.node, withStory(p.notes, text)))
    onClose()
  }
  return (
    <Modal title={`Récit de vie : ${fullName(p)}`} onClose={onClose} onSubmit={save} wide>
      <p className="muted small">
        Écrit d’après la fiche : relisez-le, ajoutez vos souvenirs. Une fois enregistré, il se trouve sur la fiche et remplace les phrases de la notice dans le Livre de famille.
      </p>
      <textarea className="story-text" aria-label="Texte du récit" rows={14} value={text} onChange={(e) => setText(e.target.value)} />
      <button type="button" className="btn small" onClick={() => setText(draftStory(db, p))}>
        {kept ? 'Repartir d’un nouveau brouillon' : 'Rétablir le brouillon'}
      </button>
    </Modal>
  )
}
