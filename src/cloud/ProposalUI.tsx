// Propositions : ce que le contributeur envoie, et ce que relit la personne qui valide.

import { useEffect, useMemo, useState } from 'react'
import { useDb } from '../components/common'
import { askConfirm } from '../components/dialogs'
import { Field, Modal } from '../components/forms'
import { applyChanges, describeChange, diffRoots, groupChanges, type Change, type RecordView } from '../gedcom/changes'
import { buildDatabase, type Database } from '../gedcom/model'
import { displayUrl, releaseUrl, servedType } from '../media'
import type { Sent } from './draft'
import { frenchError } from './errors'
import { downloadProposed, pendingProposals, refuseProposal, type Proposal } from './proposals'

const KIND = { ajout: 'Ajout', suppression: 'Suppression', modification: 'Modification' }
const day = (iso: string) => new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso))

/** L'arbre avec les changements, et ces changements décrits par groupes indissociables. */
function useViews(db: Database, changes: Change[], from: 'before' | 'after') {
  return useMemo(() => {
    const other = (c: Change): Change => ({ key: c.key, before: c.after, after: c.before })
    const { roots } = applyChanges(db.roots, from === 'before' ? changes : changes.map(other))
    const there = buildDatabase(structuredClone(roots))
    const [before, after] = from === 'before' ? [db, there] : [there, db]
    return groupChanges(changes).map((list) => ({ list, views: list.map((c) => describeChange(c, before, after)).sort((a, b) => a.title.localeCompare(b.title)) }))
  }, [db, changes, from])
}

function RecordChange({ v, clash, file }: { v: RecordView; clash?: boolean; file?: (path: string) => JSX.Element }) {
  return (
    <div className="proposal-record">
      <div>
        <span className={`reading proposal-${v.kind}`}>{KIND[v.kind]}</span> <b>{v.title}</b>
      </div>
      {clash && <div className="error small">Cette fiche a aussi été modifiée dans l’arbre depuis l’envoi : vérifiez les lignes retirées.</div>}
      {v.gone.map((l, i) => (
        <del key={`-${i}`} className="proposal-line">
          <span className="sr-only">Retiré : </span>
          {l}
        </del>
      ))}
      {v.added.map((l, i) => (
        <ins key={`+${i}`} className="proposal-line">
          <span className="sr-only">Ajouté : </span>
          {l}
        </ins>
      ))}
      {file && v.files.map(file)}
    </div>
  )
}

// ——— Contributeur ———

interface ProposeProps {
  draft: Change[]
  sent?: Sent
  /** le brouillon a changé depuis l'envoi */
  unsent: boolean
  onSend: (message: string) => Promise<void>
  onWithdraw: (discard: boolean) => Promise<void>
  onClose: () => void
}

