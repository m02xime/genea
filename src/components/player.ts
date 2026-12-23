// Trajets animés sur la carte : le tracé avance le long d'une courbe, image par image,
// et rien n'est redessiné d'un coup entre deux étapes.

import L from 'leaflet'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { LatLon } from '../gedcom/model'

/** Durée d'une étape à vitesse normale : le trajet, puis un arrêt pour lire. */
const STEP_MS = 2400
const TRAVEL = 0.7
/** Fin d'une étape, juste avant la suivante. */
const END = 0.999
const POINTS = 28

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** Part du trajet parcourue à l'instant `t` pour l'étape `leg` : départ et arrivée en douceur. */
export function travelled(t: number, leg: number): number {
  const p = Math.min(1, Math.max(0, (t - leg) / TRAVEL))
  if (t >= leg && still()) return 1
  return p * p * (3 - 2 * p)
}
export const arrived = (t: number, leg: number) => travelled(t, leg) >= 1

/**
 * Lecture de `total` étapes. Le temps avance d'une unité par étape ; à `total`, tout est montré.
 * `paint` est appelé à chaque image, hors de React : seul un changement d'étape redessine la page.
 */
export function usePlayer(total: number, paint: (t: number) => void) {
  const clock = useRef({ t: total, end: total, before: 0, frame: 0, speed: 1 })
  const draw = useRef(paint)
  draw.current = paint
  const [step, setStep] = useState(total)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1)
  clock.current.speed = speed

  const show = useCallback((t: number) => {
    clock.current.t = t
    setStep(Math.floor(t))
    draw.current(t)
  }, [])
  const stop = useCallback(() => {
    cancelAnimationFrame(clock.current.frame)
    setPlaying(false)
  }, [])
  const run = useCallback((from: number, end: number) => {
    const c = clock.current
    cancelAnimationFrame(c.frame)
    c.end = end
    c.before = performance.now()
    show(from)
    const tick = (now: number) => {
      // Un retard (onglet caché, calcul long) ne fait pas sauter l'animation
      const next = c.t + (Math.min(64, Math.max(0, now - c.before)) * c.speed) / STEP_MS
      c.before = now
      show(Math.min(next, c.end))
      if (next < c.end) c.frame = requestAnimationFrame(tick)
      else setPlaying(false)
    }
    c.frame = requestAnimationFrame(tick)
  }, [show])

  useEffect(() => {
    stop()
    show(total)
    return stop
  }, [total, show, stop])
  // Branche masquée ou remontrée : même instant, nouveau dessin
  useEffect(() => draw.current(clock.current.t))

  return {
    step, playing, speed, setSpeed,
    redraw: () => draw.current(clock.current.t),
    toggle: () => {
      if (playing) return stop()
      setPlaying(true)
      run(clock.current.t >= total ? 0 : clock.current.t, total)
    },
    /** Montre une étape, en la jouant ; `total` : tout. */
    seek: (to: number) => {
      const at = Math.min(total, Math.max(0, to))
      stop()
      if (at === total) show(total)
      else if (still()) show(at + END)
      else run(at, at + END)
    },
  }
}
export type Player = ReturnType<typeof usePlayer>

/** Trajet courbe entre deux lieux ; `bend` l'écarte de la ligne droite, d'un côté ou de l'autre. */
export function trace(map: L.Map, group: L.LayerGroup, renderer: L.Renderer, from: LatLon, to: LatLon, bend: number, look: { color: string; weight: number }, tip?: string) {
  const a = map.project(from, 0), b = map.project(to, 0)
  const over = { x: (a.x + b.x) / 2 - (b.y - a.y) * bend, y: (a.y + b.y) / 2 + (b.x - a.x) * bend }
  const curve = Array.from({ length: POINTS + 1 }, (_, i) => {
    const t = i / POINTS, u = 1 - t
    return L.point(u * u * a.x + 2 * t * u * over.x + t * t * b.x, u * u * a.y + 2 * t * u * over.y + t * t * b.y)
  })
  // Longueur parcourue à chaque point : le repère avance avec le bout du trait
  const run = [0]
  for (let i = 1; i <= POINTS; i++) run.push(run[i - 1] + curve[i].distanceTo(curve[i - 1]))
  const whole = run[POINTS] || 1
  const pointAt = (part: number) => {
    const goal = part * whole
    let i = 1
    while (i < POINTS && run[i] < goal) i++
    const k = (goal - run[i - 1]) / (run[i] - run[i - 1] || 1)
    return map.unproject(curve[i - 1].add(curve[i].subtract(curve[i - 1]).multiplyBy(k)), 0)
  }
  // Tracé jamais coupé au bord de l'écran : sa longueur sert à le faire avancer
  const line = L.polyline(curve.map((p) => map.unproject(p, 0)), { ...look, renderer, noClip: true, smoothFactor: 0.5, className: 'trace' }).addTo(group)
  if (tip) line.bindTooltip(tip, { sticky: true })
  const head = L.circleMarker(from, { renderer, radius: look.weight + 3, color: look.color, weight: 2, fillColor: look.color, fillOpacity: 1, interactive: false, className: 'trace-head' }).addTo(group)
  const path = line.getElement() as SVGElement, dot = head.getElement() as SVGElement
  path.setAttribute('pathLength', '1')
  let drawn = ''
  return (part: number, opacity: number) => {
    const key = `${part}|${opacity}`
    if (key === drawn) return
    drawn = key
    const moving = part > 0 && part < 1 && opacity > 0
    path.style.opacity = part > 0 ? String(opacity) : '0'
    path.style.pointerEvents = part > 0 && opacity > 0 ? '' : 'none'
    path.style.strokeDasharray = part < 1 ? '1 1' : 'none'
    path.style.strokeDashoffset = String(1 - part)
    dot.style.opacity = moving ? '1' : '0'
    if (moving) head.setLatLng(pointAt(part))
  }
}
