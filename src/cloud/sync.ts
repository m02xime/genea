// Synchronisation de l'arbre ouvert avec son exemplaire en ligne.
// - Chaque arbre de la bibliothèque locale peut être lié à un arbre du compte (préférence « cloud:<id local> »).
// - Chaque modification est envoyée ~1,5 s après la dernière action ; un envoi en attente est terminé si l'on change d'arbre.
// - Le numéro de version détecte une modification faite entre-temps ailleurs (autre appareil, ou personne avec qui l'arbre
//   est partagé) : rien n'est écrasé sans accord.
// - Tant que l'arbre est ouvert, la version en ligne est relue régulièrement : les modifications faites ailleurs apparaissent
//   d'elles-mêmes quand il n'y a rien en attente d'envoi ici.
// - Les médias suivent : envoyés à l'ajout, téléchargés à la demande.

import { canWrite, isContributor, isReadOnly, type Access, type Role } from './access'
import { sendCopy } from './copy'
import { rebaseDraft, type Sent } from './draft'
import { linkMedia, openLink, type LinkedTree } from './link'
import { frenchError } from './errors'
import { acceptProposal, downloadProposed, myProposal, proposalChanges, sendProposal, uploadProposed, withdrawProposal, type Proposal } from './proposals'
import type { User } from '@supabase/supabase-js'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { applyChanges, diffRoots, type Change } from '../gedcom/changes'
import { scatterIds } from '../gedcom/edit'
import { mediaFiles, parseGedcom, type Database } from '../gedcom/model'
import { parseLines, serializeAll, type GNode } from '../gedcom/parse'
import { isRemote, mediaBlob, setRemoteMedia } from '../media'
import { addVersion, forgetPast, getBase, getPref, putBase, setPref } from '../storage'
import { ConflictError, createTree, downloadMedia, getTree, getTreeState, listRemoteMedia, saveTree, uploadMedia, type TreeRecord, type TreeSummary } from './trees'

export type SyncStatus = 'local' | 'pending' | 'saving' | 'saved' | 'offline' | 'conflict' | 'error'

export interface Binding extends Access {
  /** identifiant de l'arbre dans le compte */
  treeId: string
  /** compte propriétaire de l'arbre (absent des liens créés avant le partage : c'est alors l'utilisateur) */
  ownerId?: string
  ownerEmail?: string | null
  name: string
  version: number
  /** empreinte du dernier texte envoyé : savoir au démarrage s'il reste des modifications non synchronisées */
  syncedHash: string
  /** contributeur : dernière proposition envoyée */
  sent?: Sent
  /** arbre d'un autre, ouvert par un lien public (son jeton) : sans rapport avec le compte connecté */
  link?: string
}

const SAVE_DELAY = 1500
const RETRY_DELAY = 30000
/** relecture de la version en ligne, tant que la page est visible */
const POLL_DELAY = 20000

/** Lien vers un arbre du compte dont on vient de recevoir ou d'envoyer ce texte. */
export const bindingOf = (t: Omit<TreeRecord, 'gedcom'>, text: string): Binding => ({
  treeId: t.id, ownerId: t.owner, ownerEmail: t.owner_email, name: t.name, version: t.version, syncedHash: hashText(text), role: t.role, canExport: t.can_export,
})

export const linkBinding = (token: string, t: LinkedTree): Binding => ({
  treeId: t.id, ownerId: t.owner, name: t.name, version: t.version, syncedHash: hashText(t.gedcom), role: 'restricted', canExport: false, link: token,
})

const ROLE_NEWS: Record<Role, string> = {
  owner: '',
  editor: 'Vous pouvez maintenant modifier cet arbre.',
  contributor: 'Vous pouvez maintenant proposer des modifications sur cet arbre.',
  reader: 'Cet arbre est maintenant en lecture seule pour vous.',
  restricted: 'Votre accès à cet arbre est maintenant restreint : les personnes vivantes sont masquées.',
}

/** Compte propriétaire de l'arbre lié, chez qui sont rangés ses médias. */
export const ownerOf = (b: Binding, user: User) => b.ownerId ?? user.id

