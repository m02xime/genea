// Zone où l'on déplace et zoome un dessin sans barre de défilement : souris, molette, doigts, clavier et mini-carte.
// Seul ce qui est proche de l'écran est dessiné.

import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import type { Box } from '../gedcom/ascent'

export interface CanvasHandle {
  /** Amène une case au milieu (ou à sa place d'origine : sans argument, le point de départ). */
  center: (box?: Box) => void
  /** Montre tout le dessin. */
  fit: () => void
}
interface Props {
  /** change quand le dessin change de sujet ; la position est retenue par sujet */
  name: string
  label: string
  bounds: Box
  /** endroit montré en premier, et par « Recentrer » */
  focus: Box
  /** place de cet endroit dans la largeur (0,5 : au milieu) */
  anchor?: number
  /** à l'ouverture, partie à montrer si elle tient : la personne et ses proches */
  start?: Box
  /** s'ouvre toujours en entier */
  whole?: boolean
  onClear: () => void
  /** `near` : la case est-elle proche de l'écran ? `scale` : zoom, par paliers */
  children: (near: (b: Box) => boolean, scale: number) => ReactNode
  /** contenu de la mini-carte, dans les coordonnées du dessin */
  map: ReactNode
  /** par-dessus le dessin (panneau de la personne choisie) */
  overlay?: ReactNode
}

