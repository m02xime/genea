import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { Checks } from './components/Checks'
import { Dashboard } from './components/Dashboard'
import { ReimportDialog } from './components/ReimportDialog'
import { AddPersonDialog } from './components/EditDialogs'
import { Descendants } from './components/Descendants'
import { FamilyView } from './components/RelativeTrees'
import { Album } from './components/Album'
import { Lives } from './components/Lives'
import { askConfirm, DialogHost } from './components/dialogs'
import { ErrorBoundary } from './components/ErrorBoundary'
import { Modal } from './components/forms'
import { Icon } from './components/Icon'
import { Places, Sources, Surnames } from './components/Indexes'
import { HistoryDialog } from './components/HistoryDialog'
import { Kinship, kinshipArg } from './components/Kinship'
import { Menu } from './components/Menu'
import { BottomNav, pageTitle, PERSON_VIEWS, Tabs } from './components/Nav'
import { Palette, type Command } from './components/Palette'
import { Pedigree } from './components/Pedigree'
import { PersonPage } from './components/PersonPage'
import { ActDialog } from './components/ActDialog'
import { CensusDialog } from './components/CensusDialog'
import { Research, researchTab } from './components/Research'
import { Sidebar } from './components/Sidebar'
import { Stats } from './components/Stats'
import { openAncestry } from './components/Wheel'
import { Welcome } from './components/Welcome'
import { ThemeDialog } from './components/ThemeDialog'
import { Occupations } from './components/Occupations'
import { applyAppearance, loadAppearance, sameAppearance, saveAppearance, type Appearance } from './theme'
import { pullAppearance, pushAppearance } from './cloud/appearance'
import { canWrite, GUEST_ROLES, isContributor } from './cloud/access'
import { frenchError } from './cloud/errors'
import { NewTreeDialog, TreeLibrary, type LibraryActions } from './components/TreeLibrary'
import { DbContext, Empty } from './components/common'
import { decodeGedcom } from './gedcom/decode'
import { toGedcomDate } from './gedcom/dateInput'
import { createPerson, freshHeader, type NewPersonInput } from './gedcom/edit'
import { buildDatabase, parentsOf, parseGedcom, type Database } from './gedcom/model'
import { makeNode, serializeAll } from './gedcom/parse'
import { sosaRoot } from './gedcom/sosa'
import { EditorContext, useEditorState } from './editor'
import { isZip, NO_PERSON, readArchive, TREE_FILE } from './archive'
import { setMediaTree } from './media'
import { go, href, useRoute, useScrollMemory } from './router'
import {
  addVersion,
  deleteLocalTree, getLocalTree, getPref, listLocalTrees, migrateLegacy, newTreeId, putLocalTree, putMedia, renameLocalTree, setPref,
  type StoredTree, type TreeInfo,
} from './storage'
import { useAuth } from './cloud/auth'
import { AccountMenu, ConflictDialog, LoginDialog, PublishDialog, ShareDialog } from './cloud/CloudUI'
import { cloudEnabled } from './cloud/supabase'
import { FavoritesProvider } from './favorites'
import { ANSWER, ProposeDialog, proposeLabel, ReviewDialog } from './cloud/ProposalUI'
import { openLink } from './cloud/link'
import { bindingOf, hasUnsentDraft, linkBinding, ownerOf, readBinding, useCloudSync, writeBinding } from './cloud/sync'
import { getTree as getCloudTree, renameTree as renameCloudTree } from './cloud/trees'

const Book = lazy(() => import('./components/Book').then((m) => ({ default: m.Book })))
// La carte (et sa bibliothèque) n'est téléchargée que si l'on s'en sert
const MapView = lazy(() => import('./components/MapView').then((m) => ({ default: m.MapView })))

/** Téléphone ou tablette : les raccourcis clavier ne servent à rien. */
const NO_KEYBOARD = window.matchMedia('(hover: none)').matches

/** L'appareil a-t-il du réseau ? */
function useOnline() {
  const [online, set] = useState(navigator.onLine)
  useEffect(() => {
    const on = () => set(navigator.onLine)
    window.addEventListener('online', on)
    window.addEventListener('offline', on)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', on)
    }
  }, [])
  return online
}

const MAX_RECENT = 10
function readRecent(treeId: string): string[] {
  try {
    return JSON.parse(getPref(`recent:${treeId}`) ?? '[]')
  } catch {
    return []
  }
}

