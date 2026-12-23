import { GUEST_ROLES, type GuestRole } from './access'
import { refreshCopy } from './copy'
import { frenchError } from './errors'
import { PublicLink } from './LinkUI'
import { useEffect, useState } from 'react'
import { askConfirm } from '../components/dialogs'
import { Field, Modal } from '../components/forms'
import { Menu } from '../components/Menu'
import { href } from '../router'
import { getPref, setPref } from '../storage'
import { useAuth } from './auth'
import { cloudEnabled } from './supabase'
import type { SyncStatus } from './sync'
import { proposalsReady } from './proposals'
import { addMember, changeMember, listMembers, removeMember, type Member } from './trees'

// ——— Connexion ———

// Demande en cours gardée une heure : on peut fermer la fenêtre, lire l'e-mail ailleurs, puis revenir saisir le code
const PENDING_MS = 60 * 60 * 1000

function readPending(): string | null {
  try {
    const p = JSON.parse(getPref('login-pending') ?? 'null') as { email: string; at: number } | null
    return p && Date.now() - p.at < PENDING_MS ? p.email : null
  } catch {
    return null
  }
}

export function LoginDialog({ onClose }: { onClose: () => void }) {
  const { sendMagicLink, verifyCode, linkError, clearLinkError } = useAuth()
  const [pending] = useState(readPending)
  const [email, setEmail] = useState(pending ?? '')
  const [sent, setSent] = useState(!!pending)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  // Le message du lien (expiré, ouvert ailleurs) reste affiché jusqu'à une nouvelle action ou la fermeture
  const close = () => {
    clearLinkError()
    onClose()
  }

  const send = async () => {
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError('Adresse e-mail invalide.')
    clearLinkError()
    setBusy(true)
    setError(undefined)
    try {
      await sendMagicLink(email)
      setPref('login-pending', JSON.stringify({ email: email.trim(), at: Date.now() }))
      setSent(true)
      setCode('')
    } catch (e) {
      setError(frenchError(e))
    } finally {
      setBusy(false)
    }
  }

  const verify = async () => {
    const digits = code.replace(/\D/g, '')
    if (digits.length < 6) return setError('Saisissez le code complet reçu dans l’e-mail.')
    setBusy(true)
    setError(undefined)
    try {
      await verifyCode(email, digits)
      setPref('login-pending', null)
      close()
    } catch (e) {
      setError(frenchError(e))
      setBusy(false)
    }
  }

  const restart = () => {
    setPref('login-pending', null)
    setSent(false)
    setCode('')
    setError(undefined)
  }

  return (
    <Modal
      title="Se connecter"
      onClose={close}
      guard={false}
      onSubmit={busy ? undefined : sent ? verify : send}
      submitLabel={sent ? (busy ? 'Vérification…' : 'Se connecter') : busy ? 'Envoi…' : 'Recevoir l’e-mail'}
    >
      {linkError && <p className="login-notice">⚠ {linkError}</p>}
      {sent ? (
        <div className="login-sent">
          <div className="login-icon">📬</div>
          <p>
            Un e-mail de connexion a été envoyé à <b>{email.trim()}</b>.
          </p>
          <p className="muted small">
            <b>Sur cet appareil</b> : cliquez sur le lien de l’e-mail.
            <br />
            <b>E-mail lu ailleurs</b> (téléphone…) : saisissez ici le code qu’il contient.
          </p>
          <Field label="Code reçu par e-mail">
            <input
              className="otp-input"
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              maxLength={12}
              placeholder="12345678"
              value={code}
              onChange={(e) => {
                setCode(e.target.value.replace(/[^\d ]/g, ''))
                setError(undefined)
              }}
            />
          </Field>
          {error && <p className="error small">{error}</p>}
          <p className="small">
            Pas reçu ? Vérifiez les indésirables, ou{' '}
            <button type="button" className="linklike small" onClick={send} disabled={busy}>
              renvoyer l’e-mail
            </button>{' '}
            ·{' '}
            <button type="button" className="linklike small" onClick={restart}>
              autre adresse
            </button>
          </p>
        </div>
      ) : (
        <>
          <p className="muted small">
            Pas de mot de passe : vous recevez un e-mail avec un lien et un code de connexion. Le compte est créé à la première connexion.
          </p>
          <Field label="Adresse e-mail">
            <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="vous@exemple.fr" />
          </Field>
          {error && <p className="error small">{error}</p>}
        </>
      )}
    </Modal>
  )
}

// ——— Statut de synchronisation et menu du compte (barre du haut) ———

