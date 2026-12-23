// Bibliothèque locale (IndexedDB) : plusieurs arbres, chacun avec ses médias.
// localStorage est trop petit pour un GEDCOM ; il ne sert qu'aux préférences.

import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate'

const DB_NAME = 'genea'
const LEGACY_FILES = 'files' // version 1 : un seul arbre, clé « current »
const TREES = 'trees'
const MEDIA = 'media'

export interface StoredTree {
  id: string
  name: string
  text: string
  encoding: string
  savedAt: number
  persons: number
}
export type TreeInfo = Omit<StoredTree, 'text'>

// Une seule connexion partagée ; fermée si un autre onglet doit mettre la base à jour
let connection: Promise<IDBDatabase> | null = null

function open(): Promise<IDBDatabase> {
  connection ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 3)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(LEGACY_FILES)) db.createObjectStore(LEGACY_FILES)
      if (!db.objectStoreNames.contains(MEDIA)) db.createObjectStore(MEDIA)
      if (!db.objectStoreNames.contains(TREES)) db.createObjectStore(TREES, { keyPath: 'id' })
    }
    req.onsuccess = () => {
      const db = req.result
      db.onversionchange = () => {
        db.close()
        connection = null
      }
      resolve(db)
    }
    req.onerror = () => {
      connection = null
      reject(req.error)
    }
  })
  return connection
}

async function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open()
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode)
    const req = fn(t.objectStore(store))
    // Écriture : terminée seulement quand la transaction est validée (un disque plein n'échoue qu'à ce moment-là)
    if (mode === 'readonly') req.onsuccess = () => resolve(req.result)
    else t.oncomplete = () => resolve(req.result)
    req.onerror = () => reject(req.error)
    t.onabort = () => reject(t.error ?? req.error)
  })
}

