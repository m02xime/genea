import { useCallback, useEffect, useState } from 'react'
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
import { DbContext, Empty } from './components/common'
import { decodeGedcom } from './gedcom/decode'
import { toGedcomDate } from './gedcom/dateInput'
import { createPerson, freshHeader, type NewPersonInput } from './gedcom/edit'
import { buildDatabase, parentsOf, parseGedcom, type Database } from './gedcom/model'
import { makeNode, serializeAll } from './gedcom/parse'
import { EditorContext, useEditorState } from './editor'
import { isZip, readArchive } from './archive'
import { resetMediaIndex, storeMedia } from './media'
import { go, href, useRoute } from './router'
import { clearFile, clearMedia, getPref, loadFile, saveFile, setPref } from './storage'
import { useAuth } from './cloud/auth'
import { AccountMenu, ConflictDialog, LoginDialog, PublishDialog, TreesList } from './cloud/CloudUI'
import { cloudEnabled } from './cloud/supabase'
import { useCloudSync } from './cloud/sync'

const PERSON_VIEWS = ['fiche', 'arbre', 'descendance']

const TABS: [string, string][] = [
  ['accueil', 'Accueil'],
  ['fiche', 'Fiche'],
  ['arbre', 'Ascendance'],
  ['descendance', 'Descendance'],
  ['noms', 'Patronymes'],
  ['lieux', 'Lieux'],
  ['carte', 'Carte'],
  ['sources', 'Sources'],
]

type Theme = 'light' | 'dark' | 'auto'