const STATUS: Record<SyncStatus, { icon: string; text: string; title: string }> = {
  local: { icon: '☁', text: 'Sauvegarder en ligne', title: 'Cet arbre n’est enregistré que dans ce navigateur' },
  pending: { icon: '☁', text: 'Modifié…', title: 'Envoi en ligne dans un instant' },
  saving: { icon: '⟳', text: 'Enregistrement…', title: 'Envoi en cours' },
  saved: { icon: '☁', text: 'Enregistré', title: 'Toutes les modifications sont enregistrées dans votre compte' },
  offline: { icon: '⚠', text: 'Hors ligne', title: 'Pas de connexion : les modifications seront envoyées au retour du réseau' },
  error: { icon: '⚠', text: 'Erreur d’envoi', title: 'Nouvel essai automatique dans 30 secondes' },
  conflict: { icon: '⚠', text: 'Conflit', title: 'Cet arbre a été modifié ailleurs (autre appareil ou personne avec qui il est partagé)' },
}

const DRAFT = { icon: '✎', text: 'Brouillon', title: 'Vos modifications sont sur cet appareil : proposez-les pour qu’elles entrent dans l’arbre partagé' }

interface AccountProps {
  status: SyncStatus
  hasTree: boolean
  /** contributeur : ses modifications ne sont pas dans l'arbre en ligne */
  draft?: boolean
  onPublish: () => void
  onConflict: () => void
  onSignOut: () => void
}

export function AccountMenu({ status, hasTree, draft, onPublish, onConflict, onSignOut }: AccountProps) {
  const { user, loading } = useAuth()
  const [login, setLogin] = useState(false)

  if (!cloudEnabled || loading) return null
  if (!user) {
    return (
      <>
        <button className="btn small login-btn" onClick={() => setLogin(true)} title="Retrouver vos arbres sur tous vos appareils">
          Se connecter
        </button>
        {login && <LoginDialog onClose={() => setLogin(false)} />}
      </>
    )
  }

  const st = draft && status === 'saved' ? DRAFT : STATUS[status]
  const action = status === 'local' && hasTree ? onPublish : status === 'conflict' ? onConflict : undefined
  return (
    <div className="account">
      {hasTree && (
        <button className={`sync sync-${status}`} onClick={action} disabled={!action} title={st.title}>
          <span className={status === 'saving' ? 'spin' : ''}>{st.icon}</span> {st.text}
        </button>
      )}
      <Menu button={(user.email ?? '?')[0].toUpperCase()} label={`Compte : ${user.email}`} buttonClass="avatar">
        <div className="account-email">{user.email}</div>
        <a href={href('arbres')}>Mes arbres</a>
        <button onClick={onSignOut}>Se déconnecter</button>
      </Menu>
    </div>
  )
}

// ——— Conflit entre appareils ———

export function ConflictDialog({ onReload, onOverwrite, onClose }: { onReload: () => void; onOverwrite: () => void; onClose: () => void }) {
  return (
    <Modal title="Arbre modifié ailleurs" onClose={onClose}>
      <p>
        Depuis votre dernier enregistrement, cet arbre a été modifié ailleurs (autre ordinateur, téléphone, autre onglet, ou personne avec qui
        il est partagé).
      </p>
      <div className="export-box">
        <button type="button" className="export-choice" onClick={onReload}>
          <b>⬇ Charger la version en ligne</b>
          <span>Elle remplace la version de ce navigateur, avec les modifications faites ici.</span>
        </button>
        <button type="button" className="export-choice" onClick={onOverwrite}>
          <b>⬆ Garder la version de ce navigateur</b>
          <span>Elle remplace la version en ligne, avec les modifications faites ailleurs.</span>
        </button>
      </div>
      <p className="muted small">La version écartée reste sur cet appareil : menu ⋯ → Historique.</p>
    </Modal>
  )
}

// ——— Nom de l'arbre à enregistrer ———

