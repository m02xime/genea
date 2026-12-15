import { useEffect, useRef, useState } from 'react'
import { Field, Modal } from '../components/forms'
import { href } from '../router'
import { getPref, setPref } from '../storage'
import { useAuth } from './auth'
import { cloudEnabled } from './supabase'
import type { SyncStatus } from './sync'
import { addMember, listMembers, removeMember, type Member } from './trees'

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
      setError(e instanceof Error ? e.message : String(e))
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
      setError(e instanceof Error ? e.message : String(e))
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

interface AccountProps {
  status: SyncStatus
  hasTree: boolean
  onPublish: () => void
  onConflict: () => void
  onSignOut: () => void
}

export function AccountMenu({ status, hasTree, onPublish, onConflict, onSignOut }: AccountProps) {
  const { user, loading } = useAuth()
  const [login, setLogin] = useState(false)
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false)
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [open])

  if (!cloudEnabled || loading) return null
  if (!user) {
    return (
      <>
        <button className="btn small" onClick={() => setLogin(true)} title="Retrouver vos arbres sur tous vos appareils">
          👤 Se connecter
        </button>
        {login && <LoginDialog onClose={() => setLogin(false)} />}
      </>
    )
  }

  const st = STATUS[status]
  const action = status === 'local' && hasTree ? onPublish : status === 'conflict' ? onConflict : undefined
  return (
    <div className="account" ref={box}>
      {hasTree && (
        <button className={`sync sync-${status}`} onClick={action} disabled={!action} title={st.title}>
          <span className={status === 'saving' ? 'spin' : ''}>{st.icon}</span> {st.text}
        </button>
      )}
      <button className="avatar" onClick={() => setOpen(!open)} title={user.email}>
        {(user.email ?? '?')[0].toUpperCase()}
      </button>
      {open && (
        <div className="account-menu">
          <div className="account-email">{user.email}</div>
          <a href={href('arbres')} onClick={() => setOpen(false)}>
            🗂 Mes arbres
          </a>
          <button onClick={() => (setOpen(false), onSignOut())}>↪ Se déconnecter</button>
        </div>
      )}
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
          <span>Les modifications faites ici depuis le dernier enregistrement seront perdues.</span>
        </button>
        <button type="button" className="export-choice" onClick={onOverwrite}>
          <b>⬆ Garder la version de ce navigateur</b>
          <span>Elle remplace la version en ligne ; les modifications faites ailleurs seront perdues.</span>
        </button>
      </div>
      <p className="muted small">En cas de doute, exportez d’abord un .ged de sécurité (💾 Exporter).</p>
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
      setError(e instanceof Error ? e.message : String(e))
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

export function ShareDialog({ treeId, name, isOwner, ownerEmail, onLeft, onClose }: ShareProps) {
  const { user } = useAuth()
  const [members, setMembers] = useState<Member[] | null>(null)
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  const refresh = () =>
    listMembers(treeId)
      .then(setMembers)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
  useEffect(() => {
    refresh()
  }, [treeId]) // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError(undefined)
    try {
      await fn()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const invite = () =>
    run(async () => {
      const addr = email.trim().toLowerCase()
      if (!/^\S+@\S+\.\S+$/.test(addr)) throw new Error('Adresse e-mail invalide.')
      if (addr === user?.email?.toLowerCase()) throw new Error('C’est votre propre adresse.')
      await addMember(treeId, addr)
      setEmail('')
      await refresh()
    })

  const remove = (m: Member) =>
    run(async () => {
      if (!window.confirm(`Retirer l’accès de ${m.email} à « ${name} » ?\nL’arbre restera sur ses appareils, mais ne sera plus synchronisé.`)) return
      await removeMember(treeId, m.email)
      await refresh()
    })

  const leave = () =>
    run(async () => {
      if (!user?.email) return
      if (!window.confirm(`Quitter l’arbre partagé « ${name} » ?\nIl restera sur cet appareil, mais ne recevra plus les modifications.`)) return
      await removeMember(treeId, user.email)
      onLeft()
      onClose()
    })

  return (
    <Modal title={`Partager « ${name} »`} onClose={onClose} onSubmit={isOwner && !busy && email.trim() ? invite : undefined} submitLabel="Inviter">
      <p className="muted small">
        Les personnes invitées retrouvent l’arbre dans « 🗂 Mes arbres » en se connectant avec leur adresse (le compte est créé à la première
        connexion). Elles peuvent le consulter et le modifier, ainsi que ses médias ; chacun voit les modifications des autres en quelques
        secondes. Seul le propriétaire peut inviter, retirer un accès ou supprimer l’arbre.
      </p>
      <ul className="share-list">
        <li>
          <span>👑 {isOwner ? `${user?.email} (vous)` : ownerEmail ?? 'Propriétaire'}</span>
          <span className="muted small">propriétaire</span>
        </li>
        {members === null && !error && <li className="muted small">Chargement…</li>}
        {members?.map((m) => (
          <li key={m.email}>
            <span>👤 {m.email === user?.email?.toLowerCase() ? `${m.email} (vous)` : m.email}</span>
            {isOwner ? (
              <button type="button" className="linklike small" disabled={busy} onClick={() => remove(m)}>
                Retirer
              </button>
            ) : (
              <span className="muted small">peut modifier</span>
            )}
          </li>
        ))}
      </ul>
      {isOwner ? (
        <Field label="Inviter par adresse e-mail">
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="cousine@exemple.fr" disabled={busy} />
        </Field>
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