export function ProposeDialog({ draft, sent, unsent, onSend, onWithdraw, onClose }: ProposeProps) {
  const db = useDb()
  const groups = useViews(db, draft, 'after')
  const waiting = sent?.status === 'pending'
  const [message, setMessage] = useState(waiting ? sent.message : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError(undefined)
    try {
      await fn()
      onClose()
    } catch (e) {
      setError(frenchError(e))
      setBusy(false)
    }
  }
  const discard = async () => {
    const text = `L’arbre revient à la version en ligne.${waiting ? ' Votre proposition en attente est retirée.' : ''} Le brouillon reste dans l’historique de cet appareil.`
    if (await askConfirm('Abandonner vos modifications ?', { text, confirm: 'Abandonner', danger: true })) await run(() => onWithdraw(true))
  }

  const changed = unsent || (waiting && message.trim() !== sent.message)
  return (
    <Modal
      wide
      title="Proposer mes modifications"
      onClose={onClose}
      onSubmit={draft.length && changed && !busy ? () => run(() => onSend(message.trim())) : undefined}
      submitLabel={waiting ? 'Mettre à jour la proposition' : 'Envoyer la proposition'}
      guard={false}
    >
      {waiting && <p className="small">{changed ? 'Votre proposition est en attente de validation. Le brouillon a changé depuis : l’envoyer remplacera la proposition.' : 'Votre proposition est envoyée : elle attend d’être validée.'}</p>}
      {sent && !waiting && (draft.length > 0 || !sent.seen) && (
        <>
          <p className="small">
            {sent.status === 'accepted' ? 'Votre dernière proposition a été acceptée.' : 'Votre dernière proposition n’a pas été retenue.'}
            {draft.length > 0 && ' Ce qui suit est dans votre brouillon, pas dans l’arbre partagé : vous pouvez le corriger et l’envoyer.'}
          </p>
          {sent.answer && <p className="note">{sent.answer}</p>}
        </>
      )}
      <p className="muted small">Vos modifications sont gardées sur cet appareil. Elles n’entrent dans l’arbre partagé qu’une fois validées par son propriétaire ou une personne qui peut modifier.</p>
      {!draft.length && <p>{waiting ? 'Votre brouillon est vide : vous pouvez retirer la proposition envoyée.' : 'Aucune modification pour l’instant.'}</p>}
      {groups.map((g) => (
        <section key={g.list[0].key} className="proposal-group">
          {g.views.map((v) => (
            <RecordChange key={v.key} v={v} />
          ))}
        </section>
      ))}
      {draft.length > 0 && (
        <Field label="Message (facultatif)" hint="D’où viennent ces informations ? Un acte, un témoignage…">
          <textarea rows={3} maxLength={2000} value={message} onChange={(e) => setMessage(e.target.value)} disabled={busy} />
        </Field>
      )}
      <p className="small proposal-tools">
        {waiting && (
          <button type="button" className="linklike small" disabled={busy} onClick={() => run(() => onWithdraw(false))}>
            Retirer la proposition
          </button>
        )}
        {draft.length > 0 && (
          <button type="button" className="linklike small" disabled={busy} onClick={discard}>
            Abandonner mes modifications
          </button>
        )}
      </p>
      {error && <p className="error small">{error}</p>}
    </Modal>
  )
}

// ——— Validation ———

/** Document proposé, chargé à la demande. */
function ProposedFile({ path, load }: { path: string; load: () => Promise<Blob | undefined> }) {
  const [url, setUrl] = useState<string | null>()
  const [busy, setBusy] = useState(false)
  useEffect(() => () => (url ? releaseUrl(url) : undefined), [url])
  const name = path.split('/').pop()
  const show = async () => {
    setBusy(true)
    const blob = await load().catch(() => undefined)
    setUrl(blob ? await displayUrl(blob, path) : null)
    setBusy(false)
  }
  if (url === null) return <div className="error small">Document introuvable : {name}</div>
  if (!url)
    return (
      <button type="button" className="btn small" disabled={busy} onClick={show}>
        {busy ? 'Chargement…' : `Voir le document ${name}`}
      </button>
    )
  return servedType(url)?.startsWith('image/') ? (
    <img className="proposal-image" src={url} alt={name} />
  ) : (
    <a className="btn small" href={url} target="_blank" rel="noreferrer" download={name}>
      Ouvrir {name}
    </a>
  )
}

interface ReviewProps {
  treeId: string
  ownerId: string
  onAccept: (p: Proposal, chosen: Change[], left: Set<string>, answer: string) => Promise<string[]>
  /** une proposition a été traitée */
  onDone: (text: string, missing?: string[]) => void
  onClose: () => void
}

export function ReviewDialog({ treeId, ownerId, onAccept, onDone, onClose }: ReviewProps) {
  const [list, setList] = useState<Proposal[] | null>(null)
  const [error, setError] = useState<string>()
  const refresh = () =>
    pendingProposals(treeId).then(
      (l) => (setList(l), l.length),
      (e) => (setError(frenchError(e)), 0),
    )
  useEffect(() => {
    refresh()
  }, [treeId]) // eslint-disable-line react-hooks/exhaustive-deps

  const done = async (text: string, missing?: string[]) => {
    onDone(text, missing)
    if (!(await refresh())) onClose()
  }
  return (
    <Modal wide title="Propositions à valider" onClose={onClose}>
      {error && <p className="error small">{error}</p>}
      {!list && !error && <p className="muted small">Chargement…</p>}
      {list?.length === 0 && <p>Aucune proposition en attente.</p>}
      {list?.map((p) => (
        <Review key={`${p.id}:${p.revision}`} proposal={p} onAccept={onAccept} onDone={done} load={(f) => downloadProposed(ownerId, treeId, p.author, f)} onStale={refresh} />
      ))}
    </Modal>
  )
}

