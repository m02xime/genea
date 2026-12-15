// Bibliothèque d'arbres : ceux de cet appareil et ceux du compte en ligne, réunis dans une seule liste.

import { useEffect, useMemo, useRef, useState } from 'react'
import type { NewPersonInput } from '../gedcom/edit'
import type { Sex } from '../gedcom/model'
import { useAuth } from '../cloud/auth'
import { readBinding } from '../cloud/sync'
import { ShareDialog } from '../cloud/CloudUI'
import { deleteTree as deleteCloudTree, listTrees, removeMember, renameTree as renameCloudTree, type TreeSummary } from '../cloud/trees'
import type { TreeInfo } from '../storage'
import { Field, Modal } from './forms'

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
}

const when = (t: number) => new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(t))

// ——— Ajout ———

export function AddTreeButtons({ actions, compact }: { actions: LibraryActions; compact?: boolean }) {
  const input = useRef<HTMLInputElement>(null)
  const [creating, setCreating] = useState(false)
  return (
    <div className="tree-add">
      <button className={`btn ${compact ? 'small' : 'primary'}`} onClick={() => input.current?.click()}>
        ＋ Ajouter un arbre (.ged / .zip)
      </button>
      <button className={`btn ${compact ? 'small' : ''}`} onClick={() => setCreating(true)}>
        ＋ Nouvel arbre vide
      </button>
      <input
        ref={input}
        type="file"
        accept=".ged,.gedcom,.zip,text/plain,application/zip"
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
  const [menu, setMenu] = useState<string>()
  const [share, setShare] = useState<Entry>()
  /** arbre partagé par un autre compte */
  const sharedWithMe = (e: Entry) => !!user && !!e.cloud && e.cloud.owner !== user.id

  const refreshCloud = () =>
    listTrees()
      .then((l) => (setCloud(l), setCloudError(undefined)))
      .catch((e) => setCloudError(e instanceof Error ? e.message : String(e)))
  useEffect(() => {
    if (user) refreshCloud()
    else setCloud(null)
  }, [user?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const entries = useMemo(() => {
    const out: Entry[] = []
    const matched = new Set<string>()
    for (const t of local) {
      const cloudId = readBinding(t.id)?.treeId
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
      })
    }
    for (const c of cloud ?? []) {
      if (!matched.has(c.id)) out.push({ key: c.id, name: c.name, persons: c.person_count, updated: Date.parse(c.updated_at), cloudId: c.id, cloud: c })
    }
    return out.sort((a, b) => b.updated - a.updated)
  }, [local, cloud])

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key)
    setMenu(undefined)
    try {
      await fn()
    } catch (e) {
      setCloudError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(undefined)
    }
  }

  const open = (e: Entry) => run(e.key, () => (e.localId ? actions.openLocal(e.localId) : actions.openCloud(e.cloudId!)))

  const rename = (e: Entry) =>
    run(e.key, async () => {
      const name = window.prompt('Nouveau nom de l’arbre', e.name)?.trim()
      if (!name || name === e.name) return
      if (e.localId) await actions.renameLocal(e.localId, name)
      else if (e.cloudId) await renameCloudTree(e.cloudId, name)
      if (user && e.cloudId) await refreshCloud()
    })

  const removeLocal = (e: Entry) =>
    run(e.key, async () => {
      const warn = e.cloudId
        ? 'Il restera dans votre compte en ligne.'
        : 'Il n’est pas sauvegardé en ligne : ses données et médias seront définitivement perdus (exportez-le d’abord si besoin).'
      if (!window.confirm(`Retirer « ${e.name} » de cet appareil ?\n${warn}`)) return
      await actions.removeLocal(e.localId!)
    })

  const removeCloud = (e: Entry) =>
    run(e.key, async () => {
      if (!user || !e.cloudId) return
      const also = e.localId ? '\nLa copie de cet appareil sera conservée, mais ne sera plus synchronisée.' : ''
      if (
        !window.confirm(
          `Supprimer définitivement « ${e.name} » de votre compte, avec ses médias en ligne ?${also}\n` +
            'Les personnes avec qui il est partagé le perdront aussi.\nCette action est irréversible.',
        )
      )
        return
      await deleteCloudTree(user.id, e.cloudId)
      actions.cloudDeleted(e.cloudId)
      await refreshCloud()
    })

  const leave = (e: Entry) =>
    run(e.key, async () => {
      if (!user?.email || !e.cloudId) return
      const also = e.localId ? '\nLa copie de cet appareil sera conservée, mais ne recevra plus les modifications.' : ''
      if (!window.confirm(`Quitter l’arbre partagé « ${e.name} » ?${also}`)) return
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
                    <span className="tree-badge" title="Arbre d’un autre compte, partagé avec vous : vous pouvez le modifier">
                      👥 partagé par {e.cloud!.owner_email ?? 'un autre compte'}
                    </span>
                  )}
                  {current && <span className="tree-badge on">ouvert</span>}
                  {busy === e.key && <span className="tree-badge">…</span>}
                </span>
              </button>
              {e.cloud && user && (
                <button className="iconbtn" title="Partager avec d’autres comptes" disabled={!!busy} onClick={() => setShare(e)}>
                  👥
                </button>
              )}
              <button className="iconbtn" title="Renommer" disabled={!!busy} onClick={() => rename(e)}>
                ✎
              </button>
              <div className="tree-more">
                <button className="iconbtn" title="Supprimer…" disabled={!!busy} onClick={() => setMenu(menu === e.key ? undefined : e.key)}>
                  🗑
                </button>
                {menu === e.key && (
                  <div className="account-menu" onMouseLeave={() => setMenu(undefined)}>
                    {e.localId && <button onClick={() => removeLocal(e)}>💻 Retirer de cet appareil</button>}
                    {e.cloudId && user && !sharedWithMe(e) && <button onClick={() => removeCloud(e)}>☁ Supprimer du compte</button>}
                    {sharedWithMe(e) && <button onClick={() => leave(e)}>👥 Quitter l’arbre partagé</button>}
                  </div>
                )}
              </div>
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
