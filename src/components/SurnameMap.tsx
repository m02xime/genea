import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { useEffect, useMemo, useRef } from 'react'
import { splitPlace, type LatLon } from '../gedcom/model'
import type { SurnamePlace } from '../gedcom/surname'
import { loadGeoCache } from '../geo'
import { href } from '../router'
import { useDb } from './common'
import { esc, useDarkMode } from './MapView'

/** Petite carte des lieux d'un patronyme, avec les positions déjà connues (elle n'en cherche aucune). */
export function SurnameMap({ places }: { places: SurnamePlace[] }) {
  const db = useDb()
  const dark = useDarkMode()
  const el = useRef<HTMLDivElement>(null)
  const points = useMemo(() => {
    const cache = loadGeoCache()
    return places.flatMap((p) => {
      const at: LatLon | null | undefined = db.placeCoords.get(p.key) ?? cache[p.key]
      return at ? [{ ...p, at }] : []
    })
  }, [db, places])

  useEffect(() => {
    if (!el.current || !points.length) return
    const m = L.map(el.current, { scrollWheelZoom: false, zoomSnap: 0.5 })
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      maxZoom: 19,
    }).addTo(m)
    m.fitBounds(L.latLngBounds(points.map((p) => p.at)), { padding: [30, 30], maxZoom: 9, animate: false })
    const color = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#2f6f5e'
    for (const p of points)
      L.circleMarker(p.at, { radius: Math.min(24, 5 + Math.sqrt(p.n) * 3), color, weight: 1.5, fillColor: color, fillOpacity: 0.45 })
        .bindTooltip(`${esc(splitPlace(p.key).name)} (${p.n})`, { direction: 'top' })
        .on('click', () => (location.hash = href('lieux', p.key)))
        .addTo(m)
    return () => void m.remove()
  }, [points, dark])

  const lost = places.length - points.length
  return (
    <>
      {points.length > 0 && <div className={`surname-map ${dark ? 'map-dark' : ''}`} ref={el} />}
      {lost > 0 && (
        <p className="muted small">
          {lost} lieu{lost > 1 ? 'x' : ''} sans position : la <a href={href('carte')}>carte</a> peut {lost > 1 ? 'les' : 'le'} chercher.
        </p>
      )}
    </>
  )
}
