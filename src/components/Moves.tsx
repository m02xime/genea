// Déplacements sur la carte : ceux d'une personne, étape par étape, ou ceux des ascendants du Sosa 1,
// de la génération la plus lointaine jusqu'à lui.

import L from 'leaflet'
import { useEffect, useMemo, useRef, useState } from 'react'
import { fullName, parentsOf, splitPlace, unionsOf, type Database, type GEvent, type LatLon, type Person } from '../gedcom/model'
import { distanceKm } from '../gedcom/stats'
import { sosaNumbers, sosaRoot } from '../gedcom/sosa'
import { PersonLink, useDb } from './common'

/** Une couleur par grand-parent, comme dans la roue ; choisies distinctes pour les daltoniens. */
const COLORS = { light: ['#2a78d6', '#eb6834', '#1baf7a', '#4a3aa7'], dark: ['#3987e5', '#d95926', '#199e70', '#9085e9'] }
const BRANCHES = ['père du père', 'mère du père', 'père de la mère', 'mère de la mère']

type Coords = (place: string | undefined) => LatLon | undefined

interface Move {
  from: LatLon
  to: LatLon
  /** 0 pour le Sosa 1 et ses parents, puis une génération de plus à chaque rang */
  gen: number
  branch: number
  text: string
}

const branchOf = (n: bigint) => {
  while (n >= 8n) n /= 2n
  return n >= 4n ? Number(n) - 4 : n === 2n ? 0 : 2
}

/** Du lieu de naissance de chaque ancêtre à celui de son enfant. */
function ancestorMoves(db: Database, coords: Coords): { moves: Move[]; missing: number } {
  const root = sosaRoot(db)
  const moves: Move[] = []
  let missing = 0
  if (!root) return { moves, missing }
  for (const [id, n] of sosaNumbers(db, root)) {
    const child = db.persons.get(id)!
    const { father, mother } = parentsOf(db, child)
    for (const [p, m] of [[father, 2n * n], [mother, 2n * n + 1n]] as const) {
      if (!p) continue
      const from = coords(p.birth?.place), to = coords(child.birth?.place)
      if (!from || !to) {
        missing++
        continue
      }
      const name = (x: Person) => splitPlace(x.birth!.place!).name
      moves.push({ from, to, gen: m.toString(2).length - 2, branch: branchOf(m), text: `${fullName(p)} (${name(p)}) → ${fullName(child)} (${name(child)}), ${Math.round(distanceKm(from, to)).toLocaleString('fr-FR')} km` })
    }
  }
  return { moves, missing }
}

interface Step {
  e: GEvent
  at: LatLon
}

