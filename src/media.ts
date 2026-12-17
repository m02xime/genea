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
const pending = new Map<string, Promise<string | undefined>>()
// Incrémenté à chaque changement d'arbre ou de stockage : les résolutions en cours ne sont alors plus valables
let generation = 0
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
  generation++
  pending.clear()
  urls.forEach(releaseUrl)
  urls.clear()
  listeners.forEach((l) => l())
}

// ——— URL d'affichage sans risque ———
//
// Une URL blob: garde l'origine de l'application. Ouvert dans un onglet (bouton « Ouvrir », ou « Ouvrir l'image dans un
// nouvel onglet » du navigateur) ou chargé dans un cadre, un fichier SVG, HTML ou XML y exécuterait ses scripts avec
// accès aux arbres et à la session du compte. Or ces fichiers viennent d'ailleurs : archive importée, arbre partagé,
// page web enregistrée. Une URL de média ne porte donc jamais un type « actif » ; le fichier lui-même n'est pas modifié
// (export, synchronisation), seule change la façon de le présenter au navigateur.

/** Types que le navigateur affiche sans jamais y exécuter de script (les types « …+xml » sont des documents XML : exclus). */
const INERT = /^(image\/(jpeg|png|gif|webp|bmp|avif|tiff|heic|heif)|application\/pdf|text\/plain|(audio|video)\/[a-z0-9.-]+)$/
const SVG = 'image/svg+xml'
const PDF = 'application/pdf'
/** Type neutre : le navigateur télécharge le fichier au lieu de l'interpréter. */
const BINARY = 'application/octet-stream'

/** Type sous lequel chaque URL blob: créée ici est présentée au navigateur. */
const served = new Map<string, string>()

const dataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.onerror = () => reject(r.error)
    r.readAsDataURL(blob)
  })

/**
 * URL d'affichage d'un fichier, sous un type inoffensif :
 * - PDF (reconnu à sa signature, quelle que soit son étiquette), images matricielles, texte, son, vidéo : tels quels ;
 * - SVG : URL data:, affichable dans <img> mais d'origine isolée si on l'ouvre comme une page ;
 * - tout le reste (HTML, XML, type inconnu) : type neutre, que le navigateur ne sait que télécharger.
 * À libérer avec releaseUrl.
 */
export async function displayUrl(blob: Blob, name = ''): Promise<string> {
  const declared = blob.type.split(';')[0].trim().toLowerCase()
  const head = new Uint8Array(await blob.slice(0, 5).arrayBuffer())
  const retyped = (type: string) => (blob.type === type ? blob : new Blob([blob], { type }))
  let type = BINARY
  if (String.fromCharCode(...head) === '%PDF-') type = PDF
  else if (INERT.test(declared)) type = declared
  else if (declared === SVG || ((!declared || declared === BINARY) && /\.svg$/i.test(name))) type = SVG
  if (type === SVG) return dataUrl(retyped(SVG))
  const url = URL.createObjectURL(type === declared ? blob : retyped(type))
  served.set(url, type)
  return url
}

export function releaseUrl(url: string) {
  if (!url.startsWith('blob:')) return
  served.delete(url)
  URL.revokeObjectURL(url)
}

/**
 * Type sous lequel une URL de média est présentée (« application/pdf », « image/png »…) ;
 * undefined pour une adresse web, dont le contenu n'est pas connu.
 */
export const servedType = (url: string) => served.get(url) ?? (/^data:image\/svg\+xml[;,]/i.test(url) ? SVG : undefined)

/** Vrai si l'URL peut être ouverte dans un onglet : adresse web, ou fichier local d'un type affichable sans risque. */
export const canOpen = (url: string) => /^https?:/i.test(url) || INERT.test(served.get(url) ?? '')

export async function mediaBlob(file: string): Promise<Blob | undefined> {
  if (isRemote(file)) return undefined
  const key = await findKey(file)
  if (key) return getMedia(tree, key)
  // Absent de ce navigateur : téléchargé depuis le stockage en ligne puis gardé en cache
  const blob = await remote?.download(file).catch(() => undefined)
  if (blob) await cacheLocally(file, blob)
  return blob
}

export function mediaUrl(file: string): Promise<string | undefined> {
  if (isRemote(file)) return Promise.resolve(file)
  const cached = urls.get(file)
  if (cached) return Promise.resolve(cached)
  // Une seule résolution par fichier, même demandé par plusieurs vignettes à la fois
  let p = pending.get(file)
  if (!p) {
    const started = generation
    p = (async () => {
      const blob = await mediaBlob(file)
      if (!blob) return undefined
      const url = await displayUrl(blob, file)
      // L'arbre a changé entre-temps : cette URL ne correspond plus à rien
      if (started !== generation) return void releaseUrl(url)
      urls.set(file, url)
      return url
    })().finally(() => pending.get(file) === p && pending.delete(file))
    pending.set(file, p)
  }
  return p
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
    mediaUrl(file).then(
      (u) => alive && setUrl(u ?? null),
      () => alive && setUrl(null),
    )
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