export function PublishDialog({ defaultName, onPublish, onClose }: { defaultName: string; onPublish: (name: string) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(defaultName)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const save = async () => {
    if (!name.trim()) return
    setBusy(true)
    try {
      await onPublish(name.trim())
      onClose()
    } catch (e) {
      setError(frenchError(e))
      setBusy(false)
    }
  }
  return (
    <Modal title="Sauvegarder l’arbre en ligne" onClose={onClose} onSubmit={busy ? undefined : save} submitLabel={busy ? 'Envoi…' : 'Sauvegarder'}>
      <p className="muted small">L’arbre et ses médias seront enregistrés dans votre compte, puis synchronisés automatiquement à chaque modification.</p>
      <Field label="Nom de l’arbre">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="ex. Famille Martin" />
      </Field>
      {error && <p className="error small">{error}</p>}
    </Modal>
  )
}

// ——— Partage d'un arbre avec d'autres comptes ———

interface ShareProps {
  treeId: string
  name: string
  /** l'utilisateur connecté est le propriétaire de l'arbre (lui seul invite et retire) */
  isOwner: boolean
  ownerEmail?: string | null
  /** l'utilisateur a quitté l'arbre partagé */
  onLeft: () => void
  onClose: () => void
}

const day = (iso: string) => new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium' }).format(new Date(iso))

export function ShareDialog({ treeId, name, isOwner, ownerEmail, onLeft, onClose }: ShareProps) {
  const { user } = useAuth()
  const me = user?.email?.toLowerCase()
  const [members, setMembers] = useState<Member[] | null>(null)
  /** base en ligne pas encore mise à jour : seul « peut modifier » existe */
  const [oldBase, setOldBase] = useState(false)
  /** base sans les propositions : le rôle « Peut proposer » n'existe pas encore */
  const [noProposals, setNoProposals] = useState(false)
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<GuestRole>('reader')
  const [canExport, setCanExport] = useState(true)
  const [told, setTold] = useState<{ email: string; text: string }>()
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  const refresh = () =>
    listMembers(treeId)
      .then((r) => {
        setMembers(r.members)
        setOldBase(r.oldBase)
        if (r.oldBase) setRole('editor')
      })
      .catch((e) => setError(frenchError(e)))
  useEffect(() => {
    refresh()
    if (isOwner) proposalsReady(treeId).then((ready) => setNoProposals(!ready), () => undefined)
  }, [treeId]) // eslint-disable-line react-hooks/exhaustive-deps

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

  const invite = () =>
    run(async () => {
      const addr = email.trim().toLowerCase()
      if (!/^\S+@\S+\.\S+$/.test(addr)) throw new Error('Adresse e-mail invalide.')
      if (addr === me) throw new Error('C’est votre propre adresse.')
      await addMember(treeId, addr, role, role === 'editor' || canExport)
      setEmail('')
      setCopied(false)
      setTold({
        email: addr,
        text: `Bonjour,\n\nJe partage avec vous l’arbre généalogique « ${name} ».\nOuvrez ${window.location.origin} et connectez-vous avec l’adresse ${addr} : l’arbre est dans « Mes arbres ».`,
      })
      await refresh()
      if (role === 'restricted') await refreshCopy(treeId)
    })

  const change = (m: Member, c: { role?: GuestRole; can_export?: boolean }) =>
    run(async () => {
      if (c.role && c.role !== 'editor' && m.role !== c.role && (m.role === 'editor' || (m.role === 'contributor' && c.role !== 'contributor') || c.role === 'restricted')) {
        const text = `${GUEST_ROLES[c.role].help}\nCe que cette personne a déjà vu ou téléchargé ne peut pas être repris.`
        if (!(await askConfirm(`${m.email} : passer en « ${GUEST_ROLES[c.role].label} » ?`, { text, confirm: 'Changer le droit' }))) return
      }
      await changeMember(treeId, m.email, c)
      await refresh()
      if (c.role === 'restricted') await refreshCopy(treeId)
    })

  const remove = (m: Member) =>
    run(async () => {
      const text =
        m.role === 'editor'
          ? `« ${name} » restera sur ses appareils, mais ne sera plus synchronisé.`
          : `« ${name} » sera retiré de ses appareils à la prochaine ouverture. Ce qui a déjà été vu ou téléchargé ne peut pas être repris.`
      if (!(await askConfirm(`Retirer l’accès de ${m.email} ?`, { text, confirm: 'Retirer', danger: true }))) return
      await removeMember(treeId, m.email)
      if (told?.email === m.email) setTold(undefined)
      await refresh()
    })

  const mine = members?.find((m) => m.email === me)
  const leave = () =>
    run(async () => {
      if (!user?.email) return
      const text = mine && mine.role !== 'editor' ? 'L’arbre sera aussi retiré de cet appareil.' : 'L’arbre restera sur cet appareil, mais ne recevra plus les modifications.'
      if (!(await askConfirm(`Quitter « ${name} » ?`, { text, confirm: 'Quitter', danger: true }))) return
      await removeMember(treeId, user.email)
      onLeft()
      onClose()
    })

  return (
    <Modal title={`Partager « ${name} »`} onClose={onClose} onSubmit={isOwner && !busy && members && email.trim() ? invite : undefined} submitLabel="Inviter" guard={false}>
      {isOwner && oldBase && (
        <p className="error small">
          Les droits « Lecture seule » et « Restreint » demandent la mise à jour de la base en ligne : exécutez le fichier supabase/schema.sql (voir DEPLOIEMENT.md). En attendant, toute personne
          invitée peut modifier l’arbre.
        </p>
      )}
      {isOwner && !oldBase && noProposals && (
        <p className="muted small">Le droit « Peut proposer » demande de réexécuter le fichier supabase/schema.sql dans Supabase (voir DEPLOIEMENT.md).</p>
      )}
      {told && (
        <div className="share-told">
          <b className="small">{told.email} a maintenant accès à l’arbre.</b>
          <div className="muted small">Généa n’envoie pas d’e-mail : prévenez cette personne, par exemple avec ce message.</div>
          <textarea readOnly rows={6} value={told.text} aria-label="Message à envoyer" onFocus={(e) => e.target.select()} />
          <button
            type="button"
            className="btn small"
            onClick={() =>
              navigator.clipboard.writeText(told.text).then(
                () => setCopied(true),
                () => setError('Copie impossible : sélectionnez le texte du message.'),
              )
            }
          >
            {copied ? '✓ Copié' : 'Copier le message'}
          </button>
        </div>
      )}
      <ul className="share-list">
        <li>
          <span>👑 {isOwner ? `${user?.email} (vous)` : ownerEmail ?? 'Propriétaire'}</span>
          <span className="muted small">propriétaire</span>
        </li>
        {members === null && !error && <li className="muted small">Chargement…</li>}
        {members?.map((m) => (
          <li key={m.email} className="share-member">
            <span className="share-who">
              👤 {m.email === me ? `${m.email} (vous)` : m.email}
              {isOwner && !oldBase && <span className="muted small"> · {m.seen_at ? `vu le ${day(m.seen_at)}` : `invitation du ${day(m.added_at)}, pas encore ouverte`}</span>}
            </span>
            {isOwner ? (
              <span className="share-rights">
                <select
                  aria-label={`Droit de ${m.email}`}
                  title={GUEST_ROLES[m.role].help}
                  value={m.role}
                  disabled={busy || oldBase}
                  onChange={(e) => change(m, { role: e.target.value as GuestRole })}
                >
                  {Object.entries(GUEST_ROLES).map(([k, r]) => (
                    <option key={k} value={k} disabled={k === 'contributor' && noProposals}>
                      {r.label}
                    </option>
                  ))}
                </select>
                {m.role !== 'editor' && (
                  <label className="share-check">
                    <input type="checkbox" checked={m.can_export} disabled={busy} onChange={(e) => change(m, { can_export: e.target.checked })} />
                    export
                  </label>
                )}
                <button type="button" className="linklike small" disabled={busy} onClick={() => remove(m)}>
                  Retirer
                </button>
              </span>
            ) : (
              <span className="muted small">{GUEST_ROLES[m.role].label.toLowerCase()}</span>
            )}
          </li>
        ))}
      </ul>
      {isOwner ? (
        <>
          <Field label="Inviter par adresse e-mail">
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="cousine@exemple.fr" disabled={busy} />
          </Field>
          <fieldset className="share-roles" disabled={busy}>
            <legend>Cette personne pourra</legend>
            {(Object.keys(GUEST_ROLES) as GuestRole[]).map((k) => (
              <label key={k} className="share-role">
                <input type="radio" name="share-role" checked={role === k} disabled={(oldBase && k !== 'editor') || (noProposals && k === 'contributor')} onChange={() => setRole(k)} />
                <span>
                  <b>{GUEST_ROLES[k].label}</b>
                  <span className="muted small">{GUEST_ROLES[k].help}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {role !== 'editor' && (
            <label className="share-check">
              <input type="checkbox" checked={canExport} disabled={busy} onChange={(e) => setCanExport(e.target.checked)} />
              Proposer l’export et l’impression
            </label>
          )}
          <p className="muted small">
            Le droit peut être changé à tout moment. Vous seul invitez, retirez un accès ou supprimez l’arbre. Sans l’export, les boutons sont masqués, mais ce qui s’affiche à l’écran peut toujours être
            copié.
          </p>
          {!oldBase && <PublicLink treeId={treeId} name={name} />}
        </>
      ) : (
        <p className="small">
          <button type="button" className="linklike small" disabled={busy} onClick={leave}>
            Quitter cet arbre partagé
          </button>
        </p>
      )}
      {error && <p className="error small">{error}</p>}
    </Modal>
  )
}