interface View {
  x: number
  y: number
  k: number
}
const MAX = 3
/** En dessous, les noms ne se lisent plus : le premier affichage montre une partie du dessin. */
const READABLE = 0.62
const START = 0.9
/** Bord du dessin qui reste toujours visible. */
const HOLD = 80
const MARGIN = { side: 24, top: 20, bottom: 64 }
const kept = new Map<string, { x: number; y: number; k: number }>()
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))
/** Largeur utile d'une page A4, en pixels : debout pour un dessin carré, couchée pour un arbre large. */
const PAPER = { portrait: 700, landscape: 1040 }
/** Places des cases (`data-glide`) et vue, pour les faire glisser jusqu'à leur nouvelle place. */
interface Scene {
  cards: Map<string, { x: number; y: number }>
  view: View
}
/** Dernier dessin quitté : recentrer l'arbre en ouvre un autre, où l'on retrouve les mêmes personnes. */
let left: (Scene & { at: number }) | undefined
function cardsOf(root: HTMLElement | null) {
  const out = new Map<string, { x: number; y: number; el: HTMLElement }>()
  for (const el of root?.querySelectorAll<HTMLElement>('[data-glide]') ?? []) {
    const key = el.dataset.glide!
    if (!out.has(key)) out.set(key, { x: parseFloat(el.style.left), y: parseFloat(el.style.top), el })
  }
  return out
}
function glide(before: Scene, cards: ReturnType<typeof cardsOf>, view: View, root: HTMLElement) {
  if (!before.cards.size || cards.size > 250 || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const timing = { duration: 420, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
  const zoom = before.view.k / view.k
  let moved = false
  for (const [key, { x, y, el }] of cards) {
    const from = before.cards.get(key)
    if (!from) {
      el.animate({ opacity: [0, 1] }, { duration: 300, delay: 80, easing: 'ease-out', fill: 'backwards' })
      moved = true
      continue
    }
    const dx = (before.view.x + from.x * before.view.k - view.x) / view.k - x
    const dy = (before.view.y + from.y * before.view.k - view.y) / view.k - y
    if (Math.abs(dx) + Math.abs(dy) < 1 && Math.abs(zoom - 1) < 0.01) continue
    moved = true
    el.animate({ transform: [`translate(${dx}px, ${dy}px) scale(${zoom})`, 'none'], transformOrigin: ['0 0', '0 0'] }, timing)
  }
  if (moved) root.querySelector('.tc-lines')?.animate({ opacity: [0, 1] }, { duration: 260, delay: 220, easing: 'ease-out', fill: 'backwards' })
}
const EVERYTHING: Box = { x: -1e9, y: -1e9, w: 2e9, h: 2e9 }

export const TreeCanvas = forwardRef<CanvasHandle, Props>(function TreeCanvas(props, handle) {
  const { name, label, bounds, map, overlay, children } = props
  const last = useRef(props)
  last.current = props
  const frame = useRef<HTMLDivElement>(null)
  const surface = useRef<HTMLDivElement>(null)
  const layer = useRef<HTMLDivElement>(null)
  const mapSvg = useRef<SVGSVGElement>(null)
  const mapView = useRef<SVGRectElement>(null)
  const [ready, setReady] = useState<Box>({ x: 0, y: 0, w: 0, h: 0 })
  const [scale, setScale] = useState(1)

  // Tout ce qui bouge vit hors de React : un déplacement ne redessine rien
  const [tools] = useState(() => {
    const size = { w: 0, h: 0 }
    let view: View = { x: 0, y: 0, k: 1 }
    let drawn: Box = { x: 0, y: 0, w: 0, h: 0 }
    let frameId = 0
    /** avant l'ouverture, la zone est mesurée sans rien montrer */
    let isOpen = false
    /** à l'impression, tout est dessiné */
    let printing = false
    /** dernière vue demandée par un bouton : refaite si la taille change, jusqu'au prochain geste */
    let aim: ((animated: boolean) => void) | undefined

    const fitScale = (b = last.current.bounds) => Math.min(Math.max(80, size.w - 2 * MARGIN.side) / (b.w || 1), Math.max(80, size.h - MARGIN.top - MARGIN.bottom) / (b.h || 1), 1.15)
    const smallest = () => Math.min(0.25, fitScale())
    const hold = ({ x, y, k }: View): View => {
      const { bounds: b } = last.current
      return { k, x: clamp(x, HOLD - (b.x + b.w) * k, size.w - HOLD - b.x * k), y: clamp(y, HOLD - (b.y + b.h) * k, size.h - HOLD - b.y * k) }
    }
    const place = (v: View) => {
      view = hold(v)
      const { x, y, k } = view
      if (!layer.current || !surface.current) return
      layer.current.style.transform = `translate(${x}px, ${y}px) scale(${k})`
      const dot = 24 * k * (k < 0.5 ? 2 : 1)
      surface.current.style.backgroundPosition = `${x}px ${y}px`
      surface.current.style.backgroundSize = `${dot}px ${dot}px`
      const shown = { x: -x / k, y: -y / k, w: size.w / k, h: size.h / k }
      const rect = mapView.current
      if (rect) for (const [a, value] of [['x', shown.x], ['y', shown.y], ['width', shown.w], ['height', shown.h]] as const) rect.setAttribute(a, String(value))
      const inside = shown.x >= drawn.x && shown.y >= drawn.y && shown.x + shown.w <= drawn.x + drawn.w && shown.y + shown.h <= drawn.y + drawn.h
      if (!printing && (!inside || drawn.w > 4 * shown.w)) setReady((drawn = { x: shown.x - shown.w / 2, y: shown.y - shown.h / 2, w: 2 * shown.w, h: 2 * shown.h }))
      setScale(1.25 ** Math.floor(Math.log(k) / Math.log(1.25)))
      const { name: key } = last.current
      kept.delete(key)
      kept.set(key, { x: shown.x + shown.w / 2, y: shown.y + shown.h / 2, k })
      if (kept.size > 50) kept.delete(kept.keys().next().value!)
    }
    const stop = () => cancelAnimationFrame(frameId)
    const release = () => {
      stop()
      aim = undefined
    }
    /** Amène un point du dessin à un endroit de l'écran. */
    const show = (c: { x: number; y: number }, k: number, animated: boolean, at = { x: size.w / 2, y: size.h / 2 }) => {
      stop()
      const to = hold({ x: at.x - c.x * k, y: at.y - c.y * k, k })
      // Page cachée : aucune image d'animation n'arriverait
      if (!animated || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) return place(to)
      const from = view, start = performance.now()
      const step = (now: number) => {
        const t = clamp((now - start) / 380, 0, 1), e = 1 - (1 - t) ** 3
        const mix = (a: number, b: number) => a + (b - a) * e
        place({ x: mix(from.x, to.x), y: mix(from.y, to.y), k: mix(from.k, to.k) })
        if (t < 1) frameId = requestAnimationFrame(step)
      }
      frameId = requestAnimationFrame(step)
    }
    const middle = (b: Box) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 })
    const free = () => ({ x: size.w / 2, y: (size.h + MARGIN.top - MARGIN.bottom) / 2 })
    const fit = (animated = true) => {
      aim = fit
      show(middle(last.current.bounds), fitScale(), animated, free())
    }
    const center = (box?: Box, animated = true) => {
      const k = Math.max(view.k, START)
      aim = (again) => {
        // Sur téléphone, le panneau de la personne choisie couvre le bas
        const at = box && size.w < 640 ? { x: size.w / 2, y: size.h * 0.3 } : { x: size.w * (box ? 0.5 : last.current.anchor ?? 0.5), y: free().y }
        show(middle(box ?? last.current.focus), k, again, at)
      }
      aim(animated)
    }
    const restart = (animated: boolean) => {
      aim = restart
      const { whole, bounds: b, focus: f, anchor = 0.5, start } = last.current
      if (whole || fitScale() >= READABLE) show(middle(b), fitScale(), animated, free())
      else if (start && fitScale(start) >= READABLE) show(middle(start), Math.min(fitScale(start), START), animated, free())
      else show(middle(f), START, animated, { x: Math.max(size.w * anchor, (f.w * START) / 2 + 12), y: free().y }) // la carte de départ reste entière sur un écran étroit
    }
    const zoomAt = (factor: number, at: { x: number; y: number }) => {
      release()
      const k = clamp(view.k * factor, smallest(), MAX)
      place({ k, x: at.x - ((at.x - view.x) * k) / view.k, y: at.y - ((at.y - view.y) * k) / view.k })
    }
    const zoomBy = (factor: number) => {
      release()
      show({ x: (size.w / 2 - view.x) / view.k, y: (size.h / 2 - view.y) / view.k }, clamp(view.k * factor, smallest(), MAX), true)
    }
    const pan = (dx: number, dy: number) => {
      release()
      place({ ...view, x: view.x + dx, y: view.y + dy })
    }
    const measure = () => {
      const box = surface.current!
      if (box.clientWidth === size.w && box.clientHeight === size.h) return
      const c = { x: (size.w / 2 - view.x) / view.k, y: (size.h / 2 - view.y) / view.k }
      Object.assign(size, { w: box.clientWidth, h: box.clientHeight })
      if (!isOpen) return
      if (aim) aim(false)
      else show(c, view.k, false)
    }
    /** Ouvre le sujet : là où on l'avait laissé, sinon au point de départ. */
    const open = (animated: boolean) => {
      isOpen = true
      const at = kept.get(last.current.name)
      if (!at) return restart(animated)
      release()
      show(at, at.k, animated)
    }
    /** Les limites ont changé (générations, personne ajoutée). */
    const settle = () => (aim ? aim(false) : place(view))
    const print = (on: boolean) => {
      printing = on
      setReady(on ? EVERYTHING : drawn)
    }
    return { fit, center, zoomAt, zoomBy, pan, show, measure, open, settle, print, stop, release, scaleNow: () => view.k, viewNow: () => view, screenOf: () => size }
  })
  useImperativeHandle(handle, () => ({ center: (box) => tools.center(box), fit: () => tools.fit() }), [tools])

  // La zone occupe tout le bas de la fenêtre : la page elle-même n'a pas à défiler
  useLayoutEffect(() => {
    const el = frame.current!
    const size = () => {
      // Barre de navigation du téléphone
      const nav = document.querySelector<HTMLElement>('.bottomnav')?.offsetHeight ?? 0
      const below = (parseFloat(getComputedStyle(document.body).paddingBottom) || 0) + nav
      el.style.height = `${Math.max(340, window.innerHeight * (nav ? 0.4 : 0.55), Math.floor(window.innerHeight - el.getBoundingClientRect().top - window.scrollY - below - 16))}px`
      tools.measure()
    }
    size()
    const ro = new ResizeObserver(size)
    ro.observe(document.body)
    ro.observe(el)
    if (el.parentElement) ro.observe(el.parentElement)
    window.addEventListener('resize', size)
    return () => {
      tools.stop()
      ro.disconnect()
      window.removeEventListener('resize', size)
    }
  }, [tools])

  // Avant tout changement de vue : d'où partent les cases
  const cards = useRef<Scene['cards']>(new Map())
  const before = useRef<Scene>()
  useLayoutEffect(() => {
    if (cards.current.size) before.current = { cards: cards.current, view: tools.viewNow() }
    else if (left && performance.now() - left.at < 1000) before.current = left
    left = undefined
  }, [name, bounds.x, bounds.y, bounds.w, bounds.h, tools])
  useLayoutEffect(
    () => () => {
      if (cards.current.size) left = { cards: cards.current, view: tools.viewNow(), at: performance.now() }
    },
    [tools],
  )

  const opened = useRef(false)
  useLayoutEffect(() => {
    tools.open(opened.current)
    opened.current = true
  }, [name, tools])
  useLayoutEffect(() => tools.settle(), [bounds.x, bounds.y, bounds.w, bounds.h, tools])

  // Après la nouvelle vue : les cases y glissent. Rien n'est encore dessiné au tout premier passage.
  useLayoutEffect(() => {
    const now = cardsOf(layer.current)
    if (!now.size) return
    if (before.current) glide(before.current, now, tools.viewNow(), layer.current!)
    before.current = undefined
    cards.current = now
  })

  // À l'impression, tout le dessin est sur la page, à la largeur du papier
  useEffect(() => {
    const start = () => flushSync(() => tools.print(true))
    const end = () => tools.print(false)
    window.addEventListener('beforeprint', start)
    window.addEventListener('afterprint', end)
    return () => {
      window.removeEventListener('beforeprint', start)
      window.removeEventListener('afterprint', end)
    }
  }, [tools])

  // Gestes : un pointeur déplace, deux pincent, la molette zoome autour du pointeur
  useEffect(() => {
    const el = surface.current!
    const at = (e: { clientX: number; clientY: number }) => {
      const b = el.getBoundingClientRect()
      return { x: e.clientX - b.left, y: e.clientY - b.top }
    }
    const held = new Map<number, { x: number; y: number }>()
    let from = { x: 0, y: 0 }
    let moved = false
    const down = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return
      if (!held.size) {
        moved = false
        from = at(e)
      }
      held.set(e.pointerId, at(e))
    }
    const move = (e: PointerEvent) => {
      const before = held.get(e.pointerId)
      if (!before) return
      const now = at(e)
      if (!moved && held.size === 1 && Math.hypot(now.x - from.x, now.y - from.y) < 6) return
      if (!moved) {
        moved = true
        el.classList.add('dragging')
      }
      if (!el.hasPointerCapture(e.pointerId)) el.setPointerCapture(e.pointerId)
      const other = [...held].find(([id]) => id !== e.pointerId)?.[1]
      held.set(e.pointerId, now)
      if (!other) return tools.pan(now.x - before.x, now.y - before.y)
      const spread = (p: { x: number; y: number }) => Math.max(1, Math.hypot(p.x - other.x, p.y - other.y))
      tools.pan((now.x - before.x) / 2, (now.y - before.y) / 2)
      tools.zoomAt(spread(now) / spread(before), { x: (now.x + other.x) / 2, y: (now.y + other.y) / 2 })
    }
    const up = (e: PointerEvent) => {
      if (held.delete(e.pointerId) && !held.size) el.classList.remove('dragging')
    }
    // Le clic qui suit un déplacement ne choisit personne
    const click = (e: MouseEvent) => {
      if (!moved || e.detail === 0) return
      moved = false
      e.preventDefault()
      e.stopPropagation()
    }
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const delta = e.deltaY * (e.deltaMode === 1 ? 33 : 1) * (e.ctrlKey ? 4 : 1)
      tools.zoomAt(Math.exp(-delta * 0.0015), at(e))
    }
    el.addEventListener('pointerdown', down)
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
    el.addEventListener('click', click, true)
    el.addEventListener('wheel', wheel, { passive: false })
    return () => {
      el.removeEventListener('pointerdown', down)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
      el.removeEventListener('click', click, true)
      el.removeEventListener('wheel', wheel)
    }
  }, [tools])

  const onMap = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.type === 'pointerdown') e.currentTarget.setPointerCapture(e.pointerId)
    else if (!e.buttons) return
    const matrix = mapSvg.current?.getScreenCTM()
    if (!matrix) return
    tools.release()
    tools.show(new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse()), tools.scaleNow(), false)
  }
  const near = (b: Box) => b.x < ready.x + ready.w && b.x + b.w > ready.x && b.y < ready.y + ready.h && b.y + b.h > ready.y

  return (
    <div
      className="tc"
      ref={frame}
      style={{ '--tc-x': `${-bounds.x}px`, '--tc-y': `${-bounds.y}px`, '--tc-w': `${bounds.w}px`, '--tc-h': `${bounds.h}px`, '--tc-print': Math.min(1, PAPER[props.whole ? 'portrait' : 'landscape'] / (bounds.w || 1)) } as React.CSSProperties}
      onKeyDown={(e) => {
        if (e.ctrlKey || e.metaKey || e.altKey) return
        const step = { ArrowLeft: [80, 0], ArrowRight: [-80, 0], ArrowUp: [0, 80], ArrowDown: [0, -80] }[e.key]
        // Les flèches déplacent le dessin quand on y est entré au clavier ; sinon ↑ ↓ changent de génération
        if (step && e.target === surface.current && surface.current.matches(':focus-visible')) {
          tools.pan(step[0], step[1])
          e.preventDefault()
          e.nativeEvent.stopPropagation()
        } else if (e.key === '+' || e.key === '=') tools.zoomBy(1.3)
        else if (e.key === '-') tools.zoomBy(1 / 1.3)
        else if (e.key === 'Escape') last.current.onClear()
      }}
      onFocus={(e) => {
        // Une case atteinte au clavier revient à l'écran
        const target = e.target as Element
        if (!layer.current?.contains(target) || !target.matches(':focus-visible')) return
        const c = target.getBoundingClientRect(), s = surface.current!.getBoundingClientRect()
        const out = (a: number, b: number, from: number, to: number) => (a < from + 10 ? from + 40 - a : b > to - 10 ? to - 40 - b : 0)
        const dx = out(c.left, c.right, s.left, s.right), dy = out(c.top, c.bottom, s.top, s.bottom - 50)
        if (dx || dy) tools.pan(dx, dy)
      }}
    >
      <div className="tc-surface" ref={surface} tabIndex={0} role="group" aria-label={label} onClick={(e) => e.target === e.currentTarget && last.current.onClear()}>
        <div className="tc-layer" ref={layer}>
          <div className="tc-origin">{children(near, scale)}</div>
        </div>
      </div>
      <div className="tc-tools" role="group" aria-label="Zoom">
        <button type="button" onClick={() => tools.zoomBy(1 / 1.3)} aria-label="Dézoomer" title="Dézoomer (molette)">−</button>
        <button type="button" onClick={() => tools.zoomBy(1.3)} aria-label="Zoomer" title="Zoomer (molette)">+</button>
        <button type="button" onClick={() => tools.fit()}>Tout voir</button>
        <button type="button" onClick={() => tools.center()}>Recentrer</button>
      </div>
      <svg className="tc-map" ref={mapSvg} viewBox={`${bounds.x} ${bounds.y} ${bounds.w || 1} ${bounds.h || 1}`} aria-hidden="true" onPointerDown={onMap} onPointerMove={onMap}>
        {map}
        <rect ref={mapView} className="tc-map-view" vectorEffect="non-scaling-stroke" />
      </svg>
      {overlay}
    </div>
  )
})