export function App() {
  const [db, setDb] = useState<Database | null>(null)
  const [meta, setMeta] = useState({ name: '', encoding: '' })
  /** arbre ouvert dans la bibliothèque locale */
  const [tree, setTree] = useState<TreeInfo | null>(null)
  const [library, setLibrary] = useState<TreeInfo[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string>()
  const [palette, setPalette] = useState(false)
  const [help, setHelp] = useState(false)
  const [appearance, setAppearance] = useState<Appearance>(loadAppearance)
  const [themeOpen, setThemeOpen] = useState(false)
  const [lastPerson, setLastPerson] = useState<string>()
  const [adding, setAdding] = useState(false)
  const [census, setCensus] = useState(false)
  const [entering, setEntering] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [exportChoice, setExportChoice] = useState<number | null>(null)
  const [publishing, setPublishing] = useState(false)
  const [conflictOpen, setConflictOpen] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [proposing, setProposing] = useState(false)
  const [reviewing, setReviewing] = useState(false)
  const [loginOpen, setLoginOpen] = useState(false)
  const [newTreeOpen, setNewTreeOpen] = useState(false)
  /** petit écran : liste des personnes ouverte en tiroir */
  const [listOpen, setListOpen] = useState(false)
  /** dernières personnes consultées dans cet arbre, la plus récente d'abord */
  const [recent, setRecent] = useState<string[]>([])
  const treeInput = useRef<HTMLInputElement>(null)
  const mainRef = useRef<HTMLElement>(null)
  /** mise à jour de l'arbre ouvert depuis un fichier (null : fenêtre fermée) */
  const [reimport, setReimport] = useState<{ file?: File } | null>(null)
  const { user, loading: authLoading, signOut, linkError } = useAuth()
  // Lien de connexion ouvert sur le mauvais appareil, ou expiré : on explique et on propose le code
  useEffect(() => {
    if (linkError) setLoginOpen(true)
  }, [linkError])
  const route = useRoute()
  const online = useOnline()
  const { editor, toasts, dismiss, reset, flush, hasUnsaved } = useEditorState(db, setDb, meta.name, tree?.id ?? null)
  const treeRef = useRef(tree)
  treeRef.current = tree

  // Export : on propose le .zip seulement si des médias sont stockés dans le navigateur
  const startExport = async () => {
    const n = await editor.countLocalMedia()
    if (n && editor.canExport) setExportChoice(n)
    else editor.exportFile('ged')
  }

  const refreshLibrary = useCallback(() => listLocalTrees().then(setLibrary), [])

  const load = useCallback((name: string, text: string, encoding: string) => {
    const parsed = parseGedcom(text)
    if (!parsed.persons.size) throw new Error('Aucun individu trouvé : est-ce bien un fichier GEDCOM ?')
    setDb(parsed)
    setMeta({ name, encoding })
    setError(undefined)
    return parsed
  }, [])

  /** Ouvre un arbre de la bibliothèque (historique vidé ; ses médias, sa dernière personne consultée). */
  const activate = useCallback(
    async (rec: StoredTree, landing?: [string, string?]) => {
      if (treeRef.current && treeRef.current.id !== rec.id) {
        // La dernière modification de l'arbre qu'on quitte est d'abord écrite ; en cas d'échec (message affiché), on y reste
        await flush()
        if (hasUnsaved()) return
      }
      setMediaTree(rec.id)
      const parsed = load(rec.name, rec.text, rec.encoding)
      const { text: _text, ...info } = rec
      setTree(info)
      setPref('tree', rec.id)
      reset(getPref(`dirty:${rec.id}`) === '1')
      const last = getPref(`last:${rec.id}`)
      setLastPerson(last && parsed.persons.has(last) ? last : undefined)
      setRecent(readRecent(rec.id))
      refreshLibrary()
      if (landing) go(...landing)
    },
    [load, reset, refreshLibrary, flush], // eslint-disable-line react-hooks/exhaustive-deps
  )

  // Version en ligne plus récente (ou conflit résolu en sa faveur) : remplace le contenu de l'arbre ouvert
  const replaceText = useCallback(
    async (text: string) => {
      const t = treeRef.current
      if (!t) return
      const rec = await getLocalTree(t.id)
      if (!rec) return
      const next = { ...rec, text, savedAt: Date.now(), persons: parseGedcom(text).persons.size }
      await putLocalTree(next)
      await activate(next)
    },
    [activate],
  )
  // Accès retiré par le propriétaire : l'arbre quitte l'appareil, l'accueil dit pourquoi
  const removeRef = useRef<(localId: string) => Promise<void>>()
  const onRevoked = useCallback(async (localId: string) => {
    const name = treeRef.current?.name
    await removeRef.current?.(localId)
    setError(`« ${name} » n’est plus partagé avec vous : il a été retiré de cet appareil.`)
  }, [])
  const sync = useCloudSync({ db, user, treeId: tree?.id ?? null, replaceText, onRevoked, toast: editor.toast })

  // Le même arbre modifié dans un autre onglet : on reprend sa version, sinon le prochain enregistrement l'écraserait.
  // (Un arbre synchronisé a déjà sa propre détection de conflit.)
  useEffect(() => {
    const on = async (e: StorageEvent) => {
      const t = treeRef.current
      if (!t || e.key !== `genea.saved:${t.id}` || !e.newValue || readBinding(t.id) || hasUnsaved()) return
      const rec = await getLocalTree(t.id)
      if (!rec || treeRef.current?.id !== t.id || hasUnsaved()) return
      await activate(rec)
      editor.toast('Arbre mis à jour depuis un autre onglet')
    }
    window.addEventListener('storage', on)
    return () => window.removeEventListener('storage', on)
  }, [activate]) // eslint-disable-line react-hooks/exhaustive-deps

  /** Ouvre l'arbre d'un lien public (`#/lien/…`) : il est gardé sur l'appareil, en lecture seule. */
  const openLinkTree = async (token: string) => {
    if (opening.current === token) return
    opening.current = token
    setLoading(true)
    try {
      const known = (await listLocalTrees()).find((t) => readBinding(t.id)?.link === token)
      const t = await openLink(token).catch(async (e) => {
        // Sans réseau, la copie déjà reçue s'ouvre quand même
        const rec = known && (await getLocalTree(known.id))
        if (!rec) throw e
        await activate(rec, ['accueil'])
        return undefined
      })
      if (t === undefined) return
      if (t === null) {
        if (known) await removeRef.current?.(known.id)
        throw new Error('Ce lien n’ouvre aucun arbre : l’adresse est incomplète, ou la personne qui l’a créé l’a supprimé.')
      }
      const rec: StoredTree = { id: known?.id ?? newTreeId(), name: t.name, text: t.gedcom, encoding: 'UTF-8', savedAt: Date.now(), persons: t.person_count }
      await putLocalTree(rec)
      writeBinding(rec.id, linkBinding(token, t))
      await activate(rec, ['accueil'])
    } catch (e) {
      const text = frenchError(e)
      setError(text)
      if (treeRef.current) {
        editor.toast(text, { error: true })
        go('accueil')
      } else window.location.hash = ''
    } finally {
      opening.current = undefined
      setLoading(false)
    }
  }
  const opening = useRef<string>()
  const link = route.view === 'lien' ? route.arg ?? '' : undefined
  const linkRef = useRef(link)
  // Lien collé alors que l'application est déjà ouverte
  useEffect(() => {
    if (link !== undefined && linkRef.current !== link) openLinkTree(link)
    linkRef.current = undefined
  }, [link]) // eslint-disable-line react-hooks/exhaustive-deps

  // Au démarrage : reprise de l'ancienne version (un seul arbre), puis réouverture du dernier arbre
  useEffect(() => {
    ;(async () => {
      await migrateLegacy()
      const list = await listLocalTrees()
      setLibrary(list)
      if (linkRef.current) return void (await openLinkTree(linkRef.current))
      const id = getPref('tree')
      const rec = (id && (await getLocalTree(id))) || (list[0] && (await getLocalTree(list[0].id)))
      if (rec) await activate(rec)
    })()
      .catch(() => undefined)
      .finally(() => setLoading(false))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  /** Ajoute un arbre à la bibliothèque à partir d'un fichier .ged / .zip / .gdz, puis l'ouvre. */
  const addTreeFromFile = async (fileName: string, buffer: ArrayBuffer) => {
    setLoading(true)
    setError(undefined)
    // laisse le navigateur afficher « Lecture… » avant le travail bloquant
    await new Promise((r) => setTimeout(r, 20))
    try {
      let gedBuffer = buffer
      let media: { path: string; blob: Blob }[] = []
      if (isZip(buffer)) {
        const archive = readArchive(buffer, fileName)
        gedBuffer = archive.ged
        fileName = archive.gedName
        media = archive.media
      }
      const { text, encoding } = decodeGedcom(gedBuffer)
      const persons = parseGedcom(text).persons.size
      if (!persons) throw new Error(NO_PERSON)
      const rec: StoredTree = { id: newTreeId(), name: fileName.replace(TREE_FILE, ''), text, encoding, savedAt: Date.now(), persons }
      // Médias rangés directement sous le nouvel arbre (sans passer par la synchro de l'arbre précédent)
      for (const m of media) await putMedia(rec.id, m.path, m.blob)
      await putLocalTree(rec)
      await activate(rec, ['accueil'])
      if (media.length) editor.toast(`${media.length} média${media.length > 1 ? 's' : ''} importé${media.length > 1 ? 's' : ''} depuis l’archive`)
      // Connecté : on propose de le sauvegarder aussi dans le compte
      if (user) setPublishing(true)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      editor.toast(e instanceof Error ? e.message : String(e), { error: true })
    } finally {
      setLoading(false)
    }
  }
  const addTreeFile = async (file: File) => addTreeFromFile(file.name, await file.arrayBuffer())

  // Nouvel arbre à partir d'une première personne
  const newTree = async (input: NewPersonInput) => {
    const roots = [freshHeader(), makeNode(0, 'TRLR')]
    const personId = createPerson(buildDatabase(roots), {
      ...input,
      birthDate: toGedcomDate(input.birthDate ?? '').gedcom,
      deathDate: toGedcomDate(input.deathDate ?? '').gedcom,
    })
    const name = [input.given, input.surname].filter((x) => x.trim()).join(' ') || 'Mon arbre'
    const rec: StoredTree = { id: newTreeId(), name: `Arbre de ${name}`, text: serializeAll(roots), encoding: 'UTF-8', savedAt: Date.now(), persons: 1 }
    await putLocalTree(rec)
    setPref(`dirty:${rec.id}`, '1')
    await activate(rec, ['fiche', personId])
  }

  const openLocalTree = async (localId: string) => {
    if (localId === treeRef.current?.id && db) return go('accueil')
    const rec = await getLocalTree(localId)
    if (rec) await activate(rec, ['accueil'])
  }

  // Arbre du compte : ouvert depuis sa copie locale si elle existe, sinon téléchargé dans la bibliothèque
  const openCloudTree = async (cloudId: string) => {
    const local = (await listLocalTrees()).find((t) => readBinding(t.id)?.treeId === cloudId && !readBinding(t.id)?.link)
    if (local) return openLocalTree(local.id)
    const t = await getCloudTree(cloudId)
    const rec: StoredTree = { id: newTreeId(), name: t.name, text: t.gedcom, encoding: 'UTF-8', savedAt: Date.now(), persons: t.person_count }
    await putLocalTree(rec)
    writeBinding(rec.id, bindingOf(t, t.gedcom))
    await activate(rec, ['accueil'])
  }

  /** Renomme l'arbre dans la bibliothèque locale (et dans l'en-tête s'il est ouvert). */
  const renameLocalOnly = async (localId: string, name: string) => {
    await renameLocalTree(localId, name)
    if (localId === treeRef.current?.id) {
      setTree((t) => (t ? { ...t, name } : t))
      setMeta((m) => ({ ...m, name }))
    }
    refreshLibrary()
  }

  const renameLocal = async (localId: string, name: string) => {
    const b = readBinding(localId)
    if (b && canWrite(b)) {
      await renameCloudTree(b.treeId, name).catch(() => undefined)
      if (localId === treeRef.current?.id) sync.rename(name)
      else writeBinding(localId, { ...b, name })
    }
    await renameLocalOnly(localId, name)
  }

  /** Ferme l'arbre ouvert (il reste dans la bibliothèque) et revient à la liste des arbres. */
  const closeTree = async (discard = false) => {
    if (discard) reset()
    else {
      await flush()
      if (hasUnsaved()) return
    }
    setDb(null)
    setTree(null)
    setPref('tree', null)
    setMediaTree('')
    refreshLibrary()
    window.location.hash = ''
  }

  const removeLocal = async (localId: string) => {
    if (localId === treeRef.current?.id) await closeTree(true)
    await deleteLocalTree(localId)
    refreshLibrary()
  }

  removeRef.current = removeLocal

  const libraryActions: LibraryActions = {
    openLocal: openLocalTree,
    openCloud: openCloudTree,
    addFile: addTreeFile,
    newTree,
    renameLocal,
    removeLocal,
    cloudDeleted: (cloudId) => {
      for (const t of library) {
        const b = readBinding(t.id)
        if (b?.treeId !== cloudId || b.link) continue
        // Seul qui pouvait modifier garde sa copie après le départ
        if (!canWrite(b)) removeLocal(t.id)
        else if (t.id === treeRef.current?.id) sync.unbind()
        else writeBinding(t.id, null)
      }
      refreshLibrary()
    },
  }

  const handleSignOut = async () => {
    const saving = sync.status === 'pending' || sync.status === 'saving'
    // Sur un ordinateur partagé, les arbres du compte ne doivent pas rester dans le navigateur ;
    // les arbres jamais sauvegardés en ligne restent, eux, sur l'appareil
    const bound = library.filter((t) => readBinding(t.id) && !readBinding(t.id)!.link)
    await flush()
    const unsent: string[] = []
    for (const t of bound) {
      const b = readBinding(t.id)
      if (isContributor(b) && hasUnsentDraft(b, (await getLocalTree(t.id))?.text ?? '')) unsent.push(`« ${t.name} »`)
    }
    if (bound.length || saving) {
      const text = [
        saving && 'Un enregistrement en ligne est en cours : attendez qu’il se termine pour ne rien perdre.',
        unsent.length > 0 && `Vos modifications sur ${unsent.join(', ')} n’ont pas été proposées : elles seront perdues.`,
        bound.length === 1 && `« ${bound[0].name} » sera retiré de cet appareil ; il reste en ligne.`,
        bound.length > 1 && `Les ${bound.length} arbres de votre compte seront retirés de cet appareil ; ils restent en ligne.`,
      ]
      if (!(await askConfirm('Se déconnecter ?', { text: text.filter(Boolean).join('\n'), confirm: 'Se déconnecter', danger: saving || unsent.length > 0 }))) return
    }
    await signOut()
    if (bound.some((t) => t.id === treeRef.current?.id)) await closeTree(true)
    for (const t of bound) await deleteLocalTree(t.id)
    refreshLibrary()
  }

  useEffect(() => {
    applyAppearance(appearance)
    saveAppearance(appearance)
    // En mode automatique, suivre le passage clair/sombre du système (palettes comprises)
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const on = () => applyAppearance(appearance)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [appearance])

  // Apparence du compte : récupérée à la connexion et au retour sur l'onglet, envoyée si l'appareil est plus récent
  const appearanceRef = useRef(appearance)
  appearanceRef.current = appearance
  useEffect(() => {
    if (!user) return
    let stopped = false
    const syncLook = async () => {
      try {
        const local = appearanceRef.current
        const { remote, localIsNewer } = await pullAppearance(local)
        if (stopped) return
        if (remote) setAppearance(remote)
        else if (localIsNewer) await pushAppearance(local)
      } catch {
        /* hors ligne : l'apparence de l'appareil reste en place */
      }
    }
    syncLook()
    window.addEventListener('focus', syncLook)
    return () => {
      stopped = true
      window.removeEventListener('focus', syncLook)
    }
  }, [user?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const saveLook = (a: Appearance) => {
    if (sameAppearance(a, appearance)) return
    const next = { ...a, updatedAt: Date.now() }
    const previousImage = appearance.imageId
    setAppearance(next)
    if (user)
      pushAppearance(next, previousImage).catch((e) => editor.toast(`Apparence non enregistrée dans le compte : ${frenchError(e)}`, { error: true }))
  }

  // Mémorise la dernière personne consultée
  const known = lastPerson && db?.persons.has(lastPerson) ? lastPerson : undefined
  /** Onglet de la page : le parcours d'une personne est une vue de la carte. */
  const tab = route.view === 'trajet' ? 'carte' : route.view
  const currentId = PERSON_VIEWS.includes(route.view) ? route.arg ?? known ?? (db ? sosaRoot(db)?.id : undefined) : undefined
  useEffect(() => {
    if (db && tree && route.arg && PERSON_VIEWS.includes(route.view) && db.persons.has(route.arg)) {
      setPref(`last:${tree.id}`, route.arg)
      setLastPerson(route.arg)
      const id = route.arg
      setRecent((list) => {
        if (list[0] === id) return list
        const next = [id, ...list.filter((x) => x !== id)].slice(0, MAX_RECENT)
        setPref(`recent:${tree.id}`, JSON.stringify(next))
        return next
      })
    }
  }, [db, route, tree])

  useScrollMemory(mainRef, route, !!db)

  useEffect(() => {
    const p = currentId && db?.persons.get(currentId)
    const page = db && pageTitle(tab)
    document.title = p ? `${p.given} ${p.surname} — Généa` : page ? `${page} — Généa` : 'Généa — explorateur GEDCOM'
  }, [db, currentId, route.view])

  // Déposer un .ged / .zip / .gdz sur l'application ouverte propose de mettre l'arbre à jour
  // (les zones qui gèrent elles-mêmes le dépôt, comme les médias, marquent l'événement comme traité)
  useEffect(() => {
    if (!db) return
    const isTreeFile = (f?: File) => !!f && TREE_FILE.test(f.name)
    const over = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault()
    }
    const drop = (e: DragEvent) => {
      const f = e.dataTransfer?.files[0]
      if (e.defaultPrevented || !isTreeFile(f)) return
      e.preventDefault()
      if (editor.readOnly || isContributor(readBinding(treeRef.current?.id ?? null))) addTreeFile(f!)
      else setReimport({ file: f })
    }
    window.addEventListener('dragover', over)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragover', over)
      window.removeEventListener('drop', drop)
    }
  }, [db, editor.readOnly]) // eslint-disable-line react-hooks/exhaustive-deps

  // Raccourcis clavier
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!db) return
      const target = e.target as HTMLElement
      const inField = target instanceof Element && !!target.closest('input, textarea, select')
      const busy = !!document.querySelector('.modal, .viewer')
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        // Pas de recherche par-dessus une saisie : ouvrir une autre page la ferait perdre
        if (!busy) setPalette(true)
        return
      }
      if ((e.ctrlKey || e.metaKey) && !inField && !busy) {
        const k = e.key.toLowerCase()
        if (k === 'z' && !e.shiftKey) { e.preventDefault(); editor.undo(); return }
        if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); editor.redo(); return }
        if (k === 's') { e.preventDefault(); startExport(); return }
      }
      if (inField || e.ctrlKey || e.metaKey || e.altKey || busy) return
      const p = currentId ? db.persons.get(currentId) : undefined
      const parents = p ? parentsOf(db, p) : undefined
      const actions: Record<string, () => void> = {
        '/': () => setPalette(true),
        '?': () => setHelp(true),
        f: () => p && go('fiche', p.id),
        a: () => p && go('arbre', p.id),
        v: () => p && go('famille', p.id),
        d: () => p && go('descendance', p.id),
        p: () => parents?.father && go(route.view === 'accueil' ? 'fiche' : route.view, parents.father.id),
        m: () => parents?.mother && go(route.view === 'accueil' ? 'fiche' : route.view, parents.mother.id),
        h: () => go('accueil'),
        n: () => !editor.readOnly && setAdding(true),
        l: () => {
          setListOpen(true)
          setTimeout(() => document.getElementById('sidebar-filter')?.focus(), 50)
        },
        Escape: () => setListOpen(false),
      }
      const fn = actions[e.key]
      if (fn) {
        e.preventDefault()
        fn()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [db, currentId, route.view, editor])

  if (!db) {
    return (
      <div className="app-empty">
        {loading && !error ? (
          <div className="loading center">Chargement…</div>
        ) : (
          <Welcome
            onFile={addTreeFromFile}
            onNewTree={newTree}
            loading={loading}
            error={error}
            cloud={
              <>
                {(library.length > 0 || user) && (
                  <section className="welcome-cloud">
                    <div className="welcome-cloud-head">
                      <h2>Mes arbres</h2>
                      {user && (
                        <button className="linklike small" onClick={handleSignOut}>
                          {user.email} · se déconnecter
                        </button>
                      )}
                    </div>
                    <TreeLibrary local={library} actions={libraryActions} />
                  </section>
                )}
                {cloudEnabled && !authLoading && !user && (
                  <p className="welcome-cloud muted">
                    Vous avez un compte ?{' '}
                    <button className="linklike" onClick={() => setLoginOpen(true)}>
                      Connectez-vous
                    </button>{' '}
                    pour retrouver vos arbres sur tous vos appareils.
                  </p>
                )}
              </>
            }
          />
        )}
        {loginOpen && <LoginDialog onClose={() => setLoginOpen(false)} />}
        <DialogHost />
      </div>
    )
  }

  const personRequired = (render: (id: string) => JSX.Element) =>
    currentId && db.persons.has(currentId) ? (
      render(currentId)
    ) : (
      <Empty>
        Cette personne n’est pas (ou plus) dans l’arbre.
        <div className="empty-actions">
          <button className="btn primary" onClick={() => setPalette(true)}>
            <Icon name="search" size={16} /> Rechercher une personne
          </button>
          <a className="btn" href={href('accueil')}>
            Accueil
          </a>
        </div>
      </Empty>
    )

  let page: JSX.Element
  switch (route.view) {
    case 'fiche': page = personRequired((id) => <PersonPage key={id} id={id} />); break
    case 'famille': page = personRequired((id) => <FamilyView key={id} id={id} />); break
    case 'arbre': page = personRequired((id) => <Pedigree id={id} />); break
    case 'descendance': page = personRequired((id) => <Descendants key={id} id={id} />); break
    case 'noms': page = <Surnames name={route.arg} />; break
    case 'lieux': page = <Places place={route.arg} />; break
    case 'metiers': page = <Occupations name={route.arg} />; break
    case 'carte': page = <MapView key={route.arg ?? ''} focus={route.arg} />; break
    case 'frise': page = <Lives key={tree?.id} />; break
    case 'album': page = <Album key={tree?.id} />; break
    case 'livre': page = <Book key={tree?.id} treeId={tree?.id} treeName={tree?.name ?? meta.name} />; break
    case 'sources': page = <Sources id={route.arg} />; break
    case 'parente': page = <Kinship arg={route.arg} currentId={known} />; break
    case 'trajet': page = <MapView key={route.arg ?? ''} personId={route.arg} />; break
    case 'statistiques': page = <Stats arg={route.arg} />; break
    case 'recherche': page = <Research key={tree?.id} treeId={tree?.id} tab={researchTab(route.arg)} about={route.arg?.split(':')[1]} />; break
    // « pistes » : ancienne adresse des prochains actes
    case 'verifier': page = route.arg === 'pistes' ? <Research key={tree?.id} treeId={tree?.id} tab="front" /> : <Checks key={tree?.id} treeId={tree?.id} />; break
    case 'lien': page = <div className="loading center">Chargement…</div>; break
    case 'arbres':
      page = (
        <div className="index-page">
          <div className="toolbar">
            <h1>Mes arbres</h1>
            {user && sync.status === 'local' && (
              <button className="btn" onClick={() => setPublishing(true)}>
                ☁ Sauvegarder l’arbre ouvert en ligne
              </button>
            )}
            {cloudEnabled && !user && (
              <button className="btn" onClick={() => setLoginOpen(true)}>
                Se connecter pour retrouver les arbres du compte
              </button>
            )}
          </div>
          <TreeLibrary local={library} currentLocalId={tree?.id} actions={libraryActions} />
        </div>
      )
      break
    default: page = <Dashboard fileName={meta.name} encoding={meta.encoding} homeId={known} treeId={tree?.id} onReimport={() => setReimport({})} />
  }

  const openShare = () => (sync.binding?.link ? editor.toast('Cet arbre appartient à une autre personne : demandez-lui de le partager avec votre compte.') : sync.binding ? setSharing(true) : setPublishing(true))
  // laisse le menu ou la palette se refermer avant l'aperçu
  const print = () => setTimeout(() => window.print(), 80)
  const viewed = currentId ?? known
  const exportPublic = async () => {
    const ok = await askConfirm('Exporter sans les personnes vivantes', {
      text: 'Pour donner l’arbre à quelqu’un : les personnes nées il y a moins de 100 ans sans décès connu, et celles que rien ne permet de dater, deviennent « Personne vivante », sans date, lieu, note ni source. Le journal de recherche et les énigmes sont retirés. Relisez les notes des personnes décédées : elles peuvent encore citer des vivants.',
      confirm: 'Exporter',
    })
    if (ok) editor.exportFile('public')
  }
  const allCommands: (Command & { edits?: boolean; direct?: boolean; exports?: boolean })[] = [
    { label: 'Nouvelle personne', words: 'ajouter créer', icon: 'plus', edits: true, run: () => setAdding(true) },
    { label: 'Saisir un acte', words: 'naissance mariage décès baptême témoins parrain image', icon: 'edit', edits: true, run: () => setEntering(true) },
    { label: 'Saisir un recensement', words: 'foyer ménage dénombrement famille', icon: 'edit', edits: true, run: () => setCensus(true) },
    { label: 'Lien de parenté', words: 'cousin relation', icon: 'link', run: () => go('parente', kinshipArg(undefined, viewed)) },
    { label: 'Vérifier l’arbre', words: 'verifier incohérences erreurs doublons', icon: 'check', run: () => go('verifier') },
    { label: 'Prochains actes à trouver', words: 'pistes recherche archives ancêtres parents', icon: 'search', run: () => go('recherche') },
    { label: 'Actes manquants', words: 'archives naissance mariage décès sources', icon: 'search', run: () => go('recherche', 'actes') },
    { label: 'Sites d’archives en ligne', words: 'départementales actes à chercher commune', icon: 'search', run: () => go('recherche', 'sites') },
    { label: 'Recensements à trouver', words: 'foyer années manquants dénombrement', icon: 'search', run: () => go('recherche', 'recensements') },
    { label: 'Questions à la famille', words: 'demander imprimer envoyer proches e-mail', icon: 'help', run: () => go('recherche', viewed ? `questions:${viewed}` : 'questions') },
    { label: 'Énigmes', words: 'hypothèses indices question', icon: 'help', run: () => go('recherche', 'enigmes') },
    { label: 'Lacunes', words: 'informations manquantes compléter tableau csv', icon: 'list', run: () => go('recherche', 'lacunes') },
    { label: 'Journal de recherche', words: 'registres lus archives', icon: 'edit', run: () => go('recherche', 'journal') },
    { label: 'Statistiques', words: 'âges prénoms familles distances mois', icon: 'list', run: () => go('statistiques') },
    { label: 'Famille sur un plan', words: 'parents enfants fratrie conjoints vue', icon: 'person', run: () => go('famille', viewed) },
    { label: 'Frise des vies', words: 'chronologie époque histoire dates événements', icon: 'list', run: () => go('frise') },
    { label: 'Album', words: 'photos actes documents images médias', icon: 'list', run: () => go('album') },
    { label: 'Livre de famille', words: 'imprimer pdf offrir', icon: 'print', run: () => go('livre') },
    { label: 'Roue d’ascendance', words: 'éventail cercle ancêtres', icon: 'up', run: () => openAncestry('roue', viewed) },
    { label: 'Liste d’ascendance', words: 'sosa imprimer ancêtres', icon: 'list', run: () => openAncestry('liste', viewed) },
    { label: 'Historique', words: 'versions restaurer annuler', icon: 'undo', edits: true, run: () => setHistoryOpen(true) },
    { label: 'Exporter sans les personnes vivantes', words: 'partager vie privée gedcom', icon: 'download', exports: true, run: exportPublic },
    { label: 'Exporter l’arbre', words: 'télécharger sauvegarder gedcom zip', icon: 'download', exports: true, run: startExport },
    { label: 'Mettre à jour depuis un fichier', words: 'importer gedcom', icon: 'redo', edits: true, direct: true, run: () => setReimport({}) },
    { label: 'Imprimer la page', words: 'pdf', icon: 'print', exports: true, run: print },
    { label: 'Mes arbres', words: 'bibliothèque changer', icon: 'list', run: () => go('arbres') },
    { label: 'Apparence', words: 'thème sombre clair couleurs fond', icon: 'palette', run: () => setThemeOpen(true) },
    { label: 'Raccourcis clavier', words: 'aide', icon: 'help', run: () => setHelp(true) },
  ]
  const contributor = isContributor(sync.binding)
  const commands = allCommands.filter((c) => !(c.icon === 'help' && c.words === 'aide' && NO_KEYBOARD) && !(c.edits && editor.readOnly) && !(c.direct && contributor) && !(c.exports && !editor.canExport))
  const role = sync.binding?.role
  const unsent = contributor && !!db && hasUnsentDraft(sync.binding, serializeAll(db.roots))
  const toPropose = contributor ? proposeLabel(sync.draft, sync.binding?.sent, unsent) : undefined

  return (
    <DbContext.Provider value={db}>
      <EditorContext.Provider value={editor}>
      <FavoritesProvider treeId={tree?.id ?? null}>
      <div className={`app${editor.readOnly ? ' read-only' : ''}${contributor ? ' contributor' : ''}${editor.canExport ? '' : ' no-export'}`}>
        <header className="topbar">
          <button className="iconbtn list-btn" onClick={() => setListOpen(true)} title="Liste des personnes" aria-label="Liste des personnes">
            <Icon name="list" />
          </button>
          <a className="brand" href={href('accueil')}>
            🌳 <span>Généa</span>
          </a>
          <Menu
            className="treeswitch"
            buttonClass="treeswitch-btn"
            menuClass="treeswitch-menu"
            label="Changer d’arbre"
            button={
              <>
                <span className="treeswitch-name">{tree?.name ?? meta.name}</span> ▾
              </>
            }
          >
            <div className="account-email">Arbres sur cet appareil</div>
            {library.map((t) => (
              <button key={t.id} className={t.id === tree?.id ? 'on' : ''} onClick={() => openLocalTree(t.id)}>
                {t.name} <span className="muted small">· {t.persons.toLocaleString('fr-FR')}</span>
                {readBinding(t.id) && <span className="muted small"> ☁</span>}
              </button>
            ))}
            <div className="menu-sep" />
            <button onClick={() => treeInput.current?.click()}>Ajouter un arbre (.ged, .zip, .gdz)…</button>
            <button onClick={() => setNewTreeOpen(true)}>Nouvel arbre vide…</button>
            <a href={href('arbres')}>Tous mes arbres{user ? ' (dont ceux du compte)' : ''}</a>
          </Menu>
          <input
            ref={treeInput}
            type="file"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (f) addTreeFile(f)
            }}
          />
          <Tabs tab={tab} personId={currentId} />
          <button className="searchbtn" onClick={() => setPalette(true)} title="Rechercher (Ctrl+K ou /)" aria-label="Rechercher">
            <Icon name="search" size={16} /> <span className="searchbtn-label">Rechercher…</span> <kbd>Ctrl K</kbd>
          </button>
          {!online && (!sync.binding || sync.status !== 'offline') && (
            <span className="offline-badge" title="Pas de réseau : l’arbre reste consultable et modifiable sur cet appareil. Le fond de carte et les documents jamais ouverts ici attendront le retour du réseau.">
              Hors connexion
            </span>
          )}
          <div className="edit-tools">
            {sync.binding?.link && (
              <span className="tree-badge role-badge" title="Arbre ouvert par un lien public : lecture seule, sans les personnes vivantes">
                Lecture seule
              </span>
            )}
            {role && role !== 'owner' && role !== 'editor' && !toPropose && !sync.binding?.link && (
              <button className="tree-badge role-badge" onClick={openShare} title={`${GUEST_ROLES[role].help} Partagé par ${sync.binding?.ownerEmail ?? 'un autre compte'}.`}>
                {GUEST_ROLES[role].label}
              </button>
            )}
            {toPropose && (
              <button className={`btn small ${unsent || toPropose === ANSWER ? 'primary' : ''}`} onClick={() => setProposing(true)}>
                {toPropose}
              </button>
            )}
            {sync.waiting > 0 && (
              <button className="btn small primary" onClick={() => setReviewing(true)} title="Modifications proposées par des contributeurs">
                À valider ({sync.waiting})
              </button>
            )}
            <button className="iconbtn edit-only" onClick={editor.undo} disabled={!editor.canUndo} title="Annuler (Ctrl+Z)" aria-label="Annuler">
              <Icon name="undo" />
            </button>
            <button className="iconbtn edit-only" onClick={editor.redo} disabled={!editor.canRedo} title="Rétablir (Ctrl+Y)" aria-label="Rétablir">
              <Icon name="redo" />
            </button>
            <button className="btn small add-btn edit-only" onClick={() => setAdding(true)} title="Nouvelle personne (N)">
              <Icon name="plus" size={15} /> Personne
            </button>
            <button className={`btn small export-btn export-only ${editor.dirty ? 'primary' : ''}`} onClick={startExport} title={editor.dirty ? 'Modifications pas encore exportées : télécharger le fichier (Ctrl+S)' : 'Télécharger le fichier (Ctrl+S)'}>
              <Icon name="download" size={15} /> Exporter{editor.dirty && <span className="dirty-dot" />}
            </button>
          </div>
          <AccountMenu
            status={sync.status}
            draft={contributor && sync.draft.length > 0}
            hasTree
            onPublish={() => setPublishing(true)}
            onConflict={() => setConflictOpen(true)}
            onSignOut={handleSignOut}
          />
          <button className="iconbtn wide-only" onClick={() => setThemeOpen(true)} title="Apparence : thème, couleurs, fond d’écran" aria-label="Apparence">
            <Icon name="palette" />
          </button>
          <button className="iconbtn wide-only" onClick={() => setHelp(true)} title="Raccourcis clavier (?)" aria-label="Raccourcis clavier">
            <Icon name="help" />
          </button>
          <Menu button={<Icon name="more" />} label="Menu : fichier, partage, impression">
            <div className="account-email">{tree?.name ?? meta.name}</div>
            <button className="edit-only" onClick={() => setAdding(true)}>Nouvelle personne…</button>
            <button className="edit-only direct-only" onClick={() => setReimport({})}>Mettre à jour depuis un fichier…</button>
            <button className="export-only" onClick={startExport}>
              Exporter…{editor.dirty && <span className="muted small"> modifications non exportées</span>}
            </button>
            <button className="export-only" onClick={exportPublic}>Exporter sans les vivants…</button>
            <button className="edit-only" onClick={() => setHistoryOpen(true)}>Historique…</button>
            {/* Un arbre doit d'abord être enregistré en ligne pour être partagé */}
            {user && <button onClick={openShare}>Partager…</button>}
            {/* Sur téléphone, le bouton de la barre du haut laisse sa place au nom de l'arbre */}
            {cloudEnabled && !authLoading && !user && (
              <button className="narrow-only" onClick={() => setLoginOpen(true)}>
                Se connecter…
              </button>
            )}
            <button className="export-only" onClick={print}>Imprimer la page</button>
            <div className="menu-sep" />
            <button onClick={() => setThemeOpen(true)}>Apparence…</button>
            <button className="keys-only" onClick={() => setHelp(true)}>Raccourcis clavier</button>
            <a href={href('arbres')}>Mes arbres</a>
            <button onClick={() => closeTree()}>Fermer l’arbre</button>
          </Menu>
        </header>
        <div className="body">
          <Sidebar currentId={currentId} view={route.view} open={listOpen} onClose={() => setListOpen(false)} />
          <main className="main" ref={mainRef}>
            <ErrorBoundary resetKey={`${tree?.id}/${route.view}/${route.arg ?? ''}`}>
              <Suspense fallback={<div className="loading center">Chargement…</div>}>{page}</Suspense>
            </ErrorBoundary>
          </main>
        </div>
        <BottomNav tab={tab} personId={currentId} onList={() => setListOpen(true)} />
        {palette && <Palette recent={recent.filter((id) => id !== currentId)} commands={commands} onClose={() => setPalette(false)} />}
        {reimport && (
          <ReimportDialog
            initialFile={reimport.file}
            onAddAsNew={(f) => {
              setReimport(null)
              addTreeFile(f)
            }}
            onClose={() => setReimport(null)}
          />
        )}
        {loginOpen && <LoginDialog onClose={() => setLoginOpen(false)} />}
        {publishing && (
          <PublishDialog
            defaultName={(tree?.name ?? meta.name).replace(TREE_FILE, '')}
            onPublish={async (name) => {
              await sync.publish(name)
              // Le nom choisi vaut aussi pour la copie locale (sinon elle garde le nom du fichier importé)
              const localId = treeRef.current?.id
              if (localId && name !== treeRef.current?.name) await renameLocalOnly(localId, name)
              editor.toast(`« ${name} » est enregistré dans votre compte`)
            }}
            onClose={() => setPublishing(false)}
          />
        )}
        {sharing && sync.binding && user && (
          <ShareDialog
            treeId={sync.binding.treeId}
            name={tree?.name ?? sync.binding.name}
            isOwner={ownerOf(sync.binding, user) === user.id}
            ownerEmail={sync.binding.ownerEmail}
            onLeft={() => {
              if (!canWrite(sync.binding) && tree) return void removeLocal(tree.id)
              sync.unbind()
              editor.toast('Vous avez quitté cet arbre partagé : il reste sur cet appareil.')
            }}
            onClose={() => setSharing(false)}
          />
        )}
        {proposing && contributor && (
          <ProposeDialog
            draft={sync.draft}
            sent={sync.binding?.sent}
            unsent={unsent}
            onSend={async (message) => {
              await sync.propose(message)
              editor.toast('Proposition envoyée : vous verrez ici la réponse.')
            }}
            onWithdraw={async (discard) => {
              await sync.withdraw(discard)
              editor.toast(discard ? 'Modifications abandonnées' : 'Proposition retirée : vos modifications restent dans votre brouillon.')
            }}
            onClose={() => {
              setProposing(false)
              sync.markSeen()
            }}
          />
        )}
        {reviewing && sync.binding && user && canWrite(sync.binding) && (
          <ReviewDialog
            treeId={sync.binding.treeId}
            ownerId={ownerOf(sync.binding, user)}
            onAccept={sync.accept}
            onDone={(text, missing) => {
              sync.recheck()
              editor.toast(text)
              if (missing?.length) editor.toast(`Document${missing.length > 1 ? 's' : ''} introuvable${missing.length > 1 ? 's' : ''} : ${missing.join(', ')}`, { error: true })
            }}
            onClose={() => setReviewing(false)}
          />
        )}
        {conflictOpen && (
          <ConflictDialog
            onClose={() => setConflictOpen(false)}
            onReload={async () => {
              setConflictOpen(false)
              // La version écartée reste dans l'historique
              if (db && tree) await addVersion(tree.id, 'version en ligne chargée', serializeAll(db.roots), db.persons.size).catch(() => undefined)
              await sync.reloadRemote()
              editor.toast('Version en ligne chargée')
            }}
            onOverwrite={async () => {
              setConflictOpen(false)
              if (tree && sync.binding) {
                const online = await getCloudTree(sync.binding.treeId).catch(() => null)
                if (online) await addVersion(tree.id, 'version en ligne remplacée par celle de cet appareil', online.gedcom, online.person_count).catch(() => undefined)
              }
              await sync.overwrite()
              editor.toast('Version de ce navigateur enregistrée en ligne')
            }}
          />
        )}
        {newTreeOpen && <NewTreeDialog onCreate={newTree} onClose={() => setNewTreeOpen(false)} />}
        {historyOpen && <HistoryDialog treeId={tree?.id} onClose={() => setHistoryOpen(false)} />}
        {entering && <ActDialog start={{ personId: currentId }} onClose={() => setEntering(false)} onSaved={(id) => go('fiche', id)} />}
        {census && <CensusDialog start={{ members: [] }} onClose={() => setCensus(false)} onSaved={(id) => go('fiche', id)} />}
        {adding && <AddPersonDialog relation="none" onClose={() => setAdding(false)} />}
        {exportChoice !== null && (
          <Modal title="Exporter l’arbre" onClose={() => setExportChoice(null)}>
              <button className="export-choice" autoFocus onClick={() => (setExportChoice(null), editor.exportFile('zip'))}>
                <b>Archive {db?.v7 ? 'GEDZIP (.gdz)' : '.zip'} complète</b>
                <span>Arbre + {exportChoice} photo{exportChoice > 1 ? 's' : ''} / document{exportChoice > 1 ? 's' : ''}. Pour sauvegarder ou rouvrir ici plus tard.</span>
              </button>
              <button className="export-choice" onClick={() => (setExportChoice(null), editor.exportFile('ged'))}>
                <b>Fichier .ged seul</b>
                <span>Pour réimporter dans Filae ou un autre logiciel (les photos ajoutées ici n’y seront pas incluses).</span>
              </button>
          </Modal>
        )}
        <div className="toasts" role="status" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className={`toast ${t.error ? 'error' : ''}`}>
              <span>{t.text}</span>
              {t.undoable && (
                <button className="linklike" onClick={() => (editor.undo(), dismiss(t.id))}>
                  Annuler
                </button>
              )}
            </div>
          ))}
        </div>
        {themeOpen && (
          <ThemeDialog
            value={appearance}
            signedIn={!!user}
            onSave={(a) => {
              saveLook(a)
              setThemeOpen(false)
            }}
            onClose={() => setThemeOpen(false)}
          />
        )}
        {help && (
          <Modal title="Raccourcis clavier" onClose={() => setHelp(false)}>
              <dl className="help-keys">
                <dt><kbd>/</kbd> ou <kbd>Ctrl</kbd>+<kbd>K</kbd></dt><dd>Rechercher une personne, un nom, un lieu, une action</dd>
                <dt><kbd>L</kbd></dt><dd>Filtrer la liste de gauche (puis <kbd>↑</kbd> <kbd>↓</kbd> <kbd>↵</kbd>)</dd>
                <dt><kbd>F</kbd> / <kbd>V</kbd> / <kbd>A</kbd> / <kbd>D</kbd></dt><dd>Fiche / Famille / Ascendance / Descendance</dd>
                <dt><kbd>P</kbd> / <kbd>M</kbd></dt><dd>Aller au père / à la mère</dd>
                <dt><kbd>H</kbd></dt><dd>Accueil</dd>
                <dt><kbd>Alt</kbd>+<kbd>←</kbd></dt><dd>Revenir à la page précédente</dd>
                <dt><kbd>E</kbd></dt><dd>Modifier l’identité (sur une fiche)</dd>
                <dt><kbd>N</kbd></dt><dd>Nouvelle personne</dd>
                <dt><kbd>Ctrl</kbd>+<kbd>Z</kbd> / <kbd>Ctrl</kbd>+<kbd>Y</kbd></dt><dd>Annuler / rétablir</dd>
                <dt><kbd>Ctrl</kbd>+<kbd>S</kbd></dt><dd>Exporter le fichier .ged</dd>
                <dt><kbd>Ctrl</kbd>+<kbd>↵</kbd></dt><dd>Valider la fenêtre ouverte</dd>
              </dl>
          </Modal>
        )}
        <DialogHost />
      </div>
      </FavoritesProvider>
      </EditorContext.Provider>
    </DbContext.Provider>
  )
}
