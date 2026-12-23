// Déplacements sur la carte : ceux d'une personne, étape par étape, ou ceux des ascendants du Sosa 1,
// de la génération la plus lointaine jusqu'à lui.

import L from 'leaflet'
import { useEffect, useMemo, useRef, useState } from 'react'
import { fullName, parentsOf, splitPlace, unionsOf, type Database, type GEvent, type LatLon, type Person } from '../gedcom/model'
import { distanceKm } from '../gedcom/stats'
import { sosaNumbers, sosaRoot } from '../gedcom/sosa'
import { PersonLink, useDb } from './common'
import { arrived, trace, travelled, usePlayer, type Player } from './player'

/** Une couleur par grand-parent, comme dans la roue ; choisies distinctes pour les daltoniens. */
const COLORS = { light: ['#2a78d6', '#eb6834', '#1baf7a', '#4a3aa7'], dark: ['#3987e5', '#d95926', '#199e70', '#9085e9'] }
const BRANCHES = ['père du père', 'mère du père', 'père de la mère', 'mère de la mère']

type Coords = (place: string | undefined) => LatLon | undefined

interface Move {
  /** l'ancêtre parti de `from` */
  who: Person
  child: Person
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
      moves.push({ who: p, child, from, to, gen: m.toString(2).length - 2, branch: branchOf(m), text: `${fullName(p)} (${name(p)}) → ${fullName(child)} (${name(child)}), ${Math.round(distanceKm(from, to)).toLocaleString('fr-FR')} km` })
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

/** Même endroit, à une centaine de mètres près : une seule marque. */
const spotOf = (at: LatLon) => at.map((v) => v.toFixed(3)).join()
const listed = (lines: string[], most = 8) => [...lines.slice(0, most), ...(lines.length > most ? [`et ${lines.length - most} autres`] : [])].map(esc).join('<br>')
/** Chaque branche a sa courbure : deux trajets entre les mêmes lieux ne se recouvrent pas. */
const BEND = [0.13, 0.21, -0.13, -0.21]

function Controls({ player, total, label, text }: { player: Player; total: number; label: string; text: string }) {
  const { step, playing, toggle, seek, speed, setSpeed } = player
  return (
    <span className="moves-player">
      <button className="btn small primary" onClick={toggle}>{playing ? '❚❚ Pause' : '▶ Lecture'}</button>
      <button className="iconbtn" onClick={() => seek(step - 1)} disabled={step === 0} aria-label="Étape précédente" title="Étape précédente">‹</button>
      <input type="range" min={0} max={total} value={step} aria-label={label} aria-valuetext={text} onChange={(e) => seek(Number(e.target.value))} />
      <button className="iconbtn" onClick={() => seek(step + 1)} disabled={step === total} aria-label="Étape suivante" title="Étape suivante">›</button>
      <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="Vitesse" title="Vitesse">
        <option value={0.5}>× 0,5</option>
        <option value={1}>× 1</option>
        <option value={2}>× 2</option>
      </select>
    </span>
  )
}

export function AncestorMoves({ map, coords, dark }: { map: L.Map; coords: Coords; dark: boolean }) {
  const db = useDb()
  const { moves, missing } = useMemo(() => ancestorMoves(db, coords), [db, coords])
  const oldest = useMemo(() => moves.reduce((most, m) => Math.max(most, m.gen), 0), [moves])
  // Une étape par génération, de la plus lointaine au Sosa 1 ; après la dernière, tous les trajets
  const total = moves.length ? oldest + 1 : 0
  const [off, setOff] = useState<number[]>([])
  const paint = useRef<(t: number, off: number[]) => void>()
  const player = usePlayer(total, (t) => paint.current?.(t, off))

  useEffect(() => {
    if (moves.length) map.fitBounds(L.latLngBounds(moves.flatMap((m) => [m.from, m.to])), { padding: [40, 40], maxZoom: 10, animate: false })
  }, [map, moves])

  useEffect(() => {
    const group = L.layerGroup().addTo(map)
    const renderer = L.svg({ padding: 0.5 }).addTo(map)
    const colors = COLORS[dark ? 'dark' : 'light']
    // Les ancêtres d'une même branche qui font le même trajet partagent un trait
    const flows = new Map<string, Move[]>()
    const spots = new Map<string, { at: LatLon; visits: { leg: number; branch: number; end: boolean }[]; names: Map<string, string> }>()
    const visit = (at: LatLon, who: Person, leg: number, branch: number, end: boolean) => {
      const spot = spots.get(spotOf(at)) ?? { at, visits: [], names: new Map<string, string>() }
      spot.visits.push({ leg, branch, end })
      spot.names.set(who.id, `${fullName(who)}, ${splitPlace(who.birth!.place!).name}`)
      spots.set(spotOf(at), spot)
    }
    for (const m of moves) {
      const leg = oldest - m.gen
      visit(m.from, m.who, leg, m.branch, false)
      visit(m.to, m.child, leg, m.branch, true)
      if (spotOf(m.from) === spotOf(m.to)) continue
      const key = `${m.gen}|${m.branch}|${spotOf(m.from)}|${spotOf(m.to)}`
      const flow = flows.get(key)
      if (flow) flow.push(m)
      else flows.set(key, [m])
    }
    const lines = [...flows.values()].map((list) => {
      const [m] = list
      const look = { color: colors[m.branch], weight: 2.5 + Math.min(4, Math.log2(list.length) * 1.3) }
      return { leg: oldest - m.gen, branch: m.branch, draw: trace(map, group, renderer, m.from, m.to, BEND[m.branch], look, listed(list.map((x) => x.text))) }
    })
    const marks = [...spots.values()].map(({ at, visits, names }) => {
      const mark = L.circleMarker(at, { renderer, radius: Math.min(14, 4 + Math.sqrt(names.size) * 1.6), weight: 2, fillOpacity: 0.75, className: 'trace-spot' }).bindTooltip(listed([...names.values()])).addTo(group)
      return { el: mark.getElement() as SVGElement, visits, look: '' }
    })
    const neutral = getComputedStyle(document.documentElement).getPropertyValue('--muted').trim() || '#777'

    // Beaucoup de trajets : plus transparents, sinon ils se recouvrent
    const all = Math.max(0.35, 0.8 - lines.length / 600)
    paint.current = (t, hidden) => {
      const whole = t >= total, now = Math.floor(t)
      for (const { leg, branch, draw } of lines) {
        // Ce qui précède reste visible, de plus en plus pâle
        const opacity = hidden.includes(branch) ? 0 : whole ? all : leg === now ? 1 : Math.max(0.18, 0.6 - 0.16 * (now - leg - 1))
        draw(whole ? 1 : travelled(t, leg), opacity)
      }
      for (const m of marks) {
        const seen = m.visits.filter((v) => !hidden.includes(v.branch) && (whole || (v.end ? arrived(t, v.leg) : t >= v.leg)))
        const branches = new Set(seen.map((v) => v.branch))
        const color = branches.size === 1 ? colors[[...branches][0]] : neutral
        const opacity = !seen.length ? '0' : whole || seen.some((v) => v.leg === now) ? '1' : '0.45'
        if (m.look === color + opacity) continue
        m.look = color + opacity
        Object.assign(m.el.style, { opacity, stroke: color, fill: color, pointerEvents: opacity === '0' ? 'none' : '' })
      }
    }
    return () => {
      paint.current = undefined
      group.remove()
      renderer.remove()
    }
  }, [map, moves, oldest, total, dark])
  // Le dessin vient d'être refait : il reprend au même instant
  const { step } = player
  useEffect(() => player.redraw(), [moves, dark]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!moves.length) return <p className="muted small">Aucun déplacement à montrer : il faut le lieu de naissance d’un ancêtre et de son enfant, tous deux localisés sur la carte.</p>
  const gen = oldest - step
  const shown = moves.filter((m) => (step === total || m.gen === gen) && !off.includes(m.branch))
  const stayed = shown.filter((m) => spotOf(m.from) === spotOf(m.to)).length
  const went = shown.length - stayed
  const years = shown.flatMap((m) => m.who.birth?.date?.year ?? []).sort((a, b) => a - b)
  const year = years[Math.floor(years.length / 2)]
  const counts = `${went} trajet${went > 1 ? 's' : ''}${stayed ? ` · ${stayed} sur place` : ''}`
  const title = step === total ? 'Toutes les générations' : `Génération ${gen + 2} → ${gen + 1}`
  return (
    <div className="moves">
      <Controls player={player} total={total} label="Génération" text={title} />
      <span className="small moves-text" aria-live={player.playing ? 'off' : 'polite'}>
        <b>{title}</b>{step < total && year && `, vers ${year}`} · {counts}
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
  // Événements successifs au même endroit : un seul arrêt
  const stops = useMemo(() => {
    const out: { at: LatLon; steps: { n: number; e: GEvent }[] }[] = []
    steps.forEach((s, i) => {
      const last = out[out.length - 1]
      if (last && spotOf(last.at) === spotOf(s.at)) last.steps.push({ n: i + 1, e: s.e })
      else out.push({ at: s.at, steps: [{ n: i + 1, e: s.e }] })
    })
    return out
  }, [steps])
  const total = Math.max(0, stops.length - 1)
  const paint = useRef<(t: number) => void>()
  const player = usePlayer(total, (t) => paint.current?.(t))

  useEffect(() => {
    const group = L.layerGroup().addTo(map)
    const renderer = L.svg({ padding: 0.5 }).addTo(map)
    const color = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#2f6f5e'
    const lines = stops.slice(1).map((s, i) => trace(map, group, renderer, stops[i].at, s.at, 0.14, { color, weight: 3 }))
    // Plusieurs passages au même endroit : un seul repère, qui les cite tous
    const spots = new Map<string, { at: LatLon; first: number; n: number[]; lines: string[] }>()
    stops.forEach((s, i) => {
      const spot = spots.get(spotOf(s.at)) ?? { at: s.at, first: i, n: [], lines: [] }
      for (const { n, e } of s.steps) {
        spot.n.push(n)
        spot.lines.push(`${n}. ${e.label} · ${e.date!.text}`)
      }
      spots.set(spotOf(s.at), spot)
    })
    const pins = [...spots.values()].map(({ at, first, n, lines }) => {
      const text = n.length > 2 ? `${n[0]}…${n[n.length - 1]}` : n.join('·')
      const pin = L.marker(at, { icon: L.divIcon({ className: 'route-pin', html: `<span>${text}</span>`, iconSize: [30, 30] }), title: lines.join('\n') })
        .bindPopup(`<div class="map-popup">${lines.map((l) => `<div>${esc(l)}</div>`).join('')}</div>`)
        .addTo(group)
      return { el: pin.getElement()!, first }
    })
    paint.current = (t) => {
      const whole = t >= total, now = Math.floor(t)
      lines.forEach((draw, leg) => draw(whole ? 1 : travelled(t, leg), whole ? 0.8 : leg === now ? 1 : 0.45))
      for (const { el, first } of pins) el.classList.toggle('waiting', !whole && first > 0 && !arrived(t, first - 1))
    }
    if (steps.length) map.fitBounds(L.latLngBounds(steps.map((s) => s.at)), { padding: [50, 50], maxZoom: 11, animate: false })
    return () => {
      paint.current = undefined
      group.remove()
      renderer.remove()
    }
  }, [map, steps, stops, total])
  useEffect(() => player.redraw(), [stops]) // eslint-disable-line react-hooks/exhaustive-deps

  const km = steps.slice(1).reduce((n, s, i) => n + distanceKm(steps[i].at, s.at), 0)
  const to = player.step < total ? stops[player.step + 1].steps[0].e : undefined
  const text = to ? `${to.label} · ${to.date!.text}${to.place ? ` · ${splitPlace(to.place).name}` : ''}` : ''
  return (
    <div className="moves">
      <span>
        Parcours de <PersonLink p={person} />
      </span>
      {total > 0 && <Controls player={player} total={total} label="Étape" text={text || 'Tout le parcours'} />}
      <span className={to ? 'small moves-text' : 'muted small moves-text'} aria-live={player.playing ? 'off' : 'polite'}>
        {text || (steps.length ? `${steps.length} étape${steps.length > 1 ? 's' : ''} datée${steps.length > 1 ? 's' : ''} et localisée${steps.length > 1 ? 's' : ''} · ${Math.round(km).toLocaleString('fr-FR')} km à vol d’oiseau` : 'Aucun événement à la fois daté et localisé.')}
      </span>
    </div>
  )
}
