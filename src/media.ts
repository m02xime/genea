// Résolution des médias : URL distante, ou fichier local conservé dans IndexedDB.

import { useEffect, useState } from 'react'
import { getMedia, listMediaPaths, putMedia } from './storage'

const IMAGE_EXT = /\.(jpe?g|png|gif|webp|bmp|avif|svg)(\?|#|$)/i
const IMAGE_FORM = /^(jpe?g|png|gif|webp|bmp|avif|svg|image\/.*)$/i

export const isRemote = (file: string) => /^(https?:|data:|blob:)/i.test(file)
export const isImage = (file: string, form?: string) => IMAGE_FORM.test(form ?? '') || IMAGE_EXT.test(file)
export const isPdf = (file: string, form?: string) => /pdf$/i.test(form ?? '') || /\.pdf(\?|$)/i.test(file)
export const baseName = (file: string) => file.split(/[\\/]/).pop() ?? file

const normalizePath = (p: string) => p.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase()

// Arbre ouvert : chaque arbre de la bibliothèque a ses propres médias
let tree = ''
// Index des chemins disponibles localement pour cet arbre (chargé une fois, mis à jour à chaque ajout)
let keys: Promise<string[]> | null = null
const urls = new Map<string, string>()
const listeners = new Set<() => void>()

function allKeys() {
  keys ??= tree ? listMediaPaths(tree) : Promise.resolve([])
  return keys
}

/** Change l'arbre dont on affiche les médias. */
export function setMediaTree(id: string) {
  if (id === tree) return
  tree = id
  resetMediaIndex()
}

/** Trouve le fichier local correspondant à un FILE GEDCOM : chemin exact, chemin normalisé, puis nom de fichier. */
async function findKey(file: string): Promise<string | undefined> {
  const list = await allKeys()
  if (list.includes(file)) return file
  const n = normalizePath(file)
  const byPath = list.find((k) => normalizePath(k) === n || normalizePath(k).endsWith('/' + n))
  if (byPath) return byPath
  const b = baseName(n)
  return list.find((k) => baseName(normalizePath(k)) === b)
}

// ——— Stockage en ligne (arbre synchronisé) ———

export interface RemoteMedia {
  upload: (path: string, blob: Blob) => Promise<void>
  download: (path: string) => Promise<Blob | undefined>
  onError: (e: unknown) => void
}
let remote: RemoteMedia | null = null

/** Branche (ou débranche) le stockage en ligne de l'arbre ouvert. */
export function setRemoteMedia(r: RemoteMedia | null) {
  remote = r
  listeners.forEach((l) => l())
}

async function cacheLocally(path: string, blob: Blob) {
  if (!tree) return
  await putMedia(tree, path, blob)
  const list = await allKeys()
  if (!list.includes(path)) list.push(path)
}

export async function storeMedia(path: string, blob: Blob) {
  await cacheLocally(path, blob)
  listeners.forEach((l) => l())
  // Envoi en ligne en arrière-plan : le fichier reste utilisable localement en cas d'échec
  remote?.upload(path, blob).catch(remote.onError)
}

/** À appeler après avoir vidé ou remplacé le stockage des médias. */
export function resetMediaIndex() {
  keys = null
  urls.forEach((u) => URL.revokeObjectURL(u))
  urls.clear()
  listeners.forEach((l) => l())
}

export async function mediaBlob(file: string): Promise<Blob | undefined> {
  if (isRemote(file)) return undefined
  const key = await findKey(file)
  if (key) return getMedia(tree, key)
  // Absent de ce navigateur : téléchargé depuis le stockage en ligne puis gardé en cache
  const blob = await remote?.download(file).catch(() => undefined)
  if (blob) await cacheLocally(file, blob)
  return blob
}

export async function mediaUrl(file: string): Promise<string | undefined> {
  if (isRemote(file)) return file
  const cached = urls.get(file)
  if (cached) return cached
  const blob = await mediaBlob(file)
  if (!blob) return undefined
  const url = URL.createObjectURL(blob)
  urls.set(file, url)
  return url
}

/** URL affichable d'un média ; undefined tant qu'il n'est pas résolu, null s'il est introuvable. */
export function useMediaUrl(file: string | undefined): string | null | undefined {
  const [url, setUrl] = useState<string | null | undefined>(() => (file && isRemote(file) ? file : urls.get(file ?? '')))
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const l = () => setTick((t) => t + 1)
    listeners.add(l)
    return () => void listeners.delete(l)
  }, [])
  useEffect(() => {
    let alive = true
    if (!file) return setUrl(null)
    mediaUrl(file).then((u) => alive && setUrl(u ?? null))
    return () => {
      alive = false
    }
  }, [file, tick])
  return url
}

/** Chemin de stockage unique pour un fichier ajouté : medias/nom-xxxx.ext */
export function mediaPath(name: string): string {
  const dot = name.lastIndexOf('.')
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : 'bin'
  const stem = (dot > 0 ? name.slice(0, dot) : name)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase()
    .slice(0, 40)
  return `medias/${stem || 'media'}-${Math.random().toString(36).slice(2, 6)}.${ext}`
}

export const formOf = (name: string, type?: string) => {
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  if (ext && ext.length <= 4) return ext === 'jpeg' ? 'jpg' : ext
  return type?.split('/').pop() ?? ''
}
