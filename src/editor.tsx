// Couche d'édition : applique une modification, garde l'historique (annuler / rétablir),
// sauvegarde automatiquement dans le navigateur et exporte le fichier GEDCOM.

import { strToU8, zipSync, type Zippable } from 'fflate'
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { prepareExport } from './gedcom/edit'
import { withoutLiving } from './gedcom/privacy'
import { buildDatabase, parseGedcom, type Database } from './gedcom/model'
import { serializeAll } from './gedcom/parse'
import { mediaBlob } from './media'
import { isReadOnly, mayExport } from './cloud/access'
import { mediaFilesOf, readBinding } from './cloud/sync'
import { addVersion, saveTreeText, setPref } from './storage'

const MAX_HISTORY = 50

export interface Toast {
  id: number
  text: string
  error?: boolean
  undoable?: boolean
}

export interface Editor {
  /** Arbre partagé en lecture seule : rien ne peut être modifié. */
  readOnly: boolean
  /** Le propriétaire autorise l'export et l'impression. */
  canExport: boolean
  /** Exécute une modification ; renvoie le résultat de fn, ou undefined en cas d'erreur. `replaces` : tout l'arbre est remplacé. */
  apply: <T>(label: string, fn: (db: Database) => T, replaces?: boolean) => T | undefined
  undo: () => void
  redo: () => void
  canUndo: boolean
  canRedo: boolean
  dirty: boolean
  /** Nombre de médias stockés localement et référencés par l'arbre (décide du choix .ged / .zip). */
  countLocalMedia: () => Promise<number>
  /** « public » : fichier .ged sans les personnes vivantes, à donner. */
  exportFile: (kind?: 'ged' | 'zip' | 'public') => Promise<void>
  /** Modifications de cette session, de la plus récente à la plus ancienne. */
  history: string[]
  /** Annule les `n` dernières modifications d'un coup. */
  undoMany: (n: number) => void
  toast: (text: string, opts?: { error?: boolean; undoable?: boolean }) => void
}

export const EditorContext = createContext<Editor | null>(null)
export function useEditor(): Editor {
  const e = useContext(EditorContext)
  if (!e) throw new Error('Éditeur indisponible')
  return e
}

interface Snapshot {
  label: string
  text: string
}

/**
 * @param fileName nom proposé pour l'export
 * @param treeId arbre de la bibliothèque locale dans lequel les modifications sont enregistrées
 */
