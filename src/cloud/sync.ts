// Synchronisation de l'arbre ouvert avec son exemplaire en ligne.
// - Chaque arbre de la bibliothèque locale peut être lié à un arbre du compte (préférence « cloud:<id local> »).
// - Chaque modification est envoyée ~1,5 s après la dernière action ; un envoi en attente est terminé si l'on change d'arbre.
// - Le numéro de version détecte une modification faite entre-temps ailleurs (autre appareil, ou personne avec qui l'arbre
//   est partagé) : rien n'est écrasé sans accord.
// - Tant que l'arbre est ouvert, la version en ligne est relue régulièrement : les modifications faites ailleurs apparaissent
//   d'elles-mêmes quand il n'y a rien en attente d'envoi ici.
// - Les médias suivent : envoyés à l'ajout, téléchargés à la demande.

import { frenchError } from './errors'
import type { User } from '@supabase/supabase-js'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Database } from '../gedcom/model'
import { serializeAll, type GNode } from '../gedcom/parse'
import { isRemote, mediaBlob, setRemoteMedia } from '../media'
import { getPref, setPref } from '../storage'
import { ConflictError, createTree, downloadMedia, getTree, getTreeVersion, listRemoteMedia, saveTree, uploadMedia } from './trees'

export type SyncStatus = 'local' | 'pending' | 'saving' | 'saved' | 'offline' | 'conflict' | 'error'

export interface Binding {
  /** identifiant de l'arbre dans le compte */
  treeId: string
  /** compte propriétaire de l'arbre (absent des liens créés avant le partage : c'est alors l'utilisateur) */
  ownerId?: string
  ownerEmail?: string | null
  name: string
  version: number
  /** empreinte du dernier texte envoyé : savoir au démarrage s'il reste des modifications non synchronisées */
  syncedHash: string
}

const SAVE_DELAY = 1500
const RETRY_DELAY = 30000
/** relecture de la version en ligne, tant que la page est visible */
const POLL_DELAY = 20000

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

/** Tous les chemins de fichiers médias locaux (OBJE > FILE) cités dans l'arbre. */
export function mediaFilesOf(roots: GNode[]): string[] {
  const out = new Set<string>()
  const walk = (n: GNode) => {
    if (n.tag === 'FILE' && n.value.trim() && !isRemote(n.value.trim())) out.add(n.value.trim())
    n.children.forEach(walk)
  }
  roots.forEach(walk)
  return [...out]
}

interface Options {
  db: Database | null
  user: User | null
  /** arbre ouvert dans la bibliothèque locale */
  treeId: string | null
  /** remplace le contenu de l'arbre ouvert (version en ligne plus récente) */
  replaceText: (text: string) => Promise<void>
  toast: (text: string, opts?: { error?: boolean }) => void
}

interface Pending {
  localId: string
  text: string
  count: number
}

export function useCloudSync({ db, user, treeId, replaceText, toast }: Options) {
  const [binding, setBindingState] = useState<Binding | null>(() => readBinding(treeId))
  const [status, setStatus] = useState<SyncStatus>(binding ? 'saved' : 'local')
  const bindingRef = useRef(binding)
  const treeRef = useRef(treeId)
  const lastText = useRef<string | null>(null)
  const timer = useRef<number>()
  const pending = useRef<Pending | null>(null)
  const checked = useRef<string | null>(null)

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
        if (p.localId === treeRef.current) setStatus('saved')
      } catch (e) {
        if (p.localId !== treeRef.current) return
        if (e instanceof ConflictError) setStatus('conflict')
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
  }, [treeId, push])

  // Chaque nouvel état de l'arbre (modification, annulation…) est programmé pour l'envoi
  useEffect(() => {
    const b = bindingRef.current
    if (!db || !b || !user || !treeId) return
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
      if (db && treeId && bindingRef.current && (status === 'offline' || status === 'error'))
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

  const checkRemote = useCallback(
    async (opening: boolean) => {
      const b = bindingRef.current
      const localId = treeRef.current
      const current = dbRef.current
      if (!b || !user || !localId || !current || checking.current) return
      // Envoi en cours ou en attente : il détectera lui-même un éventuel conflit
      if (!opening && statusRef.current !== 'saved') return
      checking.current = true
      try {
        const remoteVersion = await getTreeVersion(b.treeId)
        if (localId !== treeRef.current) return
        if (remoteVersion === undefined) {
          // Arbre supprimé en ligne, ou partage retiré : il reste un arbre local
          setBindingFor(localId, null)
          setStatus('local')
          toast('Cet arbre n’est plus dans votre compte (supprimé, ou partage retiré) : il reste disponible sur cet appareil.')
        } else if (remoteVersion > (bindingRef.current?.version ?? b.version)) {
          const unsynced = hashText(serializeAll(current.roots)) !== bindingRef.current?.syncedHash
          if (unsynced) setStatus('conflict')
          else {
            await reloadRef.current?.()
            toast(opening ? 'Version plus récente chargée depuis votre compte' : 'Arbre mis à jour avec les modifications faites ailleurs')
          }
        } else if (statusRef.current === 'offline') setStatus('saved')
      } catch {
        if (opening) setStatus('offline')
      } finally {
        checking.current = false
      }
    },
    [user, toast, setBindingFor],
  )

  useEffect(() => {
    if (!db || !bindingRef.current || !user || !treeId || checked.current === treeId) return
    checked.current = treeId
    checkRemote(true)
  }, [db, user, treeId, checkRemote])

  useEffect(() => {
    if (!binding || !user) return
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
    if (!b || !user) return setRemoteMedia(null)
    const owner = ownerOf(b, user)
    setRemoteMedia({
      upload: (path, blob) => uploadMedia(owner, b.treeId, path, blob),
      download: (path) => downloadMedia(owner, b.treeId, path),
      onError: (e) => toast(`Média non envoyé en ligne : ${frenchError(e)}`, { error: true }),
    })
    return () => setRemoteMedia(null)
  }, [binding?.treeId, binding?.ownerId, user?.id]) // eslint-disable-line react-hooks/exhaustive-deps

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
    setBindingFor(localId, { treeId: t.id, ownerId: t.owner, ownerEmail: t.owner_email, name: t.name, version: t.version, syncedHash: hashText(t.gedcom) })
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
      setBindingFor(localId, { treeId: t.id, ownerId: t.owner, ownerEmail: t.owner_email, name: t.name, version: t.version, syncedHash: hashText(text) })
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
    const v = await getTreeVersion(b.treeId)
    if (v === undefined) return
    setBindingFor(localId, { ...b, version: v })
    await push({ localId, text: serializeAll(db.roots), count: db.persons.size })
  }, [db, push, setBindingFor])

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

  return { binding, status, bind, publish, overwrite, reloadRemote, unbind, rename }
}
