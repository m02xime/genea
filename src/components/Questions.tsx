import { useMemo, useState } from 'react'
import { useEditor } from '../editor'
import { inWords } from '../gedcom/dates'
import { fullName, lifespan } from '../gedcom/model'
import { familyQuestions, questionsText, TOPICS, type Topic } from '../gedcom/questions'
import { sosaRoot } from '../gedcom/sosa'
import { href } from '../router'
import { Empty, useDb } from './common'
import { PersonPicker } from './forms'
import { matches, type Common } from './Research'

const INTRO = 'Bonjour,\n\nJe complète l’arbre de la famille et il me manque quelques informations. Peux-tu m’aider ? Même une réponse incertaine est utile.'
const OUTRO = 'Merci beaucoup !'
const ALL = Object.keys(TOPICS) as Topic[]
/** Au-delà, plusieurs messageries coupent un message préparé par un lien. */
const MAIL_LIMIT = 1800

/** Feuille de questions sur les proches, à imprimer ou à envoyer. */
export function Questions({ q, about }: Common & { about?: string }) {
  const db = useDb()
  const editor = useEditor()
  const [id, setId] = useState(about && db.persons.has(about) ? about : sosaRoot(db)?.id)
  const [picking, setPicking] = useState(false)
  const [topics, setTopics] = useState<Topic[]>(ALL)
  const [off, setOff] = useState<Set<string>>(new Set())
  const [intro, setIntro] = useState(INTRO)
  const root = id ? db.persons.get(id) : undefined
  const all = useMemo(() => (root ? familyQuestions(db, root) : []), [db, root])
  const list = all
    .filter((x) => matches(q, fullName(x.person), x.relation))
    .map((x) => ({ ...x, questions: x.questions.filter((a) => topics.includes(a.topic)) }))
    .filter((x) => x.questions.length)
  const sent = list.map((x) => ({ ...x, questions: x.questions.filter((a) => !off.has(a.key)) })).filter((x) => x.questions.length)
  const total = sent.reduce((n, x) => n + x.questions.length, 0)
  const text = questionsText(intro, sent, OUTRO)

  const toggle = (keys: string[], on: boolean) => {
    const next = new Set(off)
    for (const k of keys) {
      if (on) next.delete(k)
      else next.add(k)
    }
    setOff(next)
  }
  const copy = async (done: string) => {
    try {
      await navigator.clipboard.writeText(text)
      editor.toast(done)
      return true
    } catch {
      editor.toast('Le navigateur a refusé la copie', { error: true })
      return false
    }
  }
  const mail = async () => {
    const subject = `mailto:?subject=${encodeURIComponent('Questions sur la famille')}`
    const body = encodeURIComponent(text)
    if (body.length <= MAIL_LIMIT) location.href = `${subject}&body=${body}`
    else if (await copy('Questions copiées : collez-les dans le message')) location.href = subject
  }

  return (
    <>
      <div className="filters">
        <span>
          Autour de <b>{root ? fullName(root) : '…'}</b>{' '}
          <button className="linklike small" onClick={() => setPicking(!picking)}>
            {picking ? 'fermer' : 'changer'}
          </button>
        </span>
        <div className="seg" role="group" aria-label="Sujets des questions">
          {ALL.map((t) => (
            <button key={t} className={topics.includes(t) ? 'on' : ''} aria-pressed={topics.includes(t)} onClick={() => setTopics(topics.includes(t) ? topics.filter((x) => x !== t) : [...topics, t])}>
              {TOPICS[t]}
            </button>
          ))}
        </div>
      </div>
      {picking && (
        <PersonPicker
          onPick={(p) => {
            setId(p.id)
            setPicking(false)
          }}
        />
      )}
      <section className="card questions">
        <div className="card-head no-print">
          <h2>
            Questions à la famille <span className="count">{total}</span>
          </h2>
          <div className="act-buttons">
            <button className="btn small" disabled={!total} onClick={() => window.print()}>
              Imprimer
            </button>
            <button className="btn small" disabled={!total} onClick={() => copy('Questions copiées')}>
              Copier
            </button>
            <button className="btn small primary" disabled={!total} onClick={mail}>
              Envoyer par e-mail
            </button>
          </div>
        </div>
        <label className="no-print questions-intro">
          <span className="field-label">Votre message</span>
          <textarea rows={4} value={intro} onChange={(e) => setIntro(e.target.value)} />
        </label>
        <p className="print-only questions-message">{intro}</p>
        {!list.length && <Empty>Rien à demander ici.</Empty>}
        {list.map((x) => {
          const keys = x.questions.map((a) => a.key)
          const none = keys.every((k) => off.has(k))
          return (
            <div key={x.person.id} className={`questions-person ${none ? 'no-print' : ''}`}>
              <h3>
                <input type="checkbox" className="no-print" aria-label={`Poser les questions sur ${fullName(x.person)}`} checked={!none} onChange={(e) => toggle(keys, e.target.checked)} />
                <a href={href('fiche', x.person.id)}>{fullName(x.person)}</a>
                <span className="muted small">{[x.relation, inWords(lifespan(x.person))].filter(Boolean).join(' · ')}</span>
              </h3>
              <ul>
                {x.questions.map((a) => (
                  <li key={a.key} className={off.has(a.key) ? 'off no-print' : ''}>
                    <label>
                      <input type="checkbox" className="no-print" checked={!off.has(a.key)} onChange={(e) => toggle([a.key], e.target.checked)} /> {a.text}
                    </label>
                    <div className="print-only answer" />
                  </li>
                ))}
              </ul>
            </div>
          )
        })}
      </section>
    </>
  )
}
