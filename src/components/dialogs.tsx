// Questions posées à l'utilisateur (confirmation, saisie d'un nom) dans une fenêtre de l'application,
// à la place de window.confirm / window.prompt : même apparence partout, et utilisables au doigt.

import { useEffect, useState } from 'react'
import { Field, Modal } from './forms'

interface Question {
  title: string
  text?: string
  confirm: string
  danger?: boolean
  /** présent : on demande un texte (valeur de départ) */
  value?: string
  resolve: (v: string | null) => void
}

let show: ((q: Question) => void) | null = null
const ask = (q: Omit<Question, 'resolve'>) => new Promise<string | null>((resolve) => (show ? show({ ...q, resolve }) : resolve(null)))

export const askConfirm = async (title: string, opts: { text?: string; confirm: string; danger?: boolean }) => (await ask({ title, ...opts })) !== null
/** Texte saisi, ou null si l'on annule. */
export const askText = (title: string, value: string, confirm = 'Enregistrer') => ask({ title, value, confirm })

/** À placer une fois dans l'application, après les autres fenêtres. */
export function DialogHost() {
  const [q, setQ] = useState<Question | null>(null)
  useEffect(() => {
    show = setQ
    return () => {
      show = null
    }
  }, [])
  return q && <QuestionDialog key={q.title} q={q} onDone={(v) => (setQ(null), q.resolve(v))} />
}

function QuestionDialog({ q, onDone }: { q: Question; onDone: (v: string | null) => void }) {
  const [value, setValue] = useState(q.value ?? '')
  const isText = q.value !== undefined
  return (
    <Modal title={q.title} onClose={() => onDone(null)} onSubmit={() => (!isText || value.trim()) && onDone(value.trim())} submitLabel={q.confirm} submitDanger={q.danger} guard={false}>
      {q.text && <p className="dialog-text">{q.text}</p>}
      {isText && (
        <Field label="Nom">
          <input value={value} onChange={(e) => setValue(e.target.value)} onFocus={(e) => e.target.select()} />
        </Field>
      )}
    </Modal>
  )
}