/** Empreinte FNV-1a : suffisante pour savoir si le texte a changé. */
export function hashText(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return `${s.length}:${(h >>> 0).toString(16)}`
}

/** Lien entre un arbre local et un arbre du compte. */
export function readBinding(localId: string | null): Binding | null {
  if (!localId) return null
  try {
    return JSON.parse(getPref(`cloud:${localId}`) ?? 'null')
  } catch {
    return null
  }
}
export function writeBinding(localId: string, b: Binding | null) {
  setPref(`cloud:${localId}`, b ? JSON.stringify(b) : null)
}

/** Tous les chemins de fichiers médias locaux (OBJE > FILE) cités dans l'arbre ; les adresses web sont exclues. */
export function mediaFilesOf(roots: GNode[]): string[] {
  return mediaFiles(roots).filter((f) => !isRemote(f))
}

/** Modifications d'un contributeur que personne d'autre n'a encore (ni en ligne, ni dans la proposition envoyée). */
export const hasUnsentDraft = (b: Binding | null, text: string) => {
  const hash = hashText(text)
  return isContributor(b) && hash !== b!.syncedHash && !(b!.sent?.status === 'pending' && hash === b!.sent.hash)
}

interface Options {
  db: Database | null
  user: User | null
  /** arbre ouvert dans la bibliothèque locale */
  treeId: string | null
  /** remplace le contenu de l'arbre ouvert (version en ligne plus récente) */
  replaceText: (text: string) => Promise<void>
  /** arbre en lecture seule qui n'est plus partagé : il est retiré de l'appareil */
  onRevoked: (localId: string) => Promise<void>
  toast: (text: string, opts?: { error?: boolean }) => void
}

interface Pending {
  localId: string
  text: string
  count: number
}