export function App() {
  const [db, setDb] = useState<Database | null>(null)
  const [meta, setMeta] = useState({ name: '', encoding: '' })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string>()
  const [palette, setPalette] = useState(false)
  const [help, setHelp] = useState(false)
  const [theme, setTheme] = useState<Theme>(() => (getPref('theme') as Theme) || 'auto')
  const [lastPerson, setLastPerson] = useState(() => getPref('last') ?? undefined)
  const [adding, setAdding] = useState(false)
  const [exportChoice, setExportChoice] = useState<number | null>(null)
  const [publishing, setPublishing] = useState(false)
  const [conflictOpen, setConflictOpen] = useState(false)
  const [loginOpen, setLoginOpen] = useState(false)
  const [fileMenu, setFileMenu] = useState(false)
  /** mise à jour de l'arbre ouvert depuis un fichier (null : fenêtre fermée) */
  const [reimport, setReimport] = useState<{ file?: File } | null>(null)
  const { user, loading: authLoading, signOut, linkError } = useAuth()
  // Lien de connexion ouvert sur le mauvais appareil, ou expiré : on explique et on propose le code
  useEffect(() => {
    if (linkError) setLoginOpen(true)
  }, [linkError])
  const route = useRoute()
  const { editor, toasts, dismiss, reset } = useEditorState(db, setDb, meta.name)

  // Export : on propose le .zip seulement si des médias sont stockés dans le navigateur
  const startExport = async () => {
    const n = await editor.countLocalMedia()
    if (n) setExportChoice(n)
    else editor.exportFile('ged')
  }

  const confirmLoseChanges = () =>
    !editor.dirty ||
    (sync.binding && sync.status === 'saved') ||
    window.confirm('Vos modifications n’ont pas été exportées en fichier .ged.\nElles seront perdues. Continuer ?')

  const load = useCallback((name: string, text: string, encoding: string) => {
    const parsed = parseGedcom(text)
    if (!parsed.persons.size) throw new Error('Aucun individu trouvé : est-ce bien un fichier GEDCOM ?')
    setDb(parsed)
    setMeta({ name, encoding })
    setError(undefined)
    return parsed
  }, [])

  // Ouvre un arbre du compte : il remplace l'arbre affiché, ses médias seront téléchargés à la demande
  const openText = useCallback(
    async (name: string, text: string) => {
      await clearMedia()
      resetMediaIndex()
      const parsed = load(name, text, 'UTF-8')
      await saveFile({ name, text, encoding: 'UTF-8', savedAt: Date.now() })
      reset()
      const last = getPref('last')
      if (!last || !parsed.persons.has(last)) {
        setPref('last', null)
        setLastPerson(undefined)
      }
      go('accueil')
    },
    [load, reset],
  )
  const sync = useCloudSync({ db, user, openText, toast: editor.toast })

  const openCloudTree = async (id: string) => {
    if (sync.binding?.treeId === id && db) return go('accueil')
    if (!confirmLoseChanges()) return
    await sync.openRemote(id)
  }

  const handleSignOut = async () => {
    if ((sync.status === 'pending' || sync.status === 'saving') && !window.confirm('Un enregistrement est en cours. Se déconnecter quand même ?')) return
    sync.unbind()
    await signOut()
    // Sur un ordinateur partagé, l'arbre du compte ne doit pas rester dans le navigateur
    reset()
    await clearFile()
    await clearMedia()
    resetMediaIndex()
    setPref('last', null)
    setLastPerson(undefined)
    setDb(null)
    window.location.hash = ''
  }

  // Recharge le dernier fichier ouvert
  useEffect(() => {
    loadFile()
      .then((f) => {
        if (f) load(f.name, f.text, f.encoding)
      })
      .catch(() => undefined)
      .finally(() => setLoading(false))
  }, [load])

  const onFile = async (name: string, buffer: ArrayBuffer) => {
    if (!confirmLoseChanges()) return
    setLoading(true)
    setError(undefined)
    // laisse le navigateur afficher « Lecture… » avant le travail bloquant
    await new Promise((r) => setTimeout(r, 20))
    try {
      // Archive .zip : fichier GEDCOM + photos et documents
      let gedBuffer = buffer
      let media: { path: string; blob: Blob }[] = []
      if (isZip(buffer)) {
        const archive = readArchive(buffer)
        gedBuffer = archive.ged
        name = archive.gedName
        media = archive.media
      }
      const { text, encoding } = decodeGedcom(gedBuffer)
      // Les médias de l'arbre précédent ne servent plus
      await clearMedia()
      resetMediaIndex()
      for (const m of media) await storeMedia(m.path, m.blob)
      const parsed = load(name, text, encoding)
      await saveFile({ name, text, encoding, savedAt: Date.now() })
      reset()
      sync.unbind()
      const last = getPref('last')
      if (!last || !parsed.persons.has(last)) {
        setPref('last', null)
        setLastPerson(undefined)
      }
      go('accueil')
      if (media.length) editor.toast(`${media.length} média${media.length > 1 ? 's' : ''} importé${media.length > 1 ? 's' : ''} depuis l’archive`)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }

  // Nouvel arbre à partir d'une première personne
  const newTree = async (input: NewPersonInput) => {
    if (!confirmLoseChanges()) return
    const roots = [freshHeader(), makeNode(0, 'TRLR')]
    const id = createPerson(buildDatabase(roots), {
      ...input,
      birthDate: toGedcomDate(input.birthDate ?? '').gedcom,
      deathDate: toGedcomDate(input.deathDate ?? '').gedcom,
    })
    const name = 'mon-arbre.ged'
    const text = serializeAll(roots)
    await clearMedia()
    resetMediaIndex()
    load(name, text, 'UTF-8')
    await saveFile({ name, text, encoding: 'UTF-8', savedAt: Date.now() })
    reset(true)
    sync.unbind()
    go('fiche', id)
  }

  const closeFile = async () => {
    if (!confirmLoseChanges()) return
    reset()
    sync.unbind()
    await clearFile()
    await clearMedia()
    resetMediaIndex()
    setPref('last', null)
    setLastPerson(undefined)
    setDb(null)
    window.location.hash = ''
  }

  useEffect(() => {
    document.documentElement.dataset.theme = theme === 'auto' ? '' : theme
    setPref('theme', theme)
  }, [theme])

  // Mémorise la dernière personne consultée
  const currentId = PERSON_VIEWS.includes(route.view) ? route.arg ?? lastPerson : undefined
  useEffect(() => {
    if (db && route.arg && PERSON_VIEWS.includes(route.view) && db.persons.has(route.arg)) {
      setPref('last', route.arg)
      setLastPerson(route.arg)
    }
  }, [db, route])

  useEffect(() => {
    const p = currentId && db?.persons.get(currentId)
    document.title = p ? `${p.given} ${p.surname} — Généa` : 'Généa — explorateur GEDCOM'
  }, [db, currentId])

  // Déposer un .ged / .zip sur l'application ouverte propose de mettre l'arbre à jour
  // (les zones qui gèrent elles-mêmes le dépôt, comme les médias, marquent l'événement comme traité)
  useEffect(() => {
    if (!db) return
    const isTreeFile = (f?: File) => !!f && /\.(ged|gedcom|zip)$/i.test(f.name)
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
            onFile={onFile}
            onNewTree={newTree}
            loading={loading}
            error={error}
            cloud={
              cloudEnabled && !authLoading ? (
                user ? (
                  <section className="welcome-cloud">
                    <div className="welcome-cloud-head">
                      <h2>Mes arbres en ligne</h2>
                      <button className="linklike small" onClick={handleSignOut}>
                        {user.email} · se déconnecter
                      </button>
                    </div>
                    <TreesList onOpen={openCloudTree} />
                  </section>
                ) : (
                  <p className="welcome-cloud muted">
                    Vous avez un compte ?{' '}
                    <button className="linklike" onClick={() => setLoginOpen(true)}>
                      Connectez-vous
                    </button>{' '}
                    pour retrouver vos arbres sur tous vos appareils.
                  </p>
                )
              ) : null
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
    case 'carte': page = <MapView key={route.arg ?? ''} focus={route.arg} />; break
    case 'sources': page = <Sources id={route.arg} />; break
    case 'arbres':
      page = (
        <div className="index-page">
          <div className="toolbar">
            <h1>Mes arbres en ligne</h1>
            {user && sync.status === 'local' && (
              <button className="btn primary" onClick={() => setPublishing(true)}>
                ☁ Sauvegarder l’arbre actuel en ligne
              </button>
            )}
          </div>
          {user ? (
            <TreesList
              currentId={sync.binding?.treeId}
              onOpen={openCloudTree}
              onRenamed={(id, name) => id === sync.binding?.treeId && sync.rename(name)}
              onDeleted={(id) => id === sync.binding?.treeId && sync.unbind()}
            />
          ) : (
            <Empty>
              <button className="btn primary" onClick={() => setLoginOpen(true)}>
                Se connecter
              </button>
            </Empty>
          )}
        </div>
      )
      break
    default: page = <Dashboard fileName={meta.name} encoding={meta.encoding} homeId={lastPerson} onReimport={() => setReimport({})} />
  }

  const nextTheme: Record<Theme, Theme> = { auto: 'dark', dark: 'light', light: 'auto' }

  return (
    <DbContext.Provider value={db}>
      <EditorContext.Provider value={editor}>
      <div className="app">
        <header className="topbar">
          <a className="brand" href={href('accueil')}>
            🌳 <span>Généa</span>
          </a>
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
          <button className="iconbtn" onClick={() => setTheme(nextTheme[theme])} title={`Thème : ${theme === 'auto' ? 'automatique' : theme === 'dark' ? 'sombre' : 'clair'}`}>
            {theme === 'dark' ? '🌙' : theme === 'light' ? '☀️' : '🌓'}
          </button>
          <button className="iconbtn" onClick={() => setHelp(true)} title="Raccourcis clavier (?)">
            ⌨
          </button>
          <div className="filemenu">
            <button className="iconbtn" onClick={() => setFileMenu(!fileMenu)} title="Fichier : mettre à jour, ouvrir un autre arbre">
              📂
            </button>
            {fileMenu && (
              <div className="account-menu" onMouseLeave={() => setFileMenu(false)}>
                <div className="account-email">{sync.binding?.name ?? meta.name}</div>
                <button onClick={() => (setFileMenu(false), setReimport({}))}>⟳ Mettre à jour depuis un fichier…</button>
                <button onClick={() => (setFileMenu(false), startExport())}>💾 Exporter</button>
                {user && (
                  <a href={href('arbres')} onClick={() => setFileMenu(false)}>
                    🌳 Mes arbres en ligne
                  </a>
                )}
                <button onClick={() => (setFileMenu(false), closeFile())}>📂 Fermer et ouvrir un autre fichier</button>
              </div>
            )}
          </div>
        </header>
        <div className="body">
          <Sidebar currentId={currentId} view={route.view} />
          <main className="main">{page}</main>
        </div>
        {palette && <Palette onClose={() => setPalette(false)} />}
        {reimport && <ReimportDialog initialFile={reimport.file} onClose={() => setReimport(null)} />}
        {loginOpen && <LoginDialog onClose={() => setLoginOpen(false)} />}
        {publishing && (
          <PublishDialog
            defaultName={meta.name.replace(/\.(ged|gedcom|zip)$/i, '')}
            onPublish={async (name) => {
              await sync.publish(name)
              editor.toast(`« ${name} » est enregistré dans votre compte`)
            }}
            onClose={() => setPublishing(false)}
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
                <b>📦 Archive .zip complète</b>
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
      </EditorContext.Provider>
    </DbContext.Provider>
  )
}