function Review({ proposal: p, load, onAccept, onDone, onStale }: Pick<ReviewProps, 'onAccept' | 'onDone'> & { proposal: Proposal; load: (path: string) => Promise<Blob | undefined>; onStale: () => void }) {
  const db = useDb()
  // Ce qui changerait vraiment dans l'arbre d'aujourd'hui, et non ce que l'auteur dit avoir changé
  const { changes, clashes } = useMemo(() => {
    const r = applyChanges(db.roots, p.changes)
    return { changes: diffRoots(db.roots, r.roots), clashes: r.clashes }
  }, [db, p])
  const groups = useViews(db, changes, 'before')
  const [off, setOff] = useState<Set<string>>(new Set())
  const [answer, setAnswer] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  const chosen = groups.filter((g) => !off.has(g.list[0].key))
  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError(undefined)
    try {
      await fn()
    } catch (e) {
      setError(frenchError(e))
    } finally {
      setBusy(false)
    }
  }
  const accept = () =>
    run(async () => {
      const left = new Set(groups.filter((g) => off.has(g.list[0].key)).flatMap((g) => g.list.map((c) => c.key)))
      const missing = await onAccept(p, chosen.flatMap((g) => g.list), left, answer.trim())
      onDone(left.size ? 'Proposition acceptée en partie' : 'Proposition acceptée', missing)
    })
  const refuse = () =>
    run(async () => {
      const text = answer.trim() ? 'L’auteur verra votre réponse.' : 'Vous n’avez pas écrit de réponse : l’auteur saura seulement que sa proposition n’est pas retenue.'
      if (!(await askConfirm('Refuser cette proposition ?', { text, confirm: 'Refuser', danger: true }))) return
      if (!(await refuseProposal(p, answer.trim()))) {
        onStale()
        throw new Error('Cette proposition a changé ou a été retirée entre-temps.')
      }
      onDone('Proposition refusée')
    })

  return (
    <section className="proposal">
      <h3>
        {p.author_email ?? 'Contributeur'} <span className="muted small">· {day(p.created_at)}</span>
      </h3>
      {p.message && <p className="note">{p.message}</p>}
      {!groups.length && <p className="muted small">L’arbre contient déjà ces modifications.</p>}
      {groups.map((g) => {
        const id = g.list[0].key
        return (
          <div key={id} className={`proposal-group ${off.has(id) ? 'off' : ''}`}>
            <label className="share-check">
              <input
                type="checkbox"
                checked={!off.has(id)}
                disabled={busy}
                onChange={(e) => {
                  const next = new Set(off)
                  if (e.target.checked) next.delete(id)
                  else next.add(id)
                  setOff(next)
                }}
              />
              Retenir {g.list.length > 1 ? `ces ${g.list.length} fiches liées` : 'cette modification'}
            </label>
            {g.views.map((v) => (
              <RecordChange key={v.key} v={v} clash={clashes.has(v.key)} file={(f) => (/^https?:/i.test(f) ? <div key={f} className="small">{f}</div> : <ProposedFile key={f} path={f} load={() => load(f)} />)} />
            ))}
          </div>
        )
      })}
      <Field label="Réponse à l’auteur (facultatif)">
        <textarea rows={2} maxLength={2000} value={answer} onChange={(e) => setAnswer(e.target.value)} disabled={busy} />
      </Field>
      {error && <p className="error small">{error}</p>}
      <div className="proposal-buttons">
        <button type="button" className="btn primary" disabled={busy || (groups.length > 0 && !chosen.length)} onClick={accept}>
          {!groups.length ? 'Classer comme acceptée' : chosen.length < groups.length ? `Accepter la sélection (${chosen.length} sur ${groups.length})` : 'Tout accepter'}
        </button>
        <button type="button" className="btn danger" disabled={busy} onClick={refuse}>
          Refuser
        </button>
      </div>
    </section>
  )
}

export const ANSWER = 'Voir la réponse'

/** Bouton du contributeur : « Proposer (3) », « Proposition envoyée »… */
export function proposeLabel(draft: Change[], sent: Sent | undefined, unsent: boolean): string | undefined {
  const n = groupChanges(draft).length
  if (sent?.status === 'pending') return unsent ? `Proposer à nouveau (${n})` : 'Proposition envoyée'
  if (sent && !sent.seen) return ANSWER
  return n ? `Proposer (${n})` : undefined
}