/** Événements datés et situés de la personne, dans l'ordre. */
function stepsOf(db: Database, p: Person, coords: Coords): Step[] {
  return [...p.events, ...unionsOf(db, p).flatMap((u) => [...u.family.events, ...u.children.flatMap((c) => (c.birth ? [{ ...c.birth, label: `Naissance de ${c.given.split(' ')[0] || 'son enfant'}` }] : []))])]
    .filter((e) => e.date?.sort)
    .sort((a, b) => a.date!.sort - b.date!.sort)
    .flatMap((e) => {
      const at = coords(e.place)
      return at ? [{ e, at }] : []
    })
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

export function AncestorMoves({ map, coords, dark }: { map: L.Map; coords: Coords; dark: boolean }) {
  const db = useDb()
  const { moves, missing } = useMemo(() => ancestorMoves(db, coords), [db, coords])
  const oldest = Math.max(0, ...moves.map((m) => m.gen))
  const [gen, setGen] = useState(oldest)
  const [playing, setPlaying] = useState(false)
  const [off, setOff] = useState<number[]>([])
  const layer = useRef<L.LayerGroup>()

  useEffect(() => setGen(oldest), [oldest])
  useEffect(() => {
    layer.current = L.layerGroup().addTo(map)
    if (moves.length) map.fitBounds(L.latLngBounds(moves.flatMap((m) => [m.from, m.to])), { padding: [40, 40], maxZoom: 10, animate: false })
    return () => void layer.current?.remove()
  }, [map, moves])

  // De l'ancêtre le plus lointain vers le Sosa 1 : ce qui précède reste visible, en plus pâle
  useEffect(() => {
    const g = layer.current
    if (!g) return
    g.clearLayers()
    for (const m of moves) {
      if (m.gen < gen || off.includes(m.branch)) continue
      const color = COLORS[dark ? 'dark' : 'light'][m.branch]
      const now = m.gen === gen
      const tip = esc(m.text)
      if (m.from[0] !== m.to[0] || m.from[1] !== m.to[1]) L.polyline([m.from, m.to], { color, weight: now ? 4 : 2, opacity: now ? 1 : 0.4 }).bindTooltip(tip, { sticky: true }).addTo(g)
      L.circleMarker(m.to, { radius: now ? 7 : 4, color, weight: 2, fillColor: color, fillOpacity: now ? 0.9 : 0.35, opacity: now ? 1 : 0.5 }).bindTooltip(tip).addTo(g)
      L.circleMarker(m.from, { radius: now ? 5 : 3, color, weight: 2, fillOpacity: 0, opacity: now ? 1 : 0.5 }).bindTooltip(tip).addTo(g)
    }
  }, [moves, gen, off, dark, map])

  useEffect(() => {
    if (!playing) return
    if (gen === 0) return setPlaying(false)
    const t = setTimeout(() => setGen(gen - 1), 1500)
    return () => clearTimeout(t)
  }, [playing, gen])

  if (!moves.length) return <p className="muted small">Aucun déplacement à montrer : il faut le lieu de naissance d’un ancêtre et de son enfant, tous deux localisés sur la carte.</p>
  const now = moves.filter((m) => m.gen === gen && !off.includes(m.branch))
  return (
    <div className="moves">
      <button
        className="btn small"
        onClick={() => {
          if (!playing && gen === 0) setGen(oldest)
          setPlaying(!playing)
        }}
      >
        {playing ? '❚❚ Pause' : '▶ Lecture'}
      </button>
      <input
        type="range" min={0} max={oldest} value={oldest - gen}
        aria-label="Génération" aria-valuetext={`Génération ${gen + 2}`}
        onChange={(e) => {
          setPlaying(false)
          setGen(oldest - Number(e.target.value))
        }}
      />
      <span className="small" aria-live={playing ? 'off' : 'polite'}>
        De la génération {gen + 2} à la {gen + 1}{gen === 0 && 'ʳᵉ'} · {now.length} trajet{now.length > 1 ? 's' : ''}
      </span>
      <span className="moves-legend small">
        {BRANCHES.map((b, i) => (
          <label key={b}>
            <input type="checkbox" checked={!off.includes(i)} onChange={() => setOff(off.includes(i) ? off.filter((x) => x !== i) : [...off, i])} />
            <i style={{ background: COLORS[dark ? 'dark' : 'light'][i] }} /> {b}
          </label>
        ))}
      </span>
      {missing > 0 && <span className="muted small">{missing} trajet{missing > 1 ? 's' : ''} sans lieu connu ou localisé</span>}
    </div>
  )
}

export function PersonRoute({ map, coords, person }: { map: L.Map; coords: Coords; person: Person }) {
  const db = useDb()
  const steps = useMemo(() => stepsOf(db, person, coords), [db, person, coords])
  useEffect(() => {
    const g = L.layerGroup().addTo(map)
    const color = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#2f6f5e'
    if (steps.length > 1) L.polyline(steps.map((s) => s.at), { color, weight: 3, opacity: 0.7, dashArray: '6 6' }).addTo(g)
    // Plusieurs étapes au même endroit : un seul repère, qui les cite toutes
    const spots = new Map<string, { at: LatLon; n: number[]; lines: string[] }>()
    steps.forEach((s, i) => {
      const k = s.at.join()
      const spot = spots.get(k) ?? { at: s.at, n: [], lines: [] }
      spot.n.push(i + 1)
      spot.lines.push(`${i + 1}. ${s.e.label} · ${s.e.date!.text}`)
      spots.set(k, spot)
    })
    for (const [, { at, n, lines }] of spots) {
      const text = n.length > 2 ? `${n[0]}…${n[n.length - 1]}` : n.join('·')
      L.marker(at, { icon: L.divIcon({ className: 'route-pin', html: `<span>${text}</span>`, iconSize: [30, 30] }), title: lines.join('\n') })
        .bindPopup(`<div class="map-popup">${lines.map((l) => `<div>${esc(l)}</div>`).join('')}</div>`)
        .addTo(g)
    }
    if (steps.length) map.fitBounds(L.latLngBounds(steps.map((s) => s.at)), { padding: [50, 50], maxZoom: 11, animate: false })
    return () => void g.remove()
  }, [map, steps])
  const km = steps.slice(1).reduce((n, s, i) => n + distanceKm(steps[i].at, s.at), 0)
  return (
    <div className="moves">
      <span>
        Parcours de <PersonLink p={person} />
      </span>
      <span className="muted small">
        {steps.length ? `${steps.length} étape${steps.length > 1 ? 's' : ''} datée${steps.length > 1 ? 's' : ''} et localisée${steps.length > 1 ? 's' : ''} · ${Math.round(km).toLocaleString('fr-FR')} km à vol d’oiseau` : 'Aucun événement à la fois daté et localisé.'}
      </span>
    </div>
  )
}
