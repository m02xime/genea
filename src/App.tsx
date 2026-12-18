import { useCallback, useEffect, useRef, useState } from 'react'
import { Dashboard } from './components/Dashboard'
import { ReimportDialog } from './components/ReimportDialog'
import { AddPersonDialog } from './components/EditDialogs'
import { Descendants } from './components/Descendants'
import { Places, Sources, Surnames } from './components/Indexes'
import { MapView } from './components/MapView'
import { Palette } from './components/Palette'
import { Pedigree } from './components/Pedigree'
import { PersonPage } from './components/PersonPage'
import { Sidebar } from './components/Sidebar'
import { Welcome } from './components/Welcome'
import { ThemeDialog } from './components/ThemeDialog'
import { Occupations } from './components/Occupations'
import { applyAppearance, loadAppearance, sameAppearance, saveAppearance, type Appearance } from './theme'
import { pullAppearance, pushAppearance } from './cloud/appearance'
import { frenchError } from './cloud/errors'
import { AddTreeButtons, TreeLibrary, type LibraryActions } from './components/TreeLibrary'
import { DbContext, Empty } from './components/common'
import { decodeGedcom } from './gedcom/decode'
import { toGedcomDate } from './gedcom/dateInput'
import { createPerson, freshHeader, type NewPersonInput } from './gedcom/edit'
import { buildDatabase, parentsOf, parseGedcom, type Database } from './gedcom/model'
import { makeNode, serializeAll } from './gedcom/parse'
import { EditorContext, useEditorState } from './editor'
import { isZip, NO_PERSON, readArchive, TREE_FILE } from './archive'
import { setMediaTree } from './media'
import { go, href, useRoute } from './router'
import {
  deleteLocalTree, getLocalTree, getPref, listLocalTrees, migrateLegacy, newTreeId, putLocalTree, putMedia, renameLocalTree, setPref,
  type StoredTree, type TreeInfo,
} from './storage'
import { useAuth } from './cloud/auth'
import { AccountMenu, ConflictDialog, LoginDialog, PublishDialog, ShareDialog } from './cloud/CloudUI'
import { cloudEnabled } from './cloud/supabase'
import { FavoritesProvider } from './favorites'
import { hashText, ownerOf, readBinding, useCloudSync, writeBinding } from './cloud/sync'
import { getTree as getCloudTree, renameTree as renameCloudTree } from './cloud/trees'

const PERSON_VIEWS = ['fiche', 'arbre', 'descendance']