export function useCloudSync({ db, user, treeId, replaceText, onRevoked, toast }: Options) {
  const [binding, setBindingState] = useState<Binding | null>(() => readBinding(treeId))
  const [status, setStatus] = useState<SyncStatus>(binding ? 'saved' : 'local')
  const bindingRef = useRef(binding)
  const treeRef = useRef(treeId)
  const lastText = useRef<string | null>(null)
  const timer = useRef<number>()
  const pending = useRef<Pending | null>(null)
  const checked = useRef<string | null>(null)
  const checkRef = useRef<(opening: boolean) => Promise<void>>()
  /** contributeur : version en ligne dont part son brouillon */
  const [base, setBase] = useState<GNode[] | null>(null)
  /** propositions à relire, pour qui peut valider */
  const [waiting, setWaiting] = useState(0)

  /** Met à jour le lien d'un arbre local ; l'état affiché ne change que s'il s'agit de l'arbre ouvert. */
  const setBindingFor = useCallback((localId: string, b: Binding | null) => {
    writeBinding(localId, b)
    if (localId === treeRef.current) {
      bindingRef.current = b
      setBindingState(b)
    }
  }, [])

  // ——— Envoi ———
  const push = useCallback(
    async (p: Pending) => {
      const b = readBinding(p.localId)
      if (!b || !user) return
      const current = p.localId === treeRef.current
      if (current) setStatus('saving')
      try {
        const version = await saveTree(b.treeId, b.version, p.text, p.count)
        if (current) lastText.current = p.text
        setBindingFor(p.localId, { ...b, version, syncedHash: hashText(p.text) })
        if (p.localId === treeRef.current) {
          setStatus('saved')
          // Les personnes au droit restreint reçoivent leur copie sans attendre la prochaine relecture
          window.setTimeout(() => checkRef.current?.(false), 1000)
        }
      } catch (e) {
        if (p.localId !== treeRef.current) return
        if (e instanceof ConflictError) {
          setStatus('conflict')
          // Peut-être un droit de modifier retiré entre-temps
          checkRef.current?.(true)
        }
        else {
          setStatus(navigator.onLine ? 'error' : 'offline')
          window.clearTimeout(timer.current)
          timer.current = window.setTimeout(() => push(p), RETRY_DELAY)
        }
      }
    },
    [user, setBindingFor],
  )

  // Changement d'arbre : on termine l'envoi en attente de l'arbre quitté, puis on charge le lien du nouveau
  useEffect(() => {
    if (treeRef.current === treeId) return
    window.clearTimeout(timer.current)
    if (pending.current) push(pending.current)
    pending.current = null
    treeRef.current = treeId
    const b = readBinding(treeId)
    bindingRef.current = b
    setBindingState(b)
    setStatus(b ? 'saved' : 'local')
    lastText.current = null
    setWaiting(0)
  }, [treeId, push])

  const contributor = isContributor(binding)
  useEffect(() => {
    scatterIds(contributor)
    let stopped = false
    setBase(null)
    if (contributor && treeId) getBase(treeId).then((t) => t && !stopped && setBase((now) => now ?? parseLines(t)))
    return () => {
      stopped = true
    }
  }, [treeId, contributor])

  /** Ce que le contributeur a changé par rapport à l'arbre en ligne. */
  const draft = useMemo<Change[]>(() => (contributor && db && base ? diffRoots(base, db.roots) : []), [contributor, db, base])

  // Chaque nouvel état de l'arbre (modification, annulation…) est programmé pour l'envoi
  useEffect(() => {
    const b = bindingRef.current
    if (!db || !b || !user || !treeId) return
    // Rien ne part d'un arbre en lecture seule ; un contributeur propose, il n'enregistre pas
    if (!canWrite(b)) return
    const text = serializeAll(db.roots)
    if (text === lastText.current || hashText(text) === b.syncedHash) {
      lastText.current = text
      if (status === 'pending') setStatus('saved')
      return
    }
    if (status === 'conflict') return
    setStatus('pending')
    pending.current = { localId: treeId, text, count: db.persons.size }
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      const p = pending.current
      pending.current = null
      if (p) push(p)
    }, SAVE_DELAY)
  }, [db, user, push]) // eslint-disable-line react-hooks/exhaustive-deps

  // Retour de la connexion : on renvoie ce qui est en attente
  useEffect(() => {
    const on = () => {
      if (db && treeId && bindingRef.current && canWrite(bindingRef.current) && (status === 'offline' || status === 'error'))
        push({ localId: treeId, text: serializeAll(db.roots), count: db.persons.size })
    }
    window.addEventListener('online', on)
    return () => window.removeEventListener('online', on)
  }, [db, treeId, status, push])

  // Ne pas perdre un envoi en attente si l'onglet est fermé
  useEffect(() => {
    const on = (e: BeforeUnloadEvent) => {
      if (status === 'pending' || status === 'saving') e.preventDefault()
    }
    window.addEventListener('beforeunload', on)
    return () => window.removeEventListener('beforeunload', on)
  }, [status])

  // ——— Version plus récente en ligne : à l'ouverture, puis régulièrement tant que l'arbre est ouvert ———
  const statusRef = useRef(status)
  statusRef.current = status
  const dbRef = useRef(db)
  dbRef.current = db
  const checking = useRef(false)
  /** rechargement de la version en ligne (défini plus bas) */
  const reloadRef = useRef<() => Promise<void>>()

  /** Contributeur : suit l'arbre en ligne et le sort de sa proposition, sans perdre son brouillon. */
  const follow = useCallback(
    async (localId: string, b: Binding, remote: TreeSummary, me: User) => {
      const mine = await myProposal(b.treeId, me.id)
      const known = b.sent
      const news = mine?.id !== known?.id || mine?.revision !== known?.revision || mine?.status !== known?.status
      const stored = isContributor(b) ? await getBase(localId) : undefined
      if (!news && stored && b.role === remote.role && remote.version <= b.version) {
        if (statusRef.current === 'offline') setStatus('saved')
        if (b.canExport !== remote.can_export) setBindingFor(localId, { ...b, canExport: remote.can_export })
        return
      }
      const t = await getTree(b.treeId)
      // Une réponse à une proposition que cet appareil n'a pas envoyée ne concerne pas son brouillon
      const pendingNow = news && mine?.status === 'pending'
      const acceptedNow = news && mine?.status === 'accepted' && mine.id === known?.id
      const changes = mine && (pendingNow || acceptedNow) ? await proposalChanges(mine.id) : []
      const contributes = t.role === 'contributor'
      if (localId !== treeRef.current) return
      if (contributes) await putBase(localId, t.gedcom)
      if (localId !== treeRef.current || !dbRef.current) return

      // Lu au dernier moment : une saisie faite pendant les échanges ne se perd pas
      const work = serializeAll(dbRef.current.roots)
      const count = dbRef.current.persons.size
      const synced = hashText(work) === b.syncedHash
      const unsent = known?.status === 'pending' ? hashText(work) !== known.hash : !synced
      // Ancien droit de modifier, avec un envoi en échec sur une version dépassée : rien à quoi comparer
      const lost = !stored && !synced && t.version !== b.version
      if (lost) await addVersion(localId, 'modifications non envoyées', work, count).catch(() => undefined)
      const from = stored ?? (synced || lost ? work : t.gedcom)
      const kept = acceptedNow ? changes.filter((c) => mine!.accepted.includes(c.key)) : []
      const next = rebaseDraft(from, work, t.gedcom, kept, pendingNow ? changes : [])

      lastText.current = next
      const sent: Sent | undefined = mine && {
        id: mine.id, revision: mine.revision, status: mine.status, message: mine.message, answer: mine.answer,
        hash: mine.status === 'pending' ? (unsent ? known?.hash : hashText(next)) : undefined,
        seen: mine.id !== known?.id || (mine.status === known.status && known.seen),
      }
      setBindingFor(localId, { ...bindingOf(t, t.gedcom), sent: contributes ? sent : undefined })
      setBase(contributes ? parseLines(t.gedcom) : null)
      if (next !== work) await replaceText(next)
      setStatus('saved')
      if (!contributes) {
        // Devenu modificateur : son brouillon entre directement dans l'arbre
        if (mine?.status === 'pending') await withdrawProposal(b.treeId).catch(() => undefined)
        if (hashText(next) !== hashText(t.gedcom)) await push({ localId, text: next, count: parseGedcom(next).persons.size })
      }

      const answer = mine?.answer ? ` Réponse : « ${mine.answer} »` : ''
      if (b.role !== t.role) toast(ROLE_NEWS[t.role] + (lost ? ' Vos dernières modifications, non envoyées, sont dans l’historique de cet appareil.' : ''))
      else if (acceptedNow) toast((kept.length < changes.length ? 'Votre proposition a été acceptée en partie ; le reste est toujours dans votre brouillon.' : 'Votre proposition a été acceptée : elle est dans l’arbre.') + answer)
      else if (news && mine?.status === 'refused' && mine.id === known?.id) toast(`Votre proposition n’a pas été retenue ; vos modifications restent dans votre brouillon.${answer}`)
      else if (next !== work) toast('Arbre mis à jour avec les modifications faites ailleurs')
    },
    [push, replaceText, setBindingFor, toast],
  )

  const checkRemote = useCallback(
    async (opening: boolean) => {
      const b = bindingRef.current
      const localId = treeRef.current
      const current = dbRef.current
      if (!b || b.link || !user || !localId || !current || checking.current) return
      // Envoi en cours ou en attente : il détectera lui-même un éventuel conflit
      if (!opening && statusRef.current !== 'saved') return
      checking.current = true
      try {
        const remote = await getTreeState(b.treeId)
        if (localId !== treeRef.current) return
        // Lien d'avant les droits : son propriétaire, ou un invité qui pouvait modifier
        const role: Role = b.role ?? (ownerOf(b, user) === user.id ? 'owner' : 'editor')
        setWaiting(remote?.proposals ?? 0)
        if (!remote && !canWrite(b)) {
          await onRevoked(localId)
        } else if (remote && (isContributor(remote) || (role === 'contributor' && canWrite(remote)))) {
          window.clearTimeout(timer.current)
          pending.current = null
          await follow(localId, { ...b, role }, remote, user)
        } else if (remote && remote.role !== role) {
          // Droit changé par le propriétaire : on repart de ce que la base donne maintenant à lire
          const text = serializeAll(current.roots)
          const lost = isReadOnly(remote) && hashText(text) !== bindingRef.current?.syncedHash
          window.clearTimeout(timer.current)
          pending.current = null
          if (remote.role === 'restricted') await forgetPast(localId)
          else if (lost) await addVersion(localId, 'passage en lecture seule', text, current.persons.size).catch(() => undefined)
          await reloadRef.current?.()
          toast(ROLE_NEWS[remote.role] + (lost ? ' Vos dernières modifications n’ont pas été enregistrées en ligne.' : ''))
        } else if (!remote) {
          // Arbre supprimé en ligne, ou partage retiré : il reste un arbre local
          setBindingFor(localId, null)
          setStatus('local')
          toast('Cet arbre n’est plus dans votre compte (supprimé, ou partage retiré) : il reste disponible sur cet appareil.')
        } else if (remote.version > (bindingRef.current?.version ?? b.version)) {
          const unsynced = !isReadOnly(remote) && hashText(serializeAll(current.roots)) !== bindingRef.current?.syncedHash
          if (unsynced) setStatus('conflict')
          else {
            await reloadRef.current?.()
            toast(opening ? 'Version plus récente chargée depuis votre compte' : 'Arbre mis à jour avec les modifications faites ailleurs')
          }
        } else {
          if (statusRef.current === 'offline') setStatus('saved')
          const now = bindingRef.current
          if (now && (now.role !== remote.role || now.canExport !== remote.can_export)) setBindingFor(localId, { ...now, role: remote.role, canExport: remote.can_export })
          const text = remote.copy_stale ? serializeAll(current.roots) : ''
          // Un échec est sans gravité : la copie est redemandée à la relecture suivante
          if (text && now && remote.version === now.version && hashText(text) === now.syncedHash) await sendCopy(b.treeId, remote.version, text).catch(() => false)
        }
      } catch {
        if (opening) setStatus('offline')
      } finally {
        checking.current = false
      }
    },
    [user, toast, setBindingFor, onRevoked, follow],
  )
  checkRef.current = checkRemote

  useEffect(() => {
    if (!db || !bindingRef.current || !user || !treeId || checked.current === treeId) return
    checked.current = treeId
    checkRemote(true)
  }, [db, user, treeId, checkRemote])

  // Lien public : relu à l'ouverture de l'arbre ; supprimé par le propriétaire, l'arbre quitte l'appareil
  useEffect(() => {
    const b = bindingRef.current
    if (!db || !b?.link || !treeId || checked.current === treeId) return
    checked.current = treeId
    openLink(b.link).then(
      async (t) => {
        if (treeRef.current !== treeId) return
        if (!t) return onRevoked(treeId)
        if (t.version === b.version) return
        setBindingFor(treeId, linkBinding(b.link!, t))
        await replaceText(t.gedcom)
      },
      () => undefined,
    )
  }, [db, treeId, onRevoked, replaceText, setBindingFor])

  useEffect(() => {
    if (!binding || binding.link || !user) return
    const tick = () => document.visibilityState === 'visible' && checkRemote(false)
    const id = window.setInterval(tick, POLL_DELAY)
    window.addEventListener('focus', tick)
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearInterval(id)
      window.removeEventListener('focus', tick)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [binding?.treeId, user?.id, checkRemote]) // eslint-disable-line react-hooks/exhaustive-deps

  // ——— Médias de l'arbre en ligne ———
  useEffect(() => {
    const b = binding
    if (b?.link) {
      setRemoteMedia({ upload: async () => undefined, download: (path) => linkMedia(b.link!, b.ownerId!, b.treeId, path), onError: () => undefined })
      return () => setRemoteMedia(null)
    }
    if (!b || !user) return setRemoteMedia(null)
    const owner = ownerOf(b, user)
    setRemoteMedia({
      upload: (path, blob) => (isContributor(b) ? uploadProposed(owner, b.treeId, user.id, path, blob) : uploadMedia(owner, b.treeId, path, blob)),
      download: async (path) => (await downloadMedia(owner, b.treeId, path)) ?? (isContributor(b) ? downloadProposed(owner, b.treeId, user.id, path) : undefined),
      onError: (e) => toast(`Média non envoyé en ligne : ${frenchError(e)}`, { error: true }),
    })
    return () => setRemoteMedia(null)
  }, [binding?.treeId, binding?.ownerId, binding?.role, binding?.link, user?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // ——— Actions ———

  /** Lie l'arbre ouvert à un arbre du compte dont on vient de charger le texte. */
  const bind = useCallback(
    (b: Binding, text: string) => {
      if (!treeRef.current) return
      lastText.current = text
      checked.current = treeRef.current
      setBindingFor(treeRef.current, b)
      setStatus('saved')
    },
    [setBindingFor],
  )

  /** Conflit, ou version plus récente : recharge la version en ligne dans l'arbre ouvert. */
  const reloadRemote = useCallback(async () => {
    const b = bindingRef.current
    const localId = treeRef.current
    if (!b || !localId) return
    const t = await getTree(b.treeId)
    lastText.current = t.gedcom
    setBindingFor(localId, bindingOf(t, t.gedcom))
    await replaceText(t.gedcom)
    setStatus('saved')
  }, [replaceText, setBindingFor])
  reloadRef.current = reloadRemote

  /** Enregistre l'arbre ouvert comme nouvel arbre du compte, avec ses médias. */
  const publish = useCallback(
    async (name: string) => {
      const localId = treeRef.current
      if (!db || !user || !localId) return
      const text = serializeAll(db.roots)
      const t = await createTree(name, text, db.persons.size)
      lastText.current = text
      checked.current = localId
      setBindingFor(localId, bindingOf(t, text))
      setStatus('saved')
      // Envoi des médias déjà présents dans ce navigateur
      const files = mediaFilesOf(db.roots)
      if (!files.length) return
      const already = await listRemoteMedia(user.id, t.id).catch(() => new Set<string>())
      let sent = 0
      for (const f of files) {
        if (already.has(f)) continue
        const blob = await mediaBlob(f)
        if (!blob) continue
        await uploadMedia(user.id, t.id, f, blob).then(() => sent++, () => undefined)
      }
      if (sent) toast(`${sent} média${sent > 1 ? 's' : ''} envoyé${sent > 1 ? 's' : ''} en ligne`)
    },
    [db, user, toast, setBindingFor],
  )

  /** Conflit : garder la version de ce navigateur et l'écrire par-dessus celle en ligne. */
  const overwrite = useCallback(async () => {
    const b = bindingRef.current
    const localId = treeRef.current
    if (!b || !db || !localId) return
    const t = await getTreeState(b.treeId)
    if (!t || !canWrite(t)) return
    setBindingFor(localId, { ...b, version: t.version })
    await push({ localId, text: serializeAll(db.roots), count: db.persons.size })
  }, [db, push, setBindingFor])

  // ——— Propositions ———

  /** Contributeur : envoie son brouillon (ou remplace sa proposition en attente). */
  const propose = useCallback(
    async (message: string) => {
      const b = bindingRef.current
      const localId = treeRef.current
      if (!b || !db || !user || !localId || !base) return
      if (!draft.length) throw new Error('Il n’y a rien à proposer.')
      // Les documents ajoutés partent d'abord : la proposition ne cite que des fichiers présents
      const online = new Set(mediaFilesOf(base))
      for (const f of mediaFilesOf(db.roots)) {
        if (online.has(f)) continue
        const blob = await mediaBlob(f)
        if (blob) await uploadProposed(ownerOf(b, user), b.treeId, user.id, f, blob)
      }
      const { id, revision } = await sendProposal(b.treeId, draft, message)
      setBindingFor(localId, { ...b, sent: { id, revision, status: 'pending', message, answer: '', hash: hashText(serializeAll(db.roots)) } })
    },
    [db, user, base, draft, setBindingFor],
  )

  /** Contributeur : retire sa proposition ; `discard` : abandonne aussi son brouillon. */
  const withdraw = useCallback(
    async (discard = false) => {
      const b = bindingRef.current
      const localId = treeRef.current
      if (!b || !localId || !db) return
      if (b.sent?.status === 'pending') await withdrawProposal(b.treeId)
      setBindingFor(localId, { ...b, sent: undefined })
      const online = discard ? await getBase(localId) : undefined
      if (!online) return
      await addVersion(localId, 'brouillon abandonné', serializeAll(db.roots), db.persons.size).catch(() => undefined)
      lastText.current = online
      await replaceText(online)
    },
    [db, replaceText, setBindingFor],
  )

  /** Propriétaire ou modificateur : fait entrer dans l'arbre les changements retenus, avec leurs documents. Renvoie les fichiers introuvables. */
  const accept = useCallback(
    async (p: Proposal, chosen: Change[], left: Set<string>, answer: string): Promise<string[]> => {
      const b = bindingRef.current
      const localId = treeRef.current
      if (!b || !db || !user || !localId || !canWrite(b)) return []
      const before = serializeAll(db.roots)
      if (statusRef.current !== 'saved' || hashText(before) !== b.syncedHash) throw new Error('Vos dernières modifications ne sont pas encore enregistrées en ligne : réessayez dans un instant.')
      const { roots } = applyChanges(parseLines(before), chosen)
      const text = serializeAll(roots)
      const known = new Set(mediaFilesOf(db.roots))
      const missing: string[] = []
      for (const f of mediaFilesOf(roots)) {
        // Seulement un nouveau fichier, dans le dossier des médias
        if (known.has(f)) continue
        const blob = /^medias\/[^/\\]+$/.test(f) ? await downloadProposed(ownerOf(b, user), b.treeId, p.author, f) : undefined
        if (blob) await uploadMedia(ownerOf(b, user), b.treeId, f, blob)
        else missing.push(f)
      }
      const count = parseGedcom(text).persons.size
      const keys = p.changes.map((c) => c.key).filter((k) => !left.has(k))
      const version = await acceptProposal(p, b.version, text, count, keys, answer)
      if (version === null) {
        checkRef.current?.(true)
        throw new Error('L’arbre ou la proposition a changé entre-temps : relisez-la avant de valider.')
      }
      await addVersion(localId, `proposition de ${p.author_email ?? 'contributeur'} acceptée`, before, db.persons.size).catch(() => undefined)
      lastText.current = text
      setBindingFor(localId, { ...b, version, syncedHash: hashText(text) })
      await replaceText(text)
      window.setTimeout(() => checkRef.current?.(false), 1000)
      return missing
    },
    [db, user, replaceText, setBindingFor],
  )

  /** Contributeur : a lu la réponse à sa proposition. */
  const markSeen = useCallback(() => {
    const b = bindingRef.current
    if (b?.sent && b.sent.status !== 'pending' && !b.sent.seen && treeRef.current) setBindingFor(treeRef.current, { ...b, sent: { ...b.sent, seen: true } })
  }, [setBindingFor])

  const recheck = useCallback(() => checkRef.current?.(false), [])

  /** L'arbre ouvert n'est plus lié au compte. */
  const unbind = useCallback(() => {
    window.clearTimeout(timer.current)
    pending.current = null
    lastText.current = null
    if (treeRef.current) setBindingFor(treeRef.current, null)
    setStatus('local')
  }, [setBindingFor])

  const rename = useCallback(
    (name: string) => {
      const b = bindingRef.current
      if (b && treeRef.current) setBindingFor(treeRef.current, { ...b, name })
    },
    [setBindingFor],
  )

  return { binding, status, bind, publish, overwrite, reloadRemote, unbind, rename, draft, waiting, propose, withdraw, accept, markSeen, recheck }
}
