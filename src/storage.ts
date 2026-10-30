// Conserve le dernier fichier ouvert et ses médias dans IndexedDB (localStorage est trop petit pour un GEDCOM).

const DB_NAME = 'genea'
const FILES = 'files'
const MEDIA = 'media'

export interface StoredFile {
  name: string
  text: string
  encoding: string
  savedAt: number
}

// Une seule connexion partagée ; fermée si un autre onglet doit mettre la base à jour
let connection: Promise<IDBDatabase> | null = null

function open(): Promise<IDBDatabase> {
  connection ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 2)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(FILES)) db.createObjectStore(FILES)
      if (!db.objectStoreNames.contains(MEDIA)) db.createObjectStore(MEDIA)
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
    const req = fn(db.transaction(store, mode).objectStore(store))
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export const saveFile = (f: StoredFile) => tx(FILES, 'readwrite', (s) => s.put(f, 'current')).catch(() => undefined)
export const loadFile = () => tx<StoredFile | undefined>(FILES, 'readonly', (s) => s.get('current')).catch(() => undefined)
export const clearFile = () => tx(FILES, 'readwrite', (s) => s.delete('current')).catch(() => undefined)

// Fichiers médias, indexés par leur chemin tel qu'écrit dans le GEDCOM (FILE)
export const putMedia = (path: string, blob: Blob) => tx(MEDIA, 'readwrite', (s) => s.put(blob, path))
export const getMedia = (path: string) => tx<Blob | undefined>(MEDIA, 'readonly', (s) => s.get(path)).catch(() => undefined)
export const listMediaKeys = () => tx<IDBValidKey[]>(MEDIA, 'readonly', (s) => s.getAllKeys()).then((k) => k.map(String)).catch(() => [] as string[])
export const clearMedia = () => tx(MEDIA, 'readwrite', (s) => s.clear()).catch(() => undefined)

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