export const newTreeId = () => `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

// ——— Arbres ———

export async function listLocalTrees(): Promise<TreeInfo[]> {
  const all = await tx<StoredTree[]>(TREES, 'readonly', (s) => s.getAll()).catch(() => [] as StoredTree[])
  return all.map(({ text: _text, ...info }) => info).sort((a, b) => b.savedAt - a.savedAt)
}

export const getLocalTree = (id: string) => tx<StoredTree | undefined>(TREES, 'readonly', (s) => s.get(id)).catch(() => undefined)

export const putLocalTree = (t: StoredTree) => tx(TREES, 'readwrite', (s) => s.put(t))

/** Met à jour le texte d'un arbre existant (sauvegarde automatique après chaque modification). */
export async function saveTreeText(id: string, text: string, persons: number) {
  const t = await getLocalTree(id)
  if (t) await putLocalTree({ ...t, text, persons, savedAt: Date.now() })
}

export async function renameLocalTree(id: string, name: string) {
  const t = await getLocalTree(id)
  if (t) await putLocalTree({ ...t, name })
}

export async function deleteLocalTree(id: string) {
  await tx(TREES, 'readwrite', (s) => s.delete(id))
  await clearMedia(id)
  await tx(LEGACY_FILES, 'readwrite', (s) => (s.delete(baseKey(id)), s.delete(versionsKey(id)))).catch(() => undefined)
  for (const k of ['last', 'dirty', 'cloud', 'recent', 'saved', 'fav', 'favAt', 'checksOk', 'gapsOk']) setPref(`${k}:${id}`, null)
}

// ——— Versions précédentes d'un arbre (compressées) ———
// Rangées dans le magasin « files », qui ne servait plus : pas de nouvelle version de la base à installer.

export interface TreeVersion {
  at: number
  /** ce qui a été fait juste après cette version */
  label: string
  persons: number
  gz: Uint8Array
}

const MAX_VERSIONS = 20
const versionsKey = (id: string) => `versions:${id}`
const baseKey = (id: string) => `base:${id}`

/** Texte en ligne dont part le brouillon d'un contributeur. */
export const putBase = (id: string, text: string) => tx(LEGACY_FILES, 'readwrite', (s) => s.put(gzipSync(strToU8(text)), baseKey(id)))
export const getBase = (id: string) =>
  tx<Uint8Array | undefined>(LEGACY_FILES, 'readonly', (s) => s.get(baseKey(id))).then((v) => v && strFromU8(gunzipSync(v))).catch(() => undefined)

export const listVersions = (id: string) =>
  tx<TreeVersion[] | undefined>(LEGACY_FILES, 'readonly', (s) => s.get(versionsKey(id))).then((v) => v ?? []).catch(() => [] as TreeVersion[])

/** Garde l'état de l'arbre avant une modification ; les plus anciennes versions laissent leur place. */
export async function addVersion(id: string, label: string, text: string, persons: number) {
  const list = await listVersions(id)
  const next: TreeVersion = { at: Date.now(), label, persons, gz: gzipSync(strToU8(text)) }
  await tx(LEGACY_FILES, 'readwrite', (s) => s.put([next, ...list].slice(0, MAX_VERSIONS), versionsKey(id)))
}

/** Oublie les versions précédentes et les documents gardés sur cet appareil (droit devenu restreint : ils montrent les personnes vivantes). */
export async function forgetPast(id: string) {
  await clearMedia(id)
  await tx(LEGACY_FILES, 'readwrite', (s) => (s.delete(baseKey(id)), s.delete(versionsKey(id)))).catch(() => undefined)
}

export const versionText = (v: TreeVersion) => strFromU8(gunzipSync(v.gz))

// ——— Médias : clé « <id arbre>::<chemin GEDCOM> » ———

const mediaKey = (treeId: string, path: string) => `${treeId}::${path}`
const treeRange = (treeId: string) => IDBKeyRange.bound(`${treeId}::`, `${treeId}::￿`)

export const putMedia = (treeId: string, path: string, blob: Blob) => tx(MEDIA, 'readwrite', (s) => s.put(blob, mediaKey(treeId, path)))
export const getMedia = (treeId: string, path: string) =>
  tx<Blob | undefined>(MEDIA, 'readonly', (s) => s.get(mediaKey(treeId, path))).catch(() => undefined)

/** Chemins des médias d'un arbre (sans le préfixe). */
export const listMediaPaths = (treeId: string) =>
  tx<IDBValidKey[]>(MEDIA, 'readonly', (s) => s.getAllKeys(treeRange(treeId)))
    .then((keys) => keys.map((k) => String(k).slice(treeId.length + 2)))
    .catch(() => [] as string[])

export const clearMedia = (treeId: string) => tx(MEDIA, 'readwrite', (s) => s.delete(treeRange(treeId))).catch(() => undefined)

// ——— Reprise de la version précédente (un seul arbre, médias sans préfixe) ———

let migrated: Promise<void> | null = null
export function migrateLegacy(): Promise<void> {
  migrated ??= (async () => {
    const legacy = await tx<{ name: string; text: string; encoding: string; savedAt: number } | undefined>(LEGACY_FILES, 'readonly', (s) =>
      s.get('current'),
    ).catch(() => undefined)
    if (!legacy) return
    const id = newTreeId()
    const persons = (legacy.text.match(/^0 @[^@]+@ INDI/gm) ?? []).length
    await putLocalTree({ id, name: legacy.name.replace(/\.(ged|gedcom|zip)$/i, ''), text: legacy.text, encoding: legacy.encoding, savedAt: legacy.savedAt, persons })
    // Médias de l'ancien arbre unique : rangés sous le nouvel identifiant
    const db = await open()
    await new Promise<void>((resolve, reject) => {
      const t = db.transaction(MEDIA, 'readwrite')
      const store = t.objectStore(MEDIA)
      const req = store.openCursor()
      req.onsuccess = () => {
        const cur = req.result
        if (!cur) return
        const key = String(cur.key)
        if (!key.includes('::')) {
          store.put(cur.value, mediaKey(id, key))
          store.delete(cur.key)
        }
        cur.continue()
      }
      t.oncomplete = () => resolve()
      t.onerror = () => reject(t.error)
    })
    // Préférences propres à l'arbre
    for (const k of ['last', 'dirty', 'cloud']) {
      const v = getPref(k)
      if (v !== null) setPref(`${k}:${id}`, v)
      setPref(k, null)
    }
    setPref('tree', id)
    await tx(LEGACY_FILES, 'readwrite', (s) => s.delete('current'))
  })().catch(() => undefined)
  return migrated
}

// ——— Préférences ———

export function getPref(key: string): string | null {
  try {
    return localStorage.getItem('genea.' + key)
  } catch {
    return null
  }
}
export function setPref(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem('genea.' + key)
    else localStorage.setItem('genea.' + key, value)
  } catch {
    /* stockage indisponible : sans conséquence */
  }
}
