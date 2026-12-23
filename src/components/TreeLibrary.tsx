// Bibliothèque d'arbres : ceux de cet appareil et ceux du compte en ligne, réunis dans une seule liste.

import { canWrite, GUEST_ROLES, type Role } from '../cloud/access'
import { frenchError } from '../cloud/errors'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { NewPersonInput } from '../gedcom/edit'
import type { Sex } from '../gedcom/model'
import { useAuth } from '../cloud/auth'
import { readBinding } from '../cloud/sync'
import { ShareDialog } from '../cloud/CloudUI'
import { deleteTree as deleteCloudTree, listTrees, removeMember, renameTree as renameCloudTree, type TreeSummary } from '../cloud/trees'
import type { TreeInfo } from '../storage'
import { askConfirm, askText } from './dialogs'
import { Field, Modal } from './forms'
import { Icon } from './Icon'
import { Menu } from './Menu'

export interface LibraryActions {
  openLocal: (localId: string) => Promise<void>
  openCloud: (cloudId: string) => Promise<void>
  addFile: (file: File) => Promise<void>
  newTree: (first: NewPersonInput) => Promise<void>
  renameLocal: (localId: string, name: string) => Promise<void>
  /** retire l'arbre de cet appareil (il reste dans le compte s'il y est) */
  removeLocal: (localId: string) => Promise<void>
  /** l'arbre du compte a été supprimé : délier la copie locale éventuelle */
  cloudDeleted: (cloudId: string) => void
}

interface Entry {
  key: string
  name: string
  persons: number
  updated: number
  localId?: string
  cloudId?: string
  /** arbre du compte (chargé) : propriétaire et adresse du propriétaire */
  cloud?: TreeSummary
  /** droit sur l'arbre du compte */
  role?: Role
  /** ouvert par un lien public */
  link?: boolean
}

const when = (t: number) => new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(t))

// ——— Ajout ———

function AddTreeButtons({ actions }: { actions: LibraryActions }) {
  const input = useRef<HTMLInputElement>(null)
  const [creating, setCreating] = useState(false)
  return (
    <div className="tree-add">
      <button className="btn primary" onClick={() => input.current?.click()}>
        ＋ Ajouter un arbre (.ged / .zip / .gdz)
      </button>
      <button className="btn" onClick={() => setCreating(true)}>
        ＋ Nouvel arbre vide
      </button>
      <input
        ref={input}
        type="file"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) actions.addFile(f)
        }}
      />
      {creating && <NewTreeDialog onCreate={actions.newTree} onClose={() => setCreating(false)} />}
    </div>
  )
}

export function NewTreeDialog({ onCreate, onClose }: { onCreate: (first: NewPersonInput) => Promise<void>; onClose: () => void }) {
  const [given, setGiven] = useState('')
  const [surname, setSurname] = useState('')
  const [sex, setSex] = useState<Sex>('U')
  const [birthDate, setBirthDate] = useState('')
  const [birthPlace, setBirthPlace] = useState('')
  const create = async () => {
    if (!given.trim() && !surname.trim()) return
    await onCreate({ given, surname, sex, birthDate, birthPlace })
    onClose()
  }
  return (
    <Modal title="Nouvel arbre" onClose={onClose} onSubmit={create} submitLabel="Créer l’arbre">
      <p className="muted small">Saisissez la première personne de l’arbre (vous-même, en général). L’arbre portera son nom.</p>
      <div className="grid2">
        <Field label="Prénom(s)">
          <input value={given} onChange={(e) => setGiven(e.target.value)} />
        </Field>
        <Field label="Nom">
          <input value={surname} onChange={(e) => setSurname(e.target.value.toUpperCase())} />
        </Field>
      </div>
      <Field label="Sexe">
        <select value={sex} onChange={(e) => setSex(e.target.value as Sex)}>
          <option value="U">Inconnu</option>
          <option value="M">Homme</option>
          <option value="F">Femme</option>
        </select>
      </Field>
      <div className="grid2">
        <Field label="Date de naissance">
          <input value={birthDate} onChange={(e) => setBirthDate(e.target.value)} placeholder="ex. 12/03/1985" />
        </Field>
        <Field label="Lieu de naissance">
          <input value={birthPlace} onChange={(e) => setBirthPlace(e.target.value)} />
        </Field>
      </div>
    </Modal>
  )
}

