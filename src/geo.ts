// Géocodage des lieux, à la demande de l'utilisateur uniquement.
// 1. Communes françaises : API Géo de l'État (geo.api.gouv.fr) via le code INSEE / postal présent dans le lieu Filae.
// 2. Le reste : Nominatim (OpenStreetMap), limité à 1 requête par seconde selon ses conditions d'utilisation.
// Seuls les noms de lieux sont envoyés ; les résultats sont mémorisés dans le navigateur.

import { normalize, splitPlace, type LatLon } from './gedcom/model'
import { getPref, setPref } from './storage'

/** null = lieu cherché mais introuvable */
export type GeoCache = Record<string, LatLon | null>

export function loadGeoCache(): GeoCache {
  try {
    return JSON.parse(getPref('geocache') ?? '{}')
  } catch {
    return {}
  }
}

export function saveGeoCache(cache: GeoCache) {
  setPref('geocache', JSON.stringify(cache))
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms)
    signal.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true })
  })

const simplify = (s: string) => normalize(s).replace(/^(saint|sainte|st|ste)\b/, 'saint').replace(/[^a-z]/g, '')
const sameName = (a: string, b: string) => {
  const x = simplify(a), y = simplify(b)
  return !!x && !!y && (x === y || x.includes(y) || y.includes(x))
}

async function getJson(url: string, signal: AbortSignal) {
  const res = await fetch(url, { signal, headers: { Accept: 'application/json' } })
  if (!res.ok) return undefined
  return res.json()
}

interface Commune {
  nom: string
  centre?: { coordinates: [number, number] }
}

/** Commune française à partir du code présent dans le lieu (INSEE puis postal). */
async function geocodeFrance(raw: string, signal: AbortSignal): Promise<LatLon | null | undefined> {
  const name = splitPlace(raw).name
  const code = raw.split(',').map((p) => p.trim()).find((p) => /^(\d{5}|2[AB]\d{3})$/i.test(p))
  const toLatLon = (c?: Commune): LatLon | undefined => (c?.centre ? [c.centre.coordinates[1], c.centre.coordinates[0]] : undefined)
  // « Rouen (76) » : le numéro du département suffit à départager les homonymes
  const [, short, number] = /^(.+?)\s*\((\d{2,3}|2[AB])\)$/i.exec(name) ?? []
  if (!code && number) {
    const list: Commune[] | undefined = await getJson(
      `https://geo.api.gouv.fr/communes?nom=${encodeURIComponent(short)}&codeDepartement=${number.toUpperCase()}&fields=nom,centre&limit=5`,
      signal,
    ).catch(() => undefined)
    return toLatLon(list?.find((c) => simplify(c.nom) === simplify(short)) ?? list?.find((c) => sameName(c.nom, short)))
  }
  if (!code) return undefined

  const byInsee: Commune | undefined = await getJson(`https://geo.api.gouv.fr/communes/${code}?fields=nom,centre`, signal).catch(() => undefined)
  if (byInsee && sameName(byInsee.nom, name)) return toLatLon(byInsee)

  const byPostal: Commune[] | undefined = await getJson(`https://geo.api.gouv.fr/communes?codePostal=${code}&fields=nom,centre`, signal).catch(() => undefined)
  const match = byPostal?.find((c) => sameName(c.nom, name)) ?? (byPostal?.length === 1 ? byPostal[0] : undefined)
  if (match) return toLatLon(match)

  // Communes fusionnées ou anciennes : recherche par nom dans le département
  const dep = code.slice(0, 2)
  const byName: Commune[] | undefined = await getJson(
    `https://geo.api.gouv.fr/communes?nom=${encodeURIComponent(name)}&codeDepartement=${dep}&fields=nom,centre&limit=1`,
    signal,
  ).catch(() => undefined)
  return toLatLon(byName?.[0])
}

async function geocodeNominatim(raw: string, signal: AbortSignal): Promise<LatLon | null> {
  const parts = raw.split(',').map((p) => p.trim()).filter((p) => p && !/^\d+[A-Z]?\d*$/i.test(p))
  // Ville + premier niveau administratif + pays : assez précis sans surcharger la requête
  const q = [parts[0], parts[1], parts.length > 2 ? parts[parts.length - 1] : undefined].filter(Boolean).join(', ')
  const list: { lat: string; lon: string }[] | undefined = await getJson(
    `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&accept-language=fr&q=${encodeURIComponent(q)}`,
    signal,
  ).catch(() => undefined)
  return list?.[0] ? [Number(list[0].lat), Number(list[0].lon)] : null
}

export interface GeoProgress {
  done: number
  total: number
  found: number
}

/**
 * Géocode les lieux (clé = forme normalisée, raw = libellé d'origine avec ses codes).
 * Le cache est mis à jour et sauvegardé au fil de l'eau ; onUpdate permet d'afficher les points progressivement.
 */