export function useEditorState(db: Database | null, setDb: (db: Database) => void, fileName: string, treeId: string | null) {
  const dbRef = useRef(db)
  dbRef.current = db
  const treeRef = useRef(treeId)
  treeRef.current = treeId
  const undoStack = useRef<Snapshot[]>([])
  const redoStack = useRef<Snapshot[]>([])
  const [, setVersion] = useState(0)
  const [dirty, setDirty] = useState(false)
  const [toasts, setToasts] = useState<Toast[]>([])
  const saveTimer = useRef<number>()
  /** modification pas encore écrite dans le navigateur, avec l'arbre auquel elle appartient */
  const unsaved = useRef<{ id: string; db: Database } | null>(null)
  const toastId = useRef(0)
  /** arbre dont l'état de départ a déjà été gardé pendant cette session */
  const versioned = useRef<string | null>(null)

  const toast = useCallback((text: string, opts: { error?: boolean; undoable?: boolean } = {}) => {
    const id = ++toastId.current
    setToasts((t) => [...t.slice(-2), { id, text, ...opts }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), opts.error ? 9000 : opts.undoable ? 7000 : 4500)
  }, [])

  /** Écrit tout de suite la modification en attente (fermeture de l'onglet, changement d'arbre). */
  const flush = useCallback(async () => {
    window.clearTimeout(saveTimer.current)
    const p = unsaved.current
    unsaved.current = null
    if (!p) return
    try {
      await saveTreeText(p.id, serializeAll(p.db.roots), p.db.persons.size)
      // Prévient les autres onglets ouverts sur cet arbre
      setPref(`saved:${p.id}`, String(Date.now()))
    } catch (e) {
      // Toujours en attente : elle repartira avec la prochaine modification
      unsaved.current ??= p
      toast(`Modification non enregistrée sur cet appareil (${e instanceof DOMException && e.name === 'QuotaExceededError' ? 'espace de stockage plein' : 'erreur de stockage'}) : exportez votre arbre pour ne rien perdre.`, { error: true })
    }
  }, [toast])

  const persist = useCallback(
    (next: Database) => {
      // L'arbre visé est fixé maintenant : un changement d'arbre avant l'écriture ne la détourne pas
      const id = treeRef.current
      if (!id) return
      window.clearTimeout(saveTimer.current)
      unsaved.current = { id, db: next }
      saveTimer.current = window.setTimeout(flush, 400)
      setDirty(true)
      setPref(`dirty:${id}`, '1')
    },
    [flush],
  )

  // Onglet fermé ou mis en arrière-plan juste après une modification : elle est écrite sans attendre
  useEffect(() => {
    const on = () => document.visibilityState === 'hidden' && flush()
    document.addEventListener('visibilitychange', on)
    window.addEventListener('pagehide', flush)
    return () => {
      document.removeEventListener('visibilitychange', on)
      window.removeEventListener('pagehide', flush)
    }
  }, [flush])

  const commit = useCallback(
    (next: Database) => {
      setDb(next)
      persist(next)
      setVersion((v) => v + 1)
    },
    [setDb, persist],
  )

  /** Arbre partagé en lecture seule : refuse la modification, où qu'elle soit demandée. */
  const refused = useCallback(() => {
    if (!isReadOnly(readBinding(treeRef.current))) return false
    toast('Cet arbre est partagé avec vous en lecture seule.', { error: true })
    return true
  }, [toast])

  const apply = useCallback(
    <T,>(label: string, fn: (db: Database) => T, replaces = false): T | undefined => {
      const current = dbRef.current
      if (!current || refused()) return undefined
      const before = serializeAll(current.roots)
      const personsBefore = current.persons.size
      try {
        const result = fn(current)
        const next = buildDatabase(current.roots)
        undoStack.current = [...undoStack.current.slice(-MAX_HISTORY + 1), { label, text: before }]
        redoStack.current = []
        dbRef.current = next
        // Une version par session, prise avant la première modification, et une avant tout remplacement de l'arbre
        const id = treeRef.current
        if (id && (versioned.current !== id || replaces)) {
          versioned.current = id
          addVersion(id, label, before, personsBefore).catch(() => undefined)
        }
        commit(next)
        toast(label, { undoable: true })
        return result
      } catch (e) {
        // La modification a pu être appliquée en partie : on repart de l'état précédent
        const restored = parseGedcom(before)
        dbRef.current = restored
        setDb(restored)
        toast(e instanceof Error ? e.message : String(e), { error: true })
        return undefined
      }
    },
    [commit, setDb, toast, refused],
  )

  const travel = useCallback(
    (from: typeof undoStack, to: typeof undoStack, verb: string) => {
      const current = dbRef.current
      if (from.current.length && refused()) return
      const snap = from.current.pop()
      if (!current || !snap) return
      to.current.push({ label: snap.label, text: serializeAll(current.roots) })
      const next = parseGedcom(snap.text)
      dbRef.current = next
      commit(next)
      toast(`${verb} : ${snap.label.charAt(0).toLowerCase()}${snap.label.slice(1)}`)
    },
    [commit, toast, refused],
  )
  const undo = useCallback(() => travel(undoStack, redoStack, 'Annulé'), [travel])
  const redo = useCallback(() => travel(redoStack, undoStack, 'Rétabli'), [travel])

  const undoMany = useCallback(
    (n: number) => {
      const current = dbRef.current
      const count = Math.min(n, undoStack.current.length)
      if (!current || !count || refused()) return
      // Chaque étape passe dans « rétablir », comme si on avait annulé une à une
      let text = serializeAll(current.roots)
      for (let i = 0; i < count; i++) {
        const snap = undoStack.current.pop()!
        redoStack.current.push({ label: snap.label, text })
        text = snap.text
      }
      const next = parseGedcom(text)
      dbRef.current = next
      commit(next)
      toast(`${count} modification${count > 1 ? 's' : ''} annulée${count > 1 ? 's' : ''}`)
    },
    [commit, toast, refused],
  )

  const localMedia = useCallback(async () => {
    const current = dbRef.current
    if (!current) return []
    const found: { path: string; blob: Blob }[] = []
    for (const file of mediaFilesOf(current.roots)) {
      const blob = await mediaBlob(file)
      if (blob) found.push({ path: file, blob })
    }
    return found
  }, [])

  const countLocalMedia = useCallback(async () => (await localMedia()).length, [localMedia])

  const exportFile = useCallback(
    async (kind: 'ged' | 'zip' | 'public' = 'ged') => {
      const current = dbRef.current
      if (!current) return
      if (!mayExport(readBinding(treeRef.current))) return toast('Le propriétaire n’a pas autorisé le téléchargement de cet arbre.', { error: true })
      const base = fileName.replace(/\.(ged|gedcom|zip|gdz)$/i, '') || 'arbre'
      const copy = kind === 'public' ? withoutLiving(current) : undefined
      const text = serializeAll(prepareExport(copy?.roots ?? current.roots))
      let blob: Blob
      let name: string
      let message = 'Fichier .ged exporté'
      if (kind === 'zip') {
        const files = await localMedia()
        // GEDCOM 7 : archive GEDZIP (.gdz), dont le fichier GEDCOM s'appelle toujours « gedcom.ged »
        const zip: Zippable = { [current.v7 ? 'gedcom.ged' : `${base}.ged`]: strToU8(text) }
        for (const { path, blob: b } of files) {
          // Chemin relatif dans l'archive, identique à celui écrit dans le GEDCOM
          const entry = path.replace(/\\/g, '/').replace(/^([a-z]:)?\/+/i, '')
          zip[entry] = [new Uint8Array(await b.arrayBuffer()), { level: 0 }]
        }
        blob = new Blob([zipSync(zip)], { type: 'application/zip' })
        name = `${base}.${current.v7 ? 'gdz' : 'zip'}`
        message = `Archive exportée : arbre + ${files.length} média${files.length > 1 ? 's' : ''}`
      } else {
        blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
        name = copy ? `${base} - sans les vivants.ged` : `${base}.ged`
        if (copy) message = `Copie exportée : ${copy.hidden.toLocaleString('fr-FR')} personne${copy.hidden > 1 ? 's' : ''} masquée${copy.hidden > 1 ? 's' : ''}`
      }
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = name
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 1000)
      // Une copie incomplète ne vaut pas sauvegarde
      if (!copy) {
        setDirty(false)
        if (treeRef.current) setPref(`dirty:${treeRef.current}`, null)
      }
      toast(message)
    },
    [fileName, toast, localMedia],
  )

  /** À appeler quand un autre arbre est ouvert : historique vidé, indicateur « non exporté » de cet arbre. */
  const reset = useCallback((isDirty = false) => {
    // Contenu remplacé par une version plus récente : l'écriture en attente n'a plus lieu d'être
    window.clearTimeout(saveTimer.current)
    unsaved.current = null
    undoStack.current = []
    redoStack.current = []
    versioned.current = null
    setDirty(isDirty)
    setVersion((v) => v + 1)
  }, [])

  const editor: Editor = {
    apply,
    undo,
    redo,
    canUndo: undoStack.current.length > 0,
    canRedo: redoStack.current.length > 0,
    readOnly: isReadOnly(readBinding(treeId)),
    canExport: mayExport(readBinding(treeId)),
    dirty,
    countLocalMedia,
    exportFile,
    history: undoStack.current.map((s) => s.label).reverse(),
    undoMany,
    toast,
  }
  return { editor, toasts, dismiss: (id: number) => setToasts((t) => t.filter((x) => x.id !== id)), reset, flush, hasUnsaved: () => unsaved.current !== null }
}

