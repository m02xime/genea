// Synchronisation de l'arbre ouvert avec son exemplaire en ligne.
// - Chaque modification est envoyée ~1,5 s après la dernière action.
// - Le numéro de version détecte une modification faite entre-temps sur un autre appareil : rien n'est écrasé sans accord.
// - Les médias suivent : envoyés à l'ajout, téléchargés à la demande.

import type { User } from '@supabase/supabase-js'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Database } from '../gedcom/model'
import { serializeAll, type GNode } from '../gedcom/parse'
import { isRemote, mediaBlob, setRemoteMedia } from '../media'
import { getPref, setPref } from '../storage'
import { ConflictError, createTree, downloadMedia, getTree, getTreeVersion, listRemoteMedia, saveTree, uploadMedia, type TreeRecord } from './trees'

export type SyncStatus = 'local' | 'pending' | 'saving' | 'saved' | 'offline' | 'conflict' | 'error'

export interface Binding {
  treeId: string
  name: string
  version: number
  /** empreinte du dernier texte envoyé : savoir au démarrage s'il reste des modifications non synchronisées */
  syncedHash: string
}

const SAVE_DELAY = 1500
const RETRY_DELAY = 30000

/** Empreinte FNV-1a : suffisante pour savoir si le texte a changé. */
export function hashText(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return `${s.length}:${(h >>> 0).toString(16)}`
}

function readBinding(): Binding | null {
  try {
    return JSON.parse(getPref('cloud') ?? 'null')
  } catch {
    return null
  }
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
  /** charge un texte GEDCOM dans l'application (remplace l'arbre affiché) */
  openText: (name: string, text: string) => Promise<void>
  toast: (text: string, opts?: { error?: boolean }) => void
}

