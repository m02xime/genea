import { useMemo, useState } from 'react'
import { useEditor } from '../editor'
import { closeKin, deleteEnigma, emptyEnigma, ENIGMA_STATES, personsOf, readEnigmas, recurringWitnesses, VERDICTS, writeEnigma, type Enigma, type EnigmaClue, type EnigmaState, type Hypothesis, type Verdict } from '../gedcom/enigma'
import { ACT_KINDS, RESULTS } from '../gedcom/journal'
import { fullName, lifespan, splitPlace, type Person } from '../gedcom/model'
import { missingActs } from '../gedcom/research'
import { go, href } from '../router'
import { Empty, PersonLink, useDb } from './common'
import { Field, Modal, PersonPicker } from './forms'
import { emptyReading } from './JournalDialog'
import { ActLine, isWeb, matches, type Common } from './Research'

const options = (labels: Record<string, string>) =>
  Object.entries(labels).map(([k, label]) => (
    <option key={k} value={k}>
      {label}
    </option>
  ))

/** Dossiers de recherche sur une question difficile. `about` : ouvre un nouveau dossier sur cette personne. */
export function Enigmas({ ignored, journal, onRead, onEnter, q, about }: Common & { about?: string }) {
  const db = useDb()
  const { readOnly } = useEditor()
  const list = useMemo(() => readEnigmas(db), [db])
  const [editing, setEditing] = useState<Enigma | null>(() => {
    const p = about && !readOnly ? db.persons.get(about) : undefined
    return p ? { ...emptyEnigma(), question: `Qui sont les parents de ${fullName(p)} ?`, persons: [p.id] } : null
  })
  const close = () => {
    setEditing(null)
    // Recharger la page ne doit pas rouvrir un dossier vide
    if (about) go('recherche', 'enigmes')
  }
  const shown = list.filter((e) => matches(q, e.question, e.note, ...personsOf(db, e).map(fullName)))
  return (
    <>
      <div className="filters">
        <button className="btn small primary edit-only" onClick={() => setEditing(emptyEnigma())}>
          + Énigme
        </button>
      </div>
      <p className="muted small">
        Une question qui résiste : écrivez les hypothèses, puis les indices pour et contre chacune. Les dossiers sont enregistrés dans l’arbre ; les personnes avec qui vous le partagez les voient aussi.
      </p>
      {!shown.length && <Empty>{list.length ? 'Aucune énigme ne correspond.' : 'Aucune énigme ouverte.'}</Empty>}
      {shown.map((e, i) => (
        <Case key={e.id} enigma={e} open={i === 0 && e.state === 'cours'} onEdit={() => setEditing(e)} {...{ ignored, journal, onRead, onEnter }} />
      ))}
      {editing && <EnigmaDialog value={editing} onClose={close} />}
    </>
  )
}

type CaseProps = Pick<Common, 'ignored' | 'journal' | 'onRead' | 'onEnter'> & { enigma: Enigma; open: boolean; onEdit: () => void }

function Case({ enigma: e, open: initial, onEdit, ignored, journal, onRead, onEnter }: CaseProps) {
  const [open, setOpen] = useState(initial)
  return (
    <details className="card enigma" open={open} onToggle={(ev) => ev.target === ev.currentTarget && setOpen(ev.currentTarget.open)}>
      <summary>
        <b>{e.question || 'Sans question'}</b> <span className={`reading enigma-${e.state}`}>{ENIGMA_STATES[e.state]}</span>
      </summary>
      {open && <CaseBody {...{ enigma: e, onEdit, ignored, journal, onRead, onEnter }} />}
    </details>
  )
}

