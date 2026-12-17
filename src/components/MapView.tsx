import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { useEffect, useMemo, useRef, useState } from 'react'
import { fullName, splitPlace, type GEvent, type LatLon } from '../gedcom/model'
import { lineageMembers, sosaRoot, type Lineage } from '../gedcom/sosa'
import { geocodePlaces, loadGeoCache, type GeoCache, type GeoProgress } from '../geo'
import { href } from '../router'
import { getPref, setPref } from '../storage'
import { useDb } from './common'

type Kind = 'all' | 'birth' | 'marriage' | 'death'

const KINDS: [Kind, string][] = [
  ['all', 'Tous'],
  ['birth', 'Naissances'],
  ['marriage', 'Mariages'],
  ['death', 'Décès'],
]
const TAGS: Record<Exclude<Kind, 'all'>, string[]> = {
  birth: ['BIRT', 'CHR', 'BAPM'],
  marriage: ['MARR', 'MARC', 'MARB', 'ENGA'],
  death: ['DEAT', 'BURI', 'CREM'],
}

const LINEAGES: [Lineage, string, string][] = [
  ['all', 'Tout l’arbre', 'Tous les lieux de l’arbre'],
  ['direct', 'Ascendants directs', 'Le Sosa 1 et ses ascendants directs'],
  ['paternal', 'Côté paternel', 'Le Sosa 1, son père et les ascendants de son père'],
  ['maternal', 'Côté maternel', 'Le Sosa 1, sa mère et les ascendants de sa mère'],
]
const isLineage = (v: string | null): v is Lineage => LINEAGES.some(([l]) => l === v)

// « naissance » → « naissances », « décès » reste invariable
const plural = (word: string, n: number) => (n > 1 ? word.replace(/^(\S+?)(?<![sxz])(\s|$)/, '$1s$2') : word)

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

function isDark() {
  const t = document.documentElement.dataset.theme
  return t === 'dark' || (t !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches)
}

function useDarkMode() {
  const [dark, setDark] = useState(isDark)
  useEffect(() => {
    const update = () => setDark(isDark())
    const mo = new MutationObserver(update)
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    mq.addEventListener('change', update)
    return () => (mo.disconnect(), mq.removeEventListener('change', update))
  }, [])
  return dark
}

interface Point {
  key: string
  raw: string
  coords?: LatLon
  count: number
  byLabel: Map<string, number>
  minYear?: number
  maxYear?: number
}