export function useCloudSync({ db, user, openText, toast }: Options) {
  const [binding, setBindingState] = useState<Binding | null>(readBinding)
  const [status, setStatus] = useState<SyncStatus>(binding ? 'saved' : 'local')
  const bindingRef = useRef(binding)
  const lastText = useRef<string | null>(null)
  const timer = useRef<number>()

  const setBinding = useCallback((b: Binding | null) => {
    bindingRef.current = b
    setBindingState(b)
    setPref('cloud', b ? JSON.stringify(b) : null)
  }, [])

  // ——— Envoi ———
  const push = useCallback(
    async (text: string, count: number) => {
      const b = bindingRef.current
      if (!b || !user) return
      setStatus('saving')
      try {
        const version = await saveTree(b.treeId, b.version, text, count)
        lastText.current = text
        setBinding({ ...b, version, syncedHash: hashText(text) })
        setStatus('saved')
      } catch (e) {
        if (e instanceof ConflictError) setStatus('conflict')
        else {
          setStatus(navigator.onLine ? 'error' : 'offline')
          window.clearTimeout(timer.current)
          timer.current = window.setTimeout(() => push(text, count), RETRY_DELAY)
        }
      }
    },
    [user, setBinding],
  )

  // Chaque nouvel état de l'arbre (modification, annulation…) est programmé pour l'envoi
  useEffect(() => {
    const b = bindingRef.current
    if (!db || !b || !user) return
    const text = serializeAll(db.roots)
    if (text === lastText.current || hashText(text) === b.syncedHash) {
      lastText.current = text
      if (status === 'pending') setStatus('saved')
      return
    }
    if (status === 'conflict') return
    setStatus('pending')
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => push(text, db.persons.size), SAVE_DELAY)
  }, [db, user, push]) // eslint-disable-line react-hooks/exhaustive-deps

  // Retour de la connexion : on renvoie ce qui est en attente
  useEffect(() => {
    const on = () => {
      if (db && bindingRef.current && (status === 'offline' || status === 'error')) push(serializeAll(db.roots), db.persons.size)
    }
    window.addEventListener('online', on)
    return () => window.removeEventListener('online', on)
  }, [db, status, push])

  // Ne pas perdre un envoi en attente si l'onglet est fermé
  useEffect(() => {
    const on = (e: BeforeUnloadEvent) => {
      if (status === 'pending' || status === 'saving') e.preventDefault()
    }
    window.addEventListener('beforeunload', on)
    return () => window.removeEventListener('beforeunload', on)
  }, [status])

  // ——— Au démarrage : une version plus récente existe-t-elle en ligne ? ———
  const checked = useRef(false)
  useEffect(() => {
    const b = bindingRef.current
    if (checked.current || !db || !b || !user) return
    checked.current = true
    getTreeVersion(b.treeId)
      .then(async (remoteVersion) => {
        if (remoteVersion === undefined) {
          // Arbre supprimé en ligne (ou autre compte) : on repasse en local
          setBinding(null)
          setStatus('local')
          toast('Cet arbre n’existe plus en ligne : il reste disponible dans ce navigateur.')
        } else if (remoteVersion > b.version) {
          const unsynced = hashText(serializeAll(db.roots)) !== b.syncedHash
          if (unsynced) setStatus('conflict')
          else {
            await openRemote(b.treeId)
            toast('Version plus récente chargée depuis votre compte')
          }
        }
      })
      .catch(() => setStatus('offline'))
  }, [db, user]) // eslint-disable-line react-hooks/exhaustive-deps

  // ——— Médias de l'arbre en ligne ———
  useEffect(() => {
    const b = binding
    if (!b || !user) return setRemoteMedia(null)
    setRemoteMedia({
      upload: (path, blob) => uploadMedia(user.id, b.treeId, path, blob),
      download: (path) => downloadMedia(user.id, b.treeId, path),
      onError: (e) => toast(`Média non envoyé en ligne : ${e instanceof Error ? e.message : e}`, { error: true }),
    })
    return () => setRemoteMedia(null)
  }, [binding?.treeId, user?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // ——— Actions ———

  /** Ouvre un arbre du compte (remplace l'arbre affiché). */
  const openRemote = useCallback(
    async (id: string) => {
      const t: TreeRecord = await getTree(id)
      lastText.current = t.gedcom
      setBinding({ treeId: t.id, name: t.name, version: t.version, syncedHash: hashText(t.gedcom) })
      await openText(`${t.name}.ged`, t.gedcom)
      setStatus('saved')
    },
    [openText, setBinding],
  )

  /** Enregistre l'arbre affiché comme nouvel arbre du compte, avec ses médias. */
  const publish = useCallback(
    async (name: string) => {
      if (!db || !user) return
      const text = serializeAll(db.roots)
      const t = await createTree(name, text, db.persons.size)
      lastText.current = text
      setBinding({ treeId: t.id, name: t.name, version: t.version, syncedHash: hashText(text) })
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
    [db, user, toast, setBinding],
  )

  /** Conflit : garder la version de ce navigateur et l'écrire par-dessus celle en ligne. */
  const overwrite = useCallback(async () => {
    const b = bindingRef.current
    if (!b || !db) return
    const v = await getTreeVersion(b.treeId)
    if (v === undefined) return
    setBinding({ ...b, version: v })
    await push(serializeAll(db.roots), db.persons.size)
  }, [db, push, setBinding])

  /** Conflit : abandonner les modifications locales et recharger la version en ligne. */
  const reloadRemote = useCallback(async () => {
    const b = bindingRef.current
    if (b) await openRemote(b.treeId)
  }, [openRemote])

  /** L'arbre affiché n'est plus lié au compte (fichier local ouvert, déconnexion…). */
  const unbind = useCallback(() => {
    window.clearTimeout(timer.current)
    lastText.current = null
    setBinding(null)
    setStatus('local')
  }, [setBinding])

  const rename = useCallback(
    (name: string) => {
      const b = bindingRef.current
      if (b) setBinding({ ...b, name })
    },
    [setBinding],
  )

  return { binding, status, openRemote, publish, overwrite, reloadRemote, unbind, rename }
}