function CaseBody({ enigma: e, onEdit, ignored, journal, onRead, onEnter }: Omit<CaseProps, 'open'>) {
  const db = useDb()
  const persons = useMemo(() => personsOf(db, e), [db, e])
  const readings = journal.filter((r) => r.persons.some((id) => persons.some((p) => p.id === id)))
  const witnesses = useMemo(() => recurringWitnesses(db, persons), [db, persons])
  // Les actes des proches nomment souvent les mêmes parents
  const acts = useMemo(() => {
    const kin = new Set(persons.flatMap((p) => [p, ...closeKin(db, p)]))
    const seen = new Set<string>()
    return [...kin].flatMap((p) => missingActs(db, p, ignored, journal)).filter((a) => !a.closed && !seen.has(a.key) && !!seen.add(a.key))
  }, [db, persons, ignored, journal])
  const loose = e.clues.filter((c) => !c.pro.length && !c.con.length)
  return (
    <>
      <div className="enigma-head small">
        {persons.map((p) => (
          <span key={p.id}>
            <PersonLink p={p} /> <span className="muted">{lifespan(p)}</span>
          </span>
        ))}
        <button className="btn small edit-only" onClick={onEdit}>
          Modifier
        </button>
        <button className="btn small edit-only" onClick={() => onRead({ ...emptyReading(), persons: persons.map((p) => p.id) })}>
          Noter une lecture
        </button>
      </div>
      {e.note && <p className="note">{e.note}</p>}
      {!e.hypotheses.length && <p className="muted small">Aucune hypothèse pour l’instant.</p>}
      {e.hypotheses.map((h) => {
        const p = h.person ? db.persons.get(h.person) : undefined
        return (
          <section key={h.n} className={`hypothesis verdict-${h.verdict}`}>
            <h3>
              {h.text || (p ? fullName(p) : `Hypothèse ${h.n}`)} <span className="reading">{VERDICTS[h.verdict]}</span>
            </h3>
            {p && h.text && (
              <p className="small">
                <PersonLink p={p} /> <span className="muted">{lifespan(p)}</span>
              </p>
            )}
            <div className="clue-columns">
              <Clues title="Pour" list={e.clues.filter((c) => c.pro.includes(h.n))} />
              <Clues title="Contre" list={e.clues.filter((c) => c.con.includes(h.n))} />
            </div>
          </section>
        )
      })}
      {loose.length > 0 && <Clues title="Indices à classer" list={loose} />}
      {readings.length > 0 && (
        <details className="small">
          <summary>Registres déjà lus ({readings.length})</summary>
          <ul>
            {readings.map((r) => (
              <li key={r.id}>
                {[ACT_KINDS[r.kind], r.place && splitPlace(r.place).name, r.from && (r.to && r.to !== r.from ? `${r.from} – ${r.to}` : r.from), r.ref].filter(Boolean).join(' · ')} : {RESULTS[r.result].toLowerCase()}
              </li>
            ))}
          </ul>
        </details>
      )}
      {witnesses.length > 0 && (
        <details className="small">
          <summary>Témoins qui reviennent ({witnesses.length})</summary>
          <p className="muted">Cités dans au moins deux actes de la famille proche : souvent des parents dont le lien reste à trouver.</p>
          <ul>
            {witnesses.map((w) => (
              <li key={w.person?.id ?? w.name}>
                {w.person ? <PersonLink p={w.person} /> : <b>{w.name}</b>} ({w.roles.join(', ')}) : {w.acts.join(' ; ')}
              </li>
            ))}
          </ul>
        </details>
      )}
      {acts.length > 0 && (
        <details className="small">
          <summary>Actes de l’entourage à chercher ({acts.length})</summary>
          {acts.slice(0, 40).map((a) => (
            <ActLine key={a.key} act={a} onRead={onRead} onEnter={onEnter} named />
          ))}
          {acts.length > 40 && (
            <p className="muted">
              Les autres sont dans <a href={href('recherche', 'actes')}>Actes manquants</a>.
            </p>
          )}
        </details>
      )}
    </>
  )
}