const TABS: [string, string][] = [
  ['accueil', 'Accueil'],
  ['fiche', 'Fiche'],
  ['arbre', 'Ascendance'],
  ['descendance', 'Descendance'],
  ['noms', 'Patronymes'],
  ['lieux', 'Lieux'],
  ['metiers', 'Métiers'],
  ['carte', 'Carte'],
  ['sources', 'Sources'],
]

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
  const [exportChoice, setExportChoice] = useState<number | null>(null)
  const [publishing, setPublishing] = useState(false)
  const [conflictOpen, setConflictOpen] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [loginOpen, setLoginOpen] = useState(false)
  const [fileMenu, setFileMenu] = useState(false)
  const [treeMenu, setTreeMenu] = useState(false)
  /** mise à jour de l'arbre ouvert depuis un fichier (null : fenêtre fermée) */
  const [reimport, setReimport] = useState<{ file?: File } | null>(null)
  const { user, loading: authLoading, signOut, linkError } = useAuth()
  // Lien de connexion ouvert sur le mauvais appareil, ou expiré : on explique et on propose le code
  useEffect(() => {
    if (linkError) setLoginOpen(true)
  }, [linkError])
  const route = useRoute()
  const { editor, toasts, dismiss, reset } = useEditorState(db, setDb, meta.name, tree?.id ?? null)
  const treeRef = useRef(tree)
  treeRef.current = tree

  // Export : on propose le .zip seulement si des médias sont stockés dans le navigateur
  const startExport = async () => {
    const n = await editor.countLocalMedia()
    if (n) setExportChoice(n)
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
      setMediaTree(rec.id)
      const parsed = load(rec.name, rec.text, rec.encoding)
      const { text: _text, ...info } = rec
      setTree(info)
      setPref('tree', rec.id)
      reset(getPref(`dirty:${rec.id}`) === '1')
      const last = getPref(`last:${rec.id}`)
      setLastPerson(last && parsed.persons.has(last) ? last : undefined)
      setTreeMenu(false)
      refreshLibrary()
      if (landing) go(...landing)
    },
    [load, reset, refreshLibrary],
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
  const sync = useCloudSync({ db, user, treeId: tree?.id ?? null, replaceText, toast: editor.toast })

  // Au démarrage : reprise de l'ancienne version (un seul arbre), puis réouverture du dernier arbre
  useEffect(() => {
    ;(async () => {
      await migrateLegacy()
      const list = await listLocalTrees()
      setLibrary(list)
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
    const local = (await listLocalTrees()).find((t) => readBinding(t.id)?.treeId === cloudId)
    if (local) return openLocalTree(local.id)
    const t = await getCloudTree(cloudId)
    const rec: StoredTree = { id: newTreeId(), name: t.name, text: t.gedcom, encoding: 'UTF-8', savedAt: Date.now(), persons: t.person_count }
    await putLocalTree(rec)
    writeBinding(rec.id, { treeId: t.id, ownerId: t.owner, ownerEmail: t.owner_email, name: t.name, version: t.version, syncedHash: hashText(t.gedcom) })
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
    if (b) {
      await renameCloudTree(b.treeId, name).catch(() => undefined)
      if (localId === treeRef.current?.id) sync.rename(name)
      else writeBinding(localId, { ...b, name })
    }
    await renameLocalOnly(localId, name)
  }

  /** Ferme l'arbre ouvert (il reste dans la bibliothèque) et revient à la liste des arbres. */
  const closeTree = () => {
    setDb(null)
    setTree(null)
    setPref('tree', null)
    setMediaTree('')
    refreshLibrary()
    window.location.hash = ''
  }

  const removeLocal = async (localId: string) => {
    if (localId === treeRef.current?.id) closeTree()
    await deleteLocalTree(localId)
    refreshLibrary()
  }

  const libraryActions: LibraryActions = {
    openLocal: openLocalTree,
    openCloud: openCloudTree,
    addFile: addTreeFile,
    newTree,
    renameLocal,
    removeLocal,
    cloudDeleted: (cloudId) => {
      for (const t of library) {
        if (readBinding(t.id)?.treeId !== cloudId) continue
        if (t.id === treeRef.current?.id) sync.unbind()
        else writeBinding(t.id, null)
      }
      refreshLibrary()
    },
  }

  const handleSignOut = async () => {
    if ((sync.status === 'pending' || sync.status === 'saving') && !window.confirm('Un enregistrement est en cours. Se déconnecter quand même ?')) return
    // Sur un ordinateur partagé, les arbres du compte ne doivent pas rester dans le navigateur ;
    // les arbres jamais sauvegardés en ligne restent, eux, sur l'appareil
    const bound = library.filter((t) => readBinding(t.id))
    if (bound.length && !window.confirm(`Les ${bound.length} arbre(s) de votre compte seront retirés de cet appareil (ils restent en ligne). Continuer ?`)) return
    await signOut()
    if (bound.some((t) => t.id === treeRef.current?.id)) closeTree()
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
  const currentId = PERSON_VIEWS.includes(route.view) ? route.arg ?? lastPerson : undefined
  useEffect(() => {
    if (db && tree && route.arg && PERSON_VIEWS.includes(route.view) && db.persons.has(route.arg)) {
      setPref(`last:${tree.id}`, route.arg)
      setLastPerson(route.arg)
    }
  }, [db, route, tree])

  useEffect(() => {
    const p = currentId && db?.persons.get(currentId)
    document.title = p ? `${p.given} ${p.surname} — Généa` : 'Généa — explorateur GEDCOM'
  }, [db, currentId])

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
      setReimport({ file: f })
    }
    window.addEventListener('dragover', over)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragover', over)
      window.removeEventListener('drop', drop)
    }
  }, [db])

  // Raccourcis clavier
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!db) return
      const target = e.target as HTMLElement
      const inField = target instanceof Element && !!target.closest('input, textarea, select')
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPalette(true)
        return
      }
      if ((e.ctrlKey || e.metaKey) && !inField && !document.querySelector('.modal')) {
        const k = e.key.toLowerCase()
        if (k === 'z' && !e.shiftKey) { e.preventDefault(); editor.undo(); return }
        if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); editor.redo(); return }
        if (k === 's') { e.preventDefault(); startExport(); return }
      }
      if (inField || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('.modal')) return
      const p = currentId ? db.persons.get(currentId) : undefined
      const parents = p ? parentsOf(db, p) : undefined
      const actions: Record<string, () => void> = {
        '/': () => setPalette(true),
        '?': () => setHelp((h) => !h),
        f: () => p && go('fiche', p.id),
        a: () => p && go('arbre', p.id),
        d: () => p && go('descendance', p.id),
        p: () => parents?.father && go(route.view === 'accueil' ? 'fiche' : route.view, parents.father.id),
        m: () => parents?.mother && go(route.view === 'accueil' ? 'fiche' : route.view, parents.mother.id),
        h: () => go('accueil'),
        n: () => setAdding(true),
        l: () => document.getElementById('sidebar-filter')?.focus(),
        Escape: () => setHelp(false),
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
      </div>
    )
  }

  const personRequired = (render: (id: string) => JSX.Element) =>
    currentId && db.persons.has(currentId) ? (
      render(currentId)
    ) : (
      <Empty>Choisissez une personne dans la liste à gauche, ou appuyez sur <kbd>/</kbd> pour rechercher.</Empty>
    )

  let page: JSX.Element
  switch (route.view) {
    case 'fiche': page = personRequired((id) => <PersonPage key={id} id={id} />); break
    case 'arbre': page = personRequired((id) => <Pedigree id={id} />); break
    case 'descendance': page = personRequired((id) => <Descendants key={id} id={id} />); break
    case 'noms': page = <Surnames name={route.arg} />; break
    case 'lieux': page = <Places place={route.arg} />; break
    case 'metiers': page = <Occupations name={route.arg} />; break
    case 'carte': page = <MapView key={route.arg ?? ''} focus={route.arg} />; break
    case 'sources': page = <Sources id={route.arg} />; break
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
                👤 Se connecter pour retrouver les arbres du compte
              </button>
            )}
          </div>
          <TreeLibrary local={library} currentLocalId={tree?.id} actions={libraryActions} />
        </div>
      )
      break
    default: page = <Dashboard fileName={meta.name} encoding={meta.encoding} homeId={lastPerson} onReimport={() => setReimport({})} />
  }

  return (
    <DbContext.Provider value={db}>
      <EditorContext.Provider value={editor}>
      <FavoritesProvider treeId={tree?.id ?? null}>
      <div className="app">
        <header className="topbar">
          <a className="brand" href={href('accueil')}>
            🌳 <span>Généa</span>
          </a>
          <div className="treeswitch">
            <button className="treeswitch-btn" onClick={() => setTreeMenu(!treeMenu)} title="Changer d’arbre">
              <span className="treeswitch-name">{tree?.name ?? meta.name}</span> ▾
            </button>
            {treeMenu && (
              <div className="account-menu treeswitch-menu" onMouseLeave={() => setTreeMenu(false)}>
                <div className="account-email">Arbres sur cet appareil</div>
                {library.map((t) => (
                  <button key={t.id} className={t.id === tree?.id ? 'on' : ''} onClick={() => openLocalTree(t.id)}>
                    {t.id === tree?.id ? '✓' : '🌳'} {t.name} <span className="muted small">· {t.persons.toLocaleString('fr-FR')}</span>
                    {readBinding(t.id) && <span className="muted small"> ☁</span>}
                  </button>
                ))}
                <a href={href('arbres')} onClick={() => setTreeMenu(false)}>
                  🗂 Tous mes arbres{user ? ' (dont ceux du compte)' : ''}…
                </a>
                <div className="treeswitch-add">
                  <AddTreeButtons actions={libraryActions} compact />
                </div>
              </div>
            )}
          </div>
          <nav className="tabs">
            {TABS.map(([v, label]) => (
              <a
                key={v}
                className={route.view === v ? 'on' : ''}
                href={PERSON_VIEWS.includes(v) && currentId ? href(v, currentId) : href(v)}
              >
                {label}
              </a>
            ))}
          </nav>
          <button className="searchbtn" onClick={() => setPalette(true)}>
            🔍 <span className="searchbtn-label">Rechercher…</span> <kbd>Ctrl K</kbd>
          </button>
          <div className="edit-tools">
            <button className="iconbtn" onClick={editor.undo} disabled={!editor.canUndo} title="Annuler (Ctrl+Z)">
              ↶
            </button>
            <button className="iconbtn" onClick={editor.redo} disabled={!editor.canRedo} title="Rétablir (Ctrl+Y)">
              ↷
            </button>
            <button className="btn small" onClick={() => setAdding(true)} title="Nouvelle personne (N)">
              + Personne
            </button>
            <button className={`btn small ${editor.dirty ? 'primary' : ''}`} onClick={startExport} title="Télécharger le fichier modifié (Ctrl+S)">
              💾 Exporter{editor.dirty && <span className="dirty-dot" />}
            </button>
          </div>
          <AccountMenu
            status={sync.status}
            hasTree
            onPublish={() => setPublishing(true)}
            onConflict={() => setConflictOpen(true)}
            onSignOut={handleSignOut}
          />
          <button className="iconbtn" onClick={() => setThemeOpen(true)} title="Apparence : thème, couleurs, fond d’écran">
            🎨
          </button>
          <button className="iconbtn" onClick={() => setHelp(true)} title="Raccourcis clavier (?)">
            ⌨
          </button>
          <div className="filemenu">
            <button className="iconbtn" onClick={() => setFileMenu(!fileMenu)} title="Fichier : mettre à jour, exporter, fermer l’arbre">
              📂
            </button>
            {fileMenu && (
              <div className="account-menu" onMouseLeave={() => setFileMenu(false)}>
                <div className="account-email">{tree?.name ?? meta.name}</div>
                <button onClick={() => (setFileMenu(false), setReimport({}))}>⟳ Mettre à jour depuis un fichier…</button>
                {user && (
                  // Un arbre doit d'abord être enregistré en ligne pour être partagé
                  <button onClick={() => (setFileMenu(false), sync.binding ? setSharing(true) : setPublishing(true))}>👥 Partager…</button>
                )}
                <button onClick={() => (setFileMenu(false), startExport())}>💾 Exporter</button>
                <a href={href('arbres')} onClick={() => setFileMenu(false)}>
                  🗂 Mes arbres
                </a>
                <button onClick={() => (setFileMenu(false), closeTree())}>📂 Fermer l’arbre</button>
              </div>
            )}
          </div>
        </header>
        <div className="body">
          <Sidebar currentId={currentId} view={route.view} />
          <main className="main">{page}</main>
        </div>
        {palette && <Palette onClose={() => setPalette(false)} />}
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
              sync.unbind()
              editor.toast('Vous avez quitté cet arbre partagé : il reste sur cet appareil.')
            }}
            onClose={() => setSharing(false)}
          />
        )}
        {conflictOpen && (
          <ConflictDialog
            onClose={() => setConflictOpen(false)}
            onReload={async () => {
              setConflictOpen(false)
              await sync.reloadRemote()
              editor.toast('Version en ligne chargée')
            }}
            onOverwrite={async () => {
              setConflictOpen(false)
              await sync.overwrite()
              editor.toast('Version de ce navigateur enregistrée en ligne')
            }}
          />
        )}
        {adding && <AddPersonDialog relation="none" onClose={() => setAdding(false)} />}
        {exportChoice !== null && (
          <div className="palette-backdrop" onMouseDown={() => setExportChoice(null)}>
            <div className="help-box export-box" onMouseDown={(e) => e.stopPropagation()}>
              <h2>Exporter l’arbre</h2>
              <button className="export-choice" autoFocus onClick={() => (setExportChoice(null), editor.exportFile('zip'))}>
                <b>📦 Archive {db?.v7 ? 'GEDZIP (.gdz)' : '.zip'} complète</b>
                <span>Arbre + {exportChoice} photo{exportChoice > 1 ? 's' : ''} / document{exportChoice > 1 ? 's' : ''}. Pour sauvegarder ou rouvrir ici plus tard.</span>
              </button>
              <button className="export-choice" onClick={() => (setExportChoice(null), editor.exportFile('ged'))}>
                <b>📄 Fichier .ged seul</b>
                <span>Pour réimporter dans Filae ou un autre logiciel (les photos ajoutées ici n’y seront pas incluses).</span>
              </button>
            </div>
          </div>
        )}
        <div className="toasts">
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
          <div className="palette-backdrop" onMouseDown={() => setHelp(false)}>
            <div className="help-box" onMouseDown={(e) => e.stopPropagation()}>
              <h2>Raccourcis clavier</h2>
              <dl>
                <dt><kbd>/</kbd> ou <kbd>Ctrl</kbd>+<kbd>K</kbd></dt><dd>Rechercher une personne</dd>
                <dt><kbd>L</kbd></dt><dd>Filtrer la liste de gauche (puis <kbd>↑</kbd> <kbd>↓</kbd> <kbd>↵</kbd>)</dd>
                <dt><kbd>F</kbd> / <kbd>A</kbd> / <kbd>D</kbd></dt><dd>Fiche / Ascendance / Descendance</dd>
                <dt><kbd>P</kbd> / <kbd>M</kbd></dt><dd>Aller au père / à la mère</dd>
                <dt><kbd>H</kbd></dt><dd>Accueil</dd>
                <dt><kbd>Alt</kbd>+<kbd>←</kbd></dt><dd>Revenir à la page précédente</dd>
                <dt><kbd>E</kbd></dt><dd>Modifier l’identité (sur une fiche)</dd>
                <dt><kbd>N</kbd></dt><dd>Nouvelle personne</dd>
                <dt><kbd>Ctrl</kbd>+<kbd>Z</kbd> / <kbd>Ctrl</kbd>+<kbd>Y</kbd></dt><dd>Annuler / rétablir</dd>
                <dt><kbd>Ctrl</kbd>+<kbd>S</kbd></dt><dd>Exporter le fichier .ged</dd>
              </dl>
              <button className="btn" onClick={() => setHelp(false)}>Fermer</button>
            </div>
          </div>
        )}
      </div>
      </FavoritesProvider>
      </EditorContext.Provider>
    </DbContext.Provider>
  )
}