// ——— Liste ———

interface Props {
  local: TreeInfo[]
  currentLocalId?: string
  actions: LibraryActions
}

export function TreeLibrary({ local, currentLocalId, actions }: Props) {
  const { user } = useAuth()
  const [cloud, setCloud] = useState<TreeSummary[] | null>(null)
  const [cloudError, setCloudError] = useState<string>()
  const [busy, setBusy] = useState<string>()
  const [share, setShare] = useState<Entry>()
  /** arbre partagé par un autre compte */
  const sharedWithMe = (e: Entry) => !!user && !!e.cloud && e.cloud.owner !== user.id

  const refreshCloud = () =>
    listTrees()
      .then((l) => (setCloud(l), setCloudError(undefined)))
      .catch((e) => setCloudError(frenchError(e)))
  useEffect(() => {
    if (user) refreshCloud()
    else setCloud(null)
  }, [user?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const entries = useMemo(() => {
    const out: Entry[] = []
    const matched = new Set<string>()
    for (const t of local) {
      const binding = readBinding(t.id)
      // Ouvert par un lien public : c'est l'arbre d'un autre, pas celui du compte
      const cloudId = binding?.link ? undefined : binding?.treeId
      const c = cloudId ? cloud?.find((x) => x.id === cloudId) : undefined
      if (c) matched.add(c.id)
      out.push({
        key: t.id,
        name: t.name,
        persons: Math.max(t.persons, c?.person_count ?? 0),
        updated: Math.max(t.savedAt, c ? Date.parse(c.updated_at) : 0),
        localId: t.id,
        // lié mais absent de la liste du compte (pas encore chargée, ou supprimé) : on garde l'information
        cloudId: c?.id ?? (cloud === null ? cloudId : undefined),
        cloud: c,
        role: c?.role ?? binding?.role,
        link: !!binding?.link,
      })
    }
    for (const c of cloud ?? []) {
      if (!matched.has(c.id)) out.push({ key: c.id, name: c.name, persons: c.person_count, updated: Date.parse(c.updated_at), cloudId: c.id, cloud: c, role: c.role })
    }
    return out.sort((a, b) => b.updated - a.updated)
  }, [local, cloud])

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key)
    try {
      await fn()
    } catch (e) {
      setCloudError(frenchError(e))
    } finally {
      setBusy(undefined)
    }
  }

  const open = (e: Entry) => run(e.key, () => (e.localId ? actions.openLocal(e.localId) : actions.openCloud(e.cloudId!)))

  const rename = (e: Entry) =>
    run(e.key, async () => {
      const name = await askText('Renommer l’arbre', e.name, 'Renommer')
      if (!name || name === e.name) return
      if (e.localId) await actions.renameLocal(e.localId, name)
      else if (e.cloudId) await renameCloudTree(e.cloudId, name)
      if (user && e.cloudId) await refreshCloud()
    })

  const removeLocal = (e: Entry) =>
    run(e.key, async () => {
      const warn = e.link
        ? 'Vous pourrez le rouvrir avec son lien.'
        : e.cloudId
        ? 'Il restera dans votre compte en ligne.'
        : 'Il n’est pas sauvegardé en ligne : ses données et médias seront définitivement perdus (exportez-le d’abord si besoin).'
      if (!(await askConfirm(`Retirer « ${e.name} » de cet appareil ?`, { text: warn, confirm: 'Retirer', danger: true }))) return
      await actions.removeLocal(e.localId!)
    })

  const removeCloud = (e: Entry) =>
    run(e.key, async () => {
      if (!user || !e.cloudId) return
      const also = e.localId ? '\nLa copie de cet appareil sera conservée, mais ne sera plus synchronisée.' : ''
      const text = `L’arbre et ses médias en ligne seront supprimés, y compris pour les personnes avec qui il est partagé. Cette action est irréversible.${also}`
      if (!(await askConfirm(`Supprimer « ${e.name} » de votre compte ?`, { text, confirm: 'Supprimer définitivement', danger: true }))) return
      await deleteCloudTree(user.id, e.cloudId)
      actions.cloudDeleted(e.cloudId)
      await refreshCloud()
    })

  const leave = (e: Entry) =>
    run(e.key, async () => {
      if (!user?.email || !e.cloudId) return
      const also = !e.localId ? '' : !canWrite(e) ? '\nLa copie de cet appareil sera retirée aussi.' : '\nLa copie de cet appareil sera conservée, mais ne recevra plus les modifications.'
      if (!(await askConfirm(`Quitter « ${e.name} » ?`, { text: `Vous n’aurez plus accès à cet arbre partagé en ligne.${also}`, confirm: 'Quitter', danger: true }))) return
      await removeMember(e.cloudId, user.email)
      actions.cloudDeleted(e.cloudId)
      await refreshCloud()
    })

  return (
    <div className="library">
      {cloudError && <p className="error small">Compte en ligne : {cloudError}</p>}
      {user && cloud === null && !cloudError && <p className="muted small">Chargement de vos arbres en ligne…</p>}
      {!entries.length && <p className="muted small">Aucun arbre pour l’instant : ajoutez un fichier ou créez un arbre.</p>}
      <ul className="trees">
        {entries.map((e) => {
          const current = !!e.localId && e.localId === currentLocalId
          return (
            <li key={e.key} className={current ? 'current' : ''}>
              <button className="tree-open" disabled={!!busy} onClick={() => open(e)}>
                <span className="tree-name">🌳 {e.name}</span>
                <span className="muted small">
                  {e.persons.toLocaleString('fr-FR')} personne{e.persons > 1 ? 's' : ''} · modifié le {when(e.updated)}
                </span>
                <span className="tree-badges">
                  {e.localId && <span className="tree-badge" title="Disponible sur cet appareil, même hors connexion">💻 cet appareil</span>}
                  {e.cloudId && <span className="tree-badge" title="Enregistré dans votre compte">☁ en ligne</span>}
                  {sharedWithMe(e) && (
                    <span className="tree-badge" title="Arbre d’un autre compte, partagé avec vous">
                      👥 partagé par {e.cloud!.owner_email ?? 'un autre compte'}
                    </span>
                  )}
                  {e.link && <span className="tree-badge" title="Arbre d’une autre personne, en lecture seule">🔗 lien public</span>}
                  {e.role && e.role !== 'owner' && !e.link && (
                    <span className="tree-badge" title={GUEST_ROLES[e.role].help}>
                      {GUEST_ROLES[e.role].label}
                    </span>
                  )}
                  {!!e.cloud?.proposals && <span className="tree-badge on">{e.cloud.proposals} proposition{e.cloud.proposals > 1 ? 's' : ''} à valider</span>}
                  {current && <span className="tree-badge on">ouvert</span>}
                  {busy === e.key && <span className="tree-badge">…</span>}
                </span>
              </button>
              {e.cloud && user && (
                <button className="iconbtn" title="Partager avec d’autres comptes" disabled={!!busy} onClick={() => setShare(e)}>
                  👥
                </button>
              )}
              {canWrite(e) && (
                <button className="iconbtn" title="Renommer" aria-label={`Renommer « ${e.name} »`} disabled={!!busy} onClick={() => rename(e)}>
                  <Icon name="edit" />
                </button>
              )}
              <Menu button={<Icon name="trash" />} label={`Supprimer « ${e.name} »…`} disabled={!!busy}>
                {e.localId && <button onClick={() => removeLocal(e)}>Retirer de cet appareil</button>}
                {e.cloudId && user && !sharedWithMe(e) && <button onClick={() => removeCloud(e)}>Supprimer du compte</button>}
                {sharedWithMe(e) && <button onClick={() => leave(e)}>Quitter l’arbre partagé</button>}
              </Menu>
            </li>
          )
        })}
      </ul>
      <AddTreeButtons actions={actions} />
      {share?.cloud && user && (
        <ShareDialog
          treeId={share.cloud.id}
          name={share.name}
          isOwner={share.cloud.owner === user.id}
          ownerEmail={share.cloud.owner_email}
          onLeft={() => {
            actions.cloudDeleted(share.cloud!.id)
            refreshCloud()
          }}
          onClose={() => setShare(undefined)}
        />
      )}
    </div>
  )
}