function Clues({ title, list }: { title: string; list: EnigmaClue[] }) {
  return (
    <div>
      <h4>
        {title} <span className="count">{list.length}</span>
      </h4>
      <ul className="small">
        {list.map((c, i) => (
          <li key={i}>
            {c.text}
            {c.reference && <span className="muted"> · {c.reference}</span>}
            {isWeb(c.link) && (
              <>
                {' · '}
                <a href={c.link} target="_blank" rel="noreferrer">
                  voir
                </a>
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

function EnigmaDialog({ value, onClose }: { value: Enigma; onClose: () => void }) {
  const db = useDb()
  const editor = useEditor()
  const [e, setE] = useState(value)
  const [error, setError] = useState('')
  const [picking, setPicking] = useState<number>()
  const set = (patch: Partial<Enigma>) => setE((old) => ({ ...old, ...patch }))
  const setHyp = (n: number, patch: Partial<Hypothesis>) => set({ hypotheses: e.hypotheses.map((h) => (h.n === n ? { ...h, ...patch } : h)) })
  const setClue = (i: number, patch: Partial<EnigmaClue>) => set({ clues: e.clues.map((c, k) => (k === i ? { ...c, ...patch } : c)) })
  const nameOf = (h: Hypothesis) => {
    const p = h.person ? db.persons.get(h.person) : undefined
    return h.text.trim() || (p ? fullName(p) : `Hypothèse ${h.n}`)
  }
  const chip = (p: Person | undefined, remove: () => void) => (
    <button type="button" className="btn small" onClick={remove} title="Retirer">
      {p ? fullName(p) : 'Fiche supprimée'} ✕
    </button>
  )

  const save = () => {
    if (!e.question.trim()) return setError('Écrivez la question à résoudre.')
    editor.apply(e.id ? 'Énigme modifiée' : 'Énigme ouverte', (d) =>
      writeEnigma(d, {
        ...e,
        day: emptyReading().day,
        hypotheses: e.hypotheses.filter((h) => h.text.trim() || h.person),
        clues: e.clues.filter((c) => c.text.trim() || c.reference.trim() || c.link.trim()),
      }),
    )
    onClose()
  }
  const remove = () => {
    editor.apply('Énigme supprimée', (d) => deleteEnigma(d, e.id!))
    onClose()
  }
  const stance = (c: EnigmaClue, n: number) => (c.pro.includes(n) ? 'pro' : c.con.includes(n) ? 'con' : '')

  return (
    <Modal
      title={e.id ? 'Modifier l’énigme' : 'Nouvelle énigme'}
      onClose={onClose}
      onSubmit={save}
      wide
      danger={
        e.id && (
          <button type="button" className="btn danger" onClick={remove}>
            Supprimer
          </button>
        )
      }
    >
      <Field label="Question">
        <input value={e.question} onChange={(ev) => set({ question: ev.target.value })} placeholder="ex. Qui est le père de Jean Martin, né vers 1780 ?" />
      </Field>
      <Field label="État">
        <select value={e.state} onChange={(ev) => set({ state: ev.target.value as EnigmaState })}>
          {options(ENIGMA_STATES)}
        </select>
      </Field>
      <div className="field">
        <span className="field-label">Personnes concernées</span>
        <div className="picked">
          {e.persons.map((id) => (
            <span key={id}>{chip(db.persons.get(id), () => set({ persons: e.persons.filter((x) => x !== id) }))}</span>
          ))}
        </div>
        <PersonPicker key={e.persons.length} focus={false} exclude={e.persons} onPick={(p) => set({ persons: [...e.persons, p.id] })} />
      </div>
      <div className="field" role="group" aria-label="Hypothèses">
        <span className="field-label">Hypothèses</span>
        {e.hypotheses.map((h) => (
          <div key={h.n} className="enigma-row">
            <input aria-label="Hypothèse" placeholder="ex. Pierre Martin, meunier à Boën" value={h.text} onChange={(ev) => setHyp(h.n, { text: ev.target.value })} />
            <select aria-label="Avis" value={h.verdict} onChange={(ev) => setHyp(h.n, { verdict: ev.target.value as Verdict })}>
              {options(VERDICTS)}
            </select>
            {h.person ? (
              chip(db.persons.get(h.person), () => setHyp(h.n, { person: undefined }))
            ) : (
              <button type="button" className="linklike small" onClick={() => setPicking(picking === h.n ? undefined : h.n)}>
                relier une fiche
              </button>
            )}
            <button type="button" className="iconbtn" aria-label="Retirer cette hypothèse" title="Retirer" onClick={() => set({ hypotheses: e.hypotheses.filter((x) => x.n !== h.n) })}>
              ✕
            </button>
            {picking === h.n && (
              <PersonPicker
                onPick={(p) => {
                  setHyp(h.n, { person: p.id })
                  setPicking(undefined)
                }}
              />
            )}
          </div>
        ))}
        <button
          type="button"
          className="btn small"
          // Un numéro n'est jamais repris : un indice pourrait encore le citer
          onClick={() => set({ hypotheses: [...e.hypotheses, { n: Math.max(0, ...e.hypotheses.map((h) => h.n), ...e.clues.flatMap((c) => [...c.pro, ...c.con])) + 1, text: '', verdict: 'etude' }] })}
        >
          + Hypothèse
        </button>
      </div>
      <div className="field" role="group" aria-label="Indices">
        <span className="field-label">Indices</span>
        {e.clues.map((c, i) => (
          <div key={i} className="enigma-clue">
            <textarea aria-label="Indice" rows={2} placeholder="Ce que dit le document" value={c.text} onChange={(ev) => setClue(i, { text: ev.target.value })} />
            <div className="grid2">
              <input aria-label="Référence" placeholder="Cote, page, vue…" value={c.reference} onChange={(ev) => setClue(i, { reference: ev.target.value })} />
              <input aria-label="Lien" placeholder="https://…" value={c.link} onChange={(ev) => setClue(i, { link: ev.target.value })} />
            </div>
            {e.hypotheses.map((h) => (
              <div key={h.n} className="enigma-stance small">
                <span>{nameOf(h)}</span>
                <span className="seg">
                  {([['pro', 'Pour'], ['', 'Sans avis'], ['con', 'Contre']] as const).map(([k, label]) => (
                    <button
                      type="button"
                      key={k}
                      className={stance(c, h.n) === k ? 'on' : ''}
                      aria-pressed={stance(c, h.n) === k}
                      onClick={() => {
                        const without = (l: number[]) => l.filter((n) => n !== h.n)
                        setClue(i, { pro: k === 'pro' ? [...without(c.pro), h.n] : without(c.pro), con: k === 'con' ? [...without(c.con), h.n] : without(c.con) })
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </span>
              </div>
            ))}
            <button type="button" className="linklike small" onClick={() => set({ clues: e.clues.filter((_, k) => k !== i) })}>
              retirer cet indice
            </button>
          </div>
        ))}
        <button type="button" className="btn small" onClick={() => set({ clues: [...e.clues, { text: '', reference: '', link: '', pro: [], con: [] }] })}>
          + Indice
        </button>
      </div>
      <Field label="Où en est la recherche">
        <textarea rows={3} value={e.note} onChange={(ev) => set({ note: ev.target.value })} />
      </Field>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </Modal>
  )
}