/** Carte du monde des lieux cités dans l'arbre. */
export function MapView({ focus }: { focus?: string }) {
  const db = useDb()
  const dark = useDarkMode()
  const [kind, setKind] = useState<Kind>('all')
  const [lineage, setLineageState] = useState<Lineage>(() => {
    const v = getPref('mapLineage')
    return isLineage(v) ? v : 'all'
  })
  const [cache, setCache] = useState<GeoCache>(loadGeoCache)
  const [progress, setProgress] = useState<GeoProgress | null>(null)
  const abort = useRef<AbortController>()
  const el = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map>()
  const tiles = useRef<L.TileLayer>()
  const layer = useRef<L.LayerGroup>()
  const fitted = useRef(false)

  const sosa1 = sosaRoot(db)
  // Événements retenus par le filtre de lignée : ceux des personnes de la lignée, et ceux
  // (mariages…) des couples dont un enfant est de la lignée, c'est-à-dire des couples d'ancêtres
  const kept = useMemo(() => {
    const members = lineageMembers(db, lineage)
    if (!members) return undefined
    const events = new Set<GEvent>()
    for (const id of members) db.persons.get(id)?.events.forEach((e) => events.add(e))
    for (const f of db.families.values()) if (f.children.some((c) => members.has(c))) f.events.forEach((e) => events.add(e))
    return events
  }, [db, lineage])

  const points = useMemo(() => {
    const list: Point[] = []
    for (const [key, all] of db.places) {
      const refs = kept ? all.filter((r) => kept.has(r.event)) : all
      if (!refs.length) continue
      const sel = kind === 'all' ? refs : refs.filter((r) => TAGS[kind].includes(r.event.tag))
      if (!sel.length) continue
      const byLabel = new Map<string, number>()
      const years: number[] = []
      for (const r of sel) {
        byLabel.set(r.event.label, (byLabel.get(r.event.label) ?? 0) + 1)
        if (r.event.date?.year) years.push(r.event.date.year)
      }
      list.push({
        key,
        raw: refs[0].event.place!,
        coords: db.placeCoords.get(key) ?? cache[key] ?? undefined,
        count: sel.length,
        byLabel,
        minYear: years.length ? Math.min(...years) : undefined,
        maxYear: years.length ? Math.max(...years) : undefined,
      })
    }
    return list
  }, [db, kind, cache, kept])

  const located = useMemo(() => points.filter((p) => p.coords), [points])
  const busy = progress !== null
  // Lieux jamais cherchés (tous types d'événements confondus, pour ne pas relancer à chaque filtre)
  const toSearch = useMemo(
    () => [...db.places.entries()].filter(([k]) => !db.placeCoords.has(k) && !(k in cache)).map(([key, refs]) => ({ key, raw: refs[0].event.place! })),
    [db, cache],
  )
  const notFound = points.filter((p) => !p.coords && p.key in cache)

  // Création de la carte
  useEffect(() => {
    if (!el.current) return
    const m = L.map(el.current, { worldCopyJump: true, zoomSnap: 0.5 }).setView([46.6, 2.5], 5)
    layer.current = L.layerGroup().addTo(m)
    map.current = m
    fitted.current = false
    return () => {
      m.remove()
      map.current = undefined
    }
  }, [])

  // Fond de carte OpenStreetMap (sans clé d'API) ; le thème sombre est obtenu par un filtre CSS
  useEffect(() => {
    const m = map.current
    if (!m) return
    tiles.current?.remove()
    tiles.current = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      maxZoom: 19,
    }).addTo(m)
  }, [])

  // Points
  useEffect(() => {
    const m = map.current, g = layer.current
    if (!m || !g) return
    g.clearLayers()
    const color = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#2f6f5e'
    let focused: L.CircleMarker | undefined
    for (const p of located) {
      const pp = splitPlace(p.key)
      const details = [...p.byLabel.entries()].sort((a, b) => b[1] - a[1]).map(([l, n]) => `${n} ${esc(plural(l.toLowerCase(), n))}`).join(' · ')
      const period = p.minYear ? (p.minYear === p.maxYear ? `${p.minYear}` : `${p.minYear} – ${p.maxYear}`) : ''
      const marker = L.circleMarker(p.coords!, {
        radius: Math.min(28, 5 + Math.sqrt(p.count) * 2.5),
        color,
        weight: 1.5,
        fillColor: color,
        fillOpacity: 0.45,
      })
        .bindTooltip(`${esc(pp.name)} (${p.count})`, { direction: 'top' })
        .bindPopup(
          `<div class="map-popup"><b>${esc(pp.name)}</b>${pp.context ? `<div class="muted">${esc(pp.full.slice(pp.name.length + 2))}</div>` : ''}` +
            `<div>${details}</div>${period ? `<div class="muted">${period}</div>` : ''}` +
            `<a href="${href('lieux', p.key)}">Voir les ${p.count} événement${p.count > 1 ? 's' : ''} →</a></div>`,
        )
        .addTo(g)
      if (p.key === focus) focused = marker
    }
    // Pendant la localisation, on attend la fin pour cadrer sur l'ensemble des points
    if (!fitted.current && located.length && !busy) {
      fitted.current = true
      if (focused) {
        m.setView(focused.getLatLng(), 11)
        focused.openPopup()
      } else m.fitBounds(L.latLngBounds(located.map((p) => p.coords!)), { padding: [30, 30], maxZoom: 10 })
    }
  }, [located, focus, busy])

  useEffect(() => () => abort.current?.abort(), [])

  const start = () => {
    const ctrl = new AbortController()
    abort.current = ctrl
    setProgress({ done: 0, total: toSearch.length, found: 0 })
    fitted.current = false
    geocodePlaces(toSearch, cache, (c, pr) => (setCache(c), setProgress(pr)), ctrl.signal).finally(() => {
      if (abort.current === ctrl) setProgress(null)
    })
  }
  const fitAll = () => {
    if (located.length) map.current?.fitBounds(L.latLngBounds(located.map((p) => p.coords!)), { padding: [30, 30], maxZoom: 10 })
  }
  // Changer de lignée recadre la carte sur les lieux qui restent
  const setLineage = (l: Lineage) => {
    setLineageState(l)
    setPref('mapLineage', l === 'all' ? null : l)
    fitted.current = false
  }
  const stop = () => {
    abort.current?.abort()
    setProgress(null)
  }

  return (
    <div className="map-page">
      <div className="toolbar">
        <h1>Carte des lieux</h1>
        <div className="seg">
          {KINDS.map(([k, label]) => (
            <button key={k} className={k === kind ? 'on' : ''} onClick={() => setKind(k)}>
              {label}
            </button>
          ))}
        </div>
        <div className="seg" role="radiogroup" aria-label="Personnes dont les lieux sont affichés">
          {LINEAGES.map(([l, label, detail]) => (
            <button
              key={l}
              role="radio"
              aria-checked={l === lineage}
              className={l === lineage ? 'on' : ''}
              onClick={() => setLineage(l)}
              disabled={l !== 'all' && !sosa1}
              title={l === 'all' || !sosa1 ? detail : `${detail} (Sosa 1 : ${fullName(sosa1)}, première personne du fichier)`}
            >
              {label}
            </button>
          ))}
        </div>
        <button className="btn" onClick={fitAll} disabled={!located.length} title="Ajuster le zoom pour voir tous les lieux affichés sur la carte">
          ⤢ Recadrer
        </button>
        <a className="btn" href={href('lieux')}>
          Liste des lieux
        </a>
      </div>

      {progress ? (
        <div className="geo-banner">
          <span>
            Localisation… {progress.done} / {progress.total} lieux ({progress.found} trouvés)
          </span>
          <span className="bar">
            <span style={{ width: `${(progress.done / Math.max(1, progress.total)) * 100}%` }} />
          </span>
          <button className="btn" onClick={stop}>
            Arrêter
          </button>
        </div>
      ) : (
        toSearch.length > 0 && (
          <div className="geo-banner">
            <span>
              <b>{toSearch.length}</b> lieu{toSearch.length > 1 ? 'x' : ''} sans coordonnées.{' '}
              <span className="muted">
                Seuls les noms de lieux sont envoyés à geo.api.gouv.fr (communes françaises) et à OpenStreetMap ; le résultat est mémorisé dans ce navigateur.
              </span>
            </span>
            <button className="btn primary" onClick={start}>
              📍 Localiser automatiquement
            </button>
          </div>
        )
      )}

      <div className={`map ${dark ? 'map-dark' : ''}`} ref={el} />

      <p className="muted small">
        {located.length} lieu{located.length > 1 ? 'x' : ''} sur la carte
        {notFound.length > 0 && (
          <>
            {' · '}
            <details className="inline-details">
              <summary>{notFound.length} introuvable{notFound.length > 1 ? 's' : ''}</summary>
              {notFound.map((p) => (
                <a key={p.key} href={href('lieux', p.key)}>
                  {p.key}
                </a>
              ))}
            </details>
          </>
        )}
      </p>
    </div>
  )
}