export async function geocodePlaces(
  places: { key: string; raw: string }[],
  cache: GeoCache,
  onUpdate: (cache: GeoCache, progress: GeoProgress) => void,
  signal: AbortSignal,
) {
  const progress: GeoProgress = { done: 0, total: places.length, found: 0 }
  const set = (key: string, v: LatLon | null) => {
    cache = { ...cache, [key]: v }
    progress.done++
    if (v) progress.found++
    onUpdate(cache, { ...progress })
    if (progress.done % 10 === 0) saveGeoCache(cache)
  }

  // Étape 1 : API Géo, plusieurs requêtes en parallèle
  const rest: typeof places = []
  const queue = [...places]
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      for (let p = queue.shift(); p && !signal.aborted; p = queue.shift()) {
        const r = await geocodeFrance(p.raw, signal)
        if (r) set(p.key, r)
        else rest.push(p)
      }
    }),
  )

  // Étape 2 : Nominatim, une requête par seconde
  for (const p of rest) {
    if (signal.aborted) break
    const started = Date.now()
    const r = await geocodeNominatim(p.raw, signal)
    if (signal.aborted) break // une requête interrompue ne veut pas dire « introuvable »
    set(p.key, r)
    await sleep(Math.max(0, 1100 - (Date.now() - started)), signal)
  }
  saveGeoCache(cache)
  return cache
}

// ——— Suggestions de lieux pendant la saisie ———

export interface PlaceSuggestion {
  /** libellé GEDCOM à enregistrer */
  value: string
  name: string
  detail: string
  coords: LatLon
}

interface GeoCommune {
  nom: string
  code: string
  centre?: { coordinates: [number, number] }
  departement?: { nom: string }
  region?: { nom: string }
}

interface PhotonFeature {
  geometry: { coordinates: [number, number] }
  properties: { name?: string; osm_value?: string; county?: string; state?: string; country?: string; countrycode?: string }
}

const PHOTON_PLACES = ['city', 'town', 'village', 'hamlet', 'municipality', 'county', 'state', 'country', 'island', 'region', 'province']

const formatter = (positional: boolean) => (parts: (string | undefined)[]) =>
  positional ? parts.map((p) => p ?? '').join(', ') + ',' : parts.filter(Boolean).join(', ')

/**
 * Communes françaises (API Géo, avec code INSEE) — réponse quasi immédiate.
 * `positional` : reproduire le format Filae « Ville, code, département, région, pays, » même avec des champs vides.
 */
export async function suggestFrance(query: string, positional: boolean, signal: AbortSignal): Promise<PlaceSuggestion[]> {
  const fmt = formatter(positional)
  const list: GeoCommune[] | undefined = await getJson(
    `https://geo.api.gouv.fr/communes?nom=${encodeURIComponent(query.trim())}&fields=nom,code,departement,region,centre&boost=population&limit=5`,
    signal,
  ).catch(() => undefined)
  return (list ?? [])
    .filter((c) => c.centre)
    .map((c) => ({
      value: fmt([c.nom, c.code, c.departement?.nom, c.region?.nom, 'France']),
      name: c.nom,
      detail: [c.departement?.nom, c.region?.nom, 'France'].filter(Boolean).join(', '),
      coords: [c.centre!.coordinates[1], c.centre!.coordinates[0]] as LatLon,
    }))
}

/** Lieux du monde entier (Photon / OpenStreetMap) — plus lent, affiché quand il arrive. */
export async function suggestWorld(query: string, positional: boolean, signal: AbortSignal): Promise<(PlaceSuggestion & { france: boolean })[]> {
  const fmt = formatter(positional)
  const res: { features: PhotonFeature[] } | undefined = await getJson(
    `https://photon.komoot.io/api/?q=${encodeURIComponent(query.trim())}&limit=8&lang=fr`,
    signal,
  ).catch(() => undefined)
  const out: (PlaceSuggestion & { france: boolean })[] = []
  for (const f of res?.features ?? []) {
    const p = f.properties
    if (!p.name || !PHOTON_PLACES.includes(p.osm_value ?? '')) continue
    const county = p.county !== p.name ? p.county : undefined
    const state = p.state !== p.name && p.state !== p.county ? p.state : undefined
    const value = fmt([p.name, undefined, county, state, p.country])
    if (out.some((o) => o.value === value)) continue
    out.push({
      value,
      name: p.name,
      detail: [county, state, p.country].filter(Boolean).join(', '),
      coords: [f.geometry.coordinates[1], f.geometry.coordinates[0]],
      france: p.countrycode === 'FR',
    })
  }
  return out.slice(0, 5)
}

/** Mémorise les coordonnées d'un lieu choisi dans les suggestions (il apparaît aussitôt sur la carte). */
export function rememberCoords(key: string, coords: LatLon) {
  const cache = loadGeoCache()
  cache[key] = coords
  saveGeoCache(cache)
}
