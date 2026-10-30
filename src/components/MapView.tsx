import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { useEffect, useMemo, useRef, useState } from 'react'
import { splitPlace, type LatLon } from '../gedcom/model'
import { geocodePlaces, loadGeoCache, type GeoCache, type GeoProgress } from '../geo'
import { href } from '../router'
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
  const [cache, setCache] = useState<GeoCache>(loadGeoCache)
  const [progress, setProgress] = useState<GeoProgress | null>(null)
  const abort = useRef<AbortController>()
  const el = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map>()
  const tiles = useRef<L.TileLayer>()
  const layer = useRef<L.LayerGroup>()
  const fitted = useRef(false)

  const points = useMemo(() => {
    const list: Point[] = []
    for (const [key, refs] of db.places) {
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
  }, [db, kind, cache])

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
        <button
          className="btn"
          onClick={() => located.length && map.current?.fitBounds(L.latLngBounds(located.map((p) => p.coords!)), { padding: [30, 30], maxZoom: 10 })}
        >
          ⤢ Tout voir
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
