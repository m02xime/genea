import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from 'react'
import { fullName, lifespan, otherParentsOf, parentsOf, siblingsOf, splitPlace, unionsOf, type Database, type Family, type Person } from '../gedcom/model'
import { go, href } from '../router'
import { sosaNumbers, sosaRoot } from '../gedcom/sosa'
import { getPref, setPref } from '../storage'
import { Empty, PersonChip, SexDot, useDb } from './common'
import { AddPersonDialog } from './EditDialogs'
import { openOnKey } from './forms'
import { AncestryList, ModeSeg, Wheel, type AncestryMode } from './Wheel'

// Chemin de descente : en remontant vers un ancêtre, on retient l'enfant d'où l'on vient,
// pour pouvoir redescendre exactement par le même chemin (« une génération en avant »).
const DOWN_KEY = 'genea.pedigreeDown'
function readDown(): Record<string, string> {
  try {
    return JSON.parse(sessionStorage.getItem(DOWN_KEY) ?? '{}')
  } catch {
    return {}
  }
}
function rememberPath(steps: [string, string][]) {
  const map = readDown()
  for (const [ancestor, child] of steps) map[ancestor] = child
  try {
    sessionStorage.setItem(DOWN_KEY, JSON.stringify(map))
  } catch {
    /* sans stockage, la descente propose simplement les enfants */
  }
}

/** « son épouse », « son époux », « son conjoint » */
const relWord = (p: Person) => (p.sex === 'M' ? 'son époux' : p.sex === 'F' ? 'son épouse' : 'son conjoint')

/** Case compacte d'un frère ou d'une sœur, dans la colonne de la personne centrale. */
function SiblingBox({ p, half, onOpen }: { p: Person; half: boolean; onOpen: (id: string) => void }) {
  return (
    <div
      className={`ped-box ped-sibling ped-${p.sex}`}
      onClick={() => onOpen(p.id)}
      role="button"
      tabIndex={0}
      onKeyDown={openOnKey}
      title={`${fullName(p)} ${lifespan(p)}\n${p.sex === 'F' ? 'Sœur' : p.sex === 'M' ? 'Frère' : 'Frère ou sœur'}${half ? ' (demi)' : ''} — recentrer sur cette personne`}
    >
      <div className="ped-name">
        <SexDot sex={p.sex} /> {p.given.split(' ')[0]} <b>{p.surname}</b>
      </div>
      <div className="ped-meta">
        {half ? 'demi-' : ''}
        {p.sex === 'F' ? 'sœur' : p.sex === 'M' ? 'frère' : 'fratrie'} · {lifespan(p) || '—'}
      </div>
    </div>
  )
}

const short = (p: Person) => `${p.given.split(' ')[0]} ${p.surname}`.trim()

/**
 * Une façon de lire l'ascendance de la personne :
 * - ses parents de naissance (par défaut) ;
 * - une autre famille de parents : adoptive, d'accueil, ou l'autre union d'un parent (mère et beau-père…) ;
 * - la belle-famille : l'ascendance d'un conjoint.
 */
interface PedView {
  key: string
  label: string
  detail: string
  /** personne au centre de l'arbre (la personne, ou son conjoint pour la belle-famille) */
  subject: Person
  /** couple placé au rang des parents à la place des parents de naissance */
  family?: Family
  /** mention affichée sur les parents qui ne sont pas de naissance (« beau-père », « adoption »…) */
  tags?: Map<string, string>
  /** parent de naissance dont c'est l'autre union (pour le badge sur sa case) */
  via?: string
}

function viewsOf(db: Database, root: Person): PedView[] {
  const { father, mother, family } = parentsOf(db, root)
  const views: PedView[] = [
    {
      key: 'sang',
      label: 'Ses parents',
      detail: father || mother ? [father, mother].filter(Boolean).map((p) => short(p!)).join(' & ') : 'parents inconnus',
      subject: root,
    },
  ]
  // Familles recomposées : l'autre union du père ou de la mère (« sa mère et son beau-père »)
  for (const parent of [mother, father]) {
    if (!parent) continue
    for (const u of unionsOf(db, parent)) {
      if (u.family.id === family?.id || !u.spouse) continue
      const step = u.spouse.sex === 'F' ? 'belle-mère' : u.spouse.sex === 'M' ? 'beau-père' : 'beau-parent'
      views.push({
        key: `fam:${u.family.id}`,
        label: `${parent === mother ? 'Sa mère' : 'Son père'} et ${short(u.spouse)}`,
        detail: `${step} · autre union de ${parent === mother ? 'sa mère' : 'son père'}`,
        subject: root,
        family: u.family,
        tags: new Map([[u.spouse.id, step]]),
        via: parent.id,
      })
    }
  }
  // Autres familles de parents déclarées dans le GEDCOM (adoption, famille d'accueil…)
  for (const o of otherParentsOf(db, root)) {
    if (views.some((v) => v.family?.id === o.family.id)) continue
    const names = [o.father, o.mother].filter(Boolean).map((p) => short(p!))
    views.push({
      key: `fam:${o.family.id}`,
      label: `Parents (${o.kind})`,
      detail: names.join(' & ') || 'parents inconnus',
      subject: root,
      family: o.family,
      tags: new Map([o.father, o.mother].filter((p): p is Person => !!p).map((p) => [p.id, o.kind])),
    })
  }
  // Belle-famille : ascendance de chaque conjoint
  for (const u of unionsOf(db, root)) {
    if (!u.spouse) continue
    views.push({
      key: `conj:${u.spouse.id}`,
      label: `Belle-famille`,
      detail: `ascendance de ${relWord(u.spouse)} ${short(u.spouse)}`,
      subject: u.spouse,
    })
  }
  return views
}

const ZOOM_MIN = 0.3
const ZOOM_MAX = 2

/**
 * Déplacement « comme dans un canevas » : glisser avec la souris pour se déplacer,
 * molette (ou les boutons) pour zoomer et dézoomer autour du pointeur.
 */
export function useCanvas(resetKey: string, pref = 'pedZoom', zoomMax = ZOOM_MAX) {
  const clampZoom = (z: number) => Math.min(zoomMax, Math.max(ZOOM_MIN, Math.round(z * 1000) / 1000))
  const ref = useRef<HTMLDivElement>(null)
  const [zoom, setZoomState] = useState(() => {
    const z = Number(getPref(pref))
    return z ? clampZoom(z) : 1
  })
  const drag = useRef<{ x: number; y: number; left: number; top: number; moved: boolean; id: number } | null>(null)
  const swallowClick = useRef(false)
  // Point à garder immobile pendant un zoom (coordonnées dans la zone visible)
  const anchor = useRef<{ x: number; y: number; from: number } | null>(null)

  // Zoom courant lu par la molette : plusieurs crans arrivent avant le rendu suivant
  const zoomNow = useRef(zoom)
  const setZoom = (target: number, at?: { x: number; y: number }) => {
    const el = ref.current
    const z = clampZoom(target)
    if (!el || z === zoomNow.current) return
    // Si un zoom est déjà en attente de rendu, on garde son point de départ
    anchor.current = { ...(at ?? { x: el.clientWidth / 2, y: el.clientHeight / 2 }), from: anchor.current?.from ?? zoomNow.current }
    zoomNow.current = z
    setZoomState(z)
    setPref(pref, z === 1 ? null : String(z))
  }
  const step = (dir: 1 | -1, at?: { x: number; y: number }) => setZoom(zoomNow.current * (dir > 0 ? 1.2 : 1 / 1.2), at)

  useLayoutEffect(() => {
    const el = ref.current, a = anchor.current
    if (!el || !a) return
    const r = zoom / a.from
    el.scrollLeft = (el.scrollLeft + a.x) * r - a.x
    el.scrollTop = (el.scrollTop + a.y) * r - a.y
    anchor.current = null
  }, [zoom])

  /** Ramène la personne centrale au milieu de la zone visible. */
  const center = () => {
    const el = ref.current
    if (!el) return
    // La roue est centrée ; l'arbre part de la gauche
    el.scrollTo({ left: pref === 'pedZoom' ? 0 : (el.scrollWidth - el.clientWidth) / 2, top: (el.scrollHeight - el.clientHeight) / 2 })
  }
  useLayoutEffect(center, [resetKey])

  // Le canevas occupe tout le bas de la fenêtre : la page elle-même n'a pas à défiler
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const fit = () => {
      const pageBottom = parseFloat(getComputedStyle(document.body).paddingBottom) || 0
      const h = Math.floor(window.innerHeight - el.getBoundingClientRect().top - window.scrollY - pageBottom - 16)
      el.style.height = `${Math.max(320, h)}px`
      // Côté du plus grand carré visible : la roue entière y tient au zoom 100 %
      el.style.setProperty('--fit', `${Math.max(260, Math.min(el.clientWidth - 22, el.clientHeight - 34))}px`)
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(document.body)
    window.addEventListener('resize', fit)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', fit)
    }
  }, [])

  // Molette : zoom progressif autour du pointeur (écouteur non passif pour empêcher le défilement de la page)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      // deltaMode 1 = lignes (certaines souris), 0 = pixels ; pincement du pavé tactile = ctrlKey
      const delta = e.deltaY * (e.deltaMode === 1 ? 33 : 1) * (e.ctrlKey ? 3 : 1)
      const b = el.getBoundingClientRect()
      setZoom(zoomNow.current * Math.exp(-delta * 0.0015), { x: e.clientX - b.left, y: e.clientY - b.top })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  })

  // Écran tactile : pincer à deux doigts pour zoomer (un doigt fait défiler, géré par le navigateur)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    let before = 0
    const spread = (e: TouchEvent) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY)
    const start = (e: TouchEvent) => {
      before = e.touches.length === 2 ? spread(e) : 0
    }
    const move = (e: TouchEvent) => {
      if (e.touches.length !== 2 || !before) return
      e.preventDefault()
      const now = spread(e), b = el.getBoundingClientRect()
      setZoom(zoomNow.current * (now / before), {
        x: (e.touches[0].clientX + e.touches[1].clientX) / 2 - b.left,
        y: (e.touches[0].clientY + e.touches[1].clientY) / 2 - b.top,
      })
      before = now
    }
    el.addEventListener('touchstart', start, { passive: true })
    el.addEventListener('touchmove', move, { passive: false })
    return () => {
      el.removeEventListener('touchstart', start)
      el.removeEventListener('touchmove', move)
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const handlers = {
    onPointerDown: (e: RPointerEvent<HTMLDivElement>) => {
      if (e.pointerType !== 'mouse' || e.button !== 0 || (e.target as Element).closest('input, select, textarea')) return
      const el = ref.current!
      drag.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop, moved: false, id: e.pointerId }
    },
    onPointerMove: (e: RPointerEvent<HTMLDivElement>) => {
      const d = drag.current, el = ref.current
      if (!d || !el) return
      const dx = e.clientX - d.x, dy = e.clientY - d.y
      if (!d.moved && Math.hypot(dx, dy) < 5) return
      if (!d.moved) {
        d.moved = true
        el.setPointerCapture(d.id)
        el.classList.add('dragging')
      }
      el.scrollLeft = d.left - dx
      el.scrollTop = d.top - dy
    },
    onPointerUp: () => {
      const d = drag.current
      drag.current = null
      if (!d?.moved) return
      ref.current?.classList.remove('dragging')
      // Le clic qui suit un glisser ne doit pas ouvrir la personne sous le pointeur
      swallowClick.current = true
      setTimeout(() => (swallowClick.current = false), 0)
    },
    onClickCapture: (e: React.MouseEvent) => {
      if (!swallowClick.current) return
      e.preventDefault()
      e.stopPropagation()
      swallowClick.current = false
    },
  }
  return { ref, zoom, step, setZoom, center, handlers }
}

/** Ascendance d'une personne, dans la présentation choisie. */
export function Pedigree({ id }: { id: string }) {
  const [mode, setMode] = useState<AncestryMode>(() => (getPref('pedMode') as AncestryMode | null) ?? 'arbre')
  const modes = (
    <ModeSeg
      mode={mode}
      onChange={(m) => {
        setMode(m)
        setPref('pedMode', m === 'arbre' ? null : m)
      }}
    />
  )
  if (mode === 'roue') return <Wheel id={id} modes={modes} />
  if (mode === 'liste') return <AncestryList id={id} modes={modes} />
  return <PedigreeTree id={id} modes={modes} />
}

/** Arbre d'ascendance en éventail horizontal (numérotation Sosa-Stradonitz). */
function PedigreeTree({ id, modes }: { id: string; modes: ReactNode }) {
  const db = useDb()
  const [gens, setGens] = useState(() => Number(getPref('gens')) || 4)
  const [viewKey, setViewKey] = useState('sang')
  const [showChildren, setShowChildren] = useState(false)
  const [adding, setAdding] = useState<{ child: Person; relation: 'father' | 'mother' } | null>(null)
  const root = db.persons.get(id)
  const canvas = useCanvas(`${id}|${viewKey}`)

  const views = root ? viewsOf(db, root) : []
  const view = views.find((v) => v.key === viewKey) ?? views[0]
  const subject = view?.subject
  const spouse = view?.key.startsWith('conj:') ? subject : undefined
  const tags = view?.tags ?? new Map<string, string>()
  /** Recentrer l'arbre sur quelqu'un : on repart de ses parents de naissance. */
  const goBlood = (personId: string) => go('arbre', personId)

  // sosa[n] : 1 = racine (la personne, ou son conjoint en mode belle-famille), 2n = père, 2n+1 = mère
  const total = 2 ** gens
  const sosa: (Person | undefined)[] = new Array(total)
  sosa[1] = subject
  for (let n = 1; subject && n < total / 2; n++) {
    const p = sosa[n]
    if (!p) continue
    // Au premier rang, le couple de la vue choisie (mère et beau-père, parents adoptifs…)
    const f = n === 1 ? view?.family : undefined
    const { father, mother } = f
      ? { father: f.husb ? db.persons.get(f.husb) : undefined, mother: f.wife ? db.persons.get(f.wife) : undefined }
      : parentsOf(db, p)
    sosa[2 * n] = father
    sosa[2 * n + 1] = mother
  }
  const children = root ? unionsOf(db, root).flatMap((u) => u.children) : []

  // Fratrie : ordre de la famille (trié par naissance) ; les aînés au-dessus, les cadets en dessous
  // Dans une famille recomposée, la fratrie montrée est celle du nouveau couple (demi-frères et sœurs)
  const family = view?.family ?? (subject ? parentsOf(db, subject).family : undefined)
  const recomposed = !!view?.via
  const order = family?.children ?? []
  const idx = subject ? order.indexOf(subject.id) : -1
  const full = new Set(recomposed ? [] : order)
  const above = idx > 0 ? order.slice(0, idx).map((c) => db.persons.get(c)).filter((p): p is Person => !!p) : []
  const below = (idx >= 0 ? order.slice(idx + 1) : []).map((c) => db.persons.get(c)).filter((p): p is Person => !!p)
  // Demi-frères et sœurs (autre union d'un parent) : à la suite, en dessous
  const half = recomposed
    ? order.map((c) => db.persons.get(c)).filter((p): p is Person => !!p && p.id !== subject?.id)
    : subject && !view?.family
      ? siblingsOf(db, subject).filter((s) => !full.has(s.id))
      : []
  const belowAll = recomposed ? half : [...below, ...half]
  const aboveAll = recomposed ? [] : above

  // Génération suivante : l'enfant d'où l'on vient, sinon l'enfant unique
  const remembered = root ? readDown()[root.id] : undefined
  const forward = children.find((c) => c.id === remembered) ?? (children.length === 1 ? children[0] : undefined)

  const goForward = () => {
    if (forward) go('arbre', forward.id)
    else if (children.length) setShowChildren(true)
  }
  const sosa1 = sosaRoot(db)
  const atSosa1 = !!root && root.id === sosa1?.id
  const rootSosa = root && sosa1 && !atSosa1 ? sosaNumbers(db, sosa1).get(root.id) : undefined
  const goOrigin = () => {
    if (sosa1 && !atSosa1) go('arbre', sosa1.id)
  }
  const goUp = () => {
    const parent = sosa[2] ?? sosa[3]
    if (subject && parent) {
      rememberPath([[parent.id, subject.id]])
      goBlood(parent.id)
    }
  }

  // ↑ : monter au père (ou à la mère) ; ↓ : une génération en avant
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('.modal')) return
      if (e.target instanceof Element && e.target.closest('input, textarea, select')) return
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        goUp()
      } else if (e.key === 'ArrowDown') {
        e.preventDefault()
        goForward()
      } else if (e.key === 'Home' && sosa1 && !atSosa1) {
        e.preventDefault()
        goOrigin()
      }
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  })

  useEffect(() => {
    setShowChildren(false)
    setViewKey('sang')
  }, [id])

  if (!root) return <Empty>Personne introuvable.</Empty>

  const rows = 2 ** (gens - 1)
  const rowH = gens > 4 ? 34 : 56
  // La colonne centrale doit pouvoir contenir la fratrie de part et d'autre de la personne
  const siblingH = gens > 4 ? 40 : 48
  const minHeight = (2 * Math.max(aboveAll.length, belowAll.length) + 1) * siblingH

  const setG = (g: number) => {
    setGens(g)
    setPref('gens', String(g))
  }

  /** Recentre sur l'ancêtre n en retenant le chemin pour redescendre. */
  const climb = (n: number) => {
    const steps: [string, string][] = []
    for (let m = n; m > 1; m >>= 1) {
      const a = sosa[m], c = sosa[m >> 1]
      if (a && c) steps.push([a.id, c.id])
    }
    rememberPath(steps)
    goBlood(sosa[n]!.id)
  }

  const box = (p: Person, n: number, g: number) => {
    const tag = n <= 3 ? tags.get(p.id) : undefined
    return (
      <div
        className={`ped-box ped-${p.sex} ${n === 1 ? 'ped-root' : ''} ${tag ? 'ped-step' : ''} ${gens > 4 && g >= 4 ? 'compact' : ''}`}
        onClick={() => (n === 1 ? go('fiche', p.id) : climb(n))}
        role="button"
        tabIndex={0}
        onKeyDown={openOnKey}
        title={`${fullName(p)} ${lifespan(p)}\n${n === 1 ? 'Clic : ouvrir sa fiche' : 'Clic : centrer l’arbre sur cette personne'}`}
      >
        <div className="ped-name">
          <SexDot sex={p.sex} /> {p.given.split(' ')[0]} <b>{p.surname}</b>
        </div>
        <div className="ped-meta">
          {tag ? <span className="ped-tag">{tag}</span> : <span className="sosa">{n}</span>} {lifespan(p)}
          {p.birth?.place && g < 4 && <span className="ped-place"> · {splitPlace(p.birth.place).name}</span>}
        </div>
        {n > 1 && (
          <a
            className="ped-fiche"
            href={href('fiche', p.id)}
            onClick={(e) => e.stopPropagation()}
            title={`Ouvrir la fiche de ${fullName(p)}`}
            aria-label={`Fiche de ${fullName(p)}`}
          >
            Fiche
          </a>
        )}
        {g === gens - 1 && p.famc.length > 0 && <span className="ped-more">▸</span>}
      </div>
    )
  }

  /** Sur un parent de naissance, accès direct à ses autres unions (« aussi avec Stéphane BOSQUIER »). */
  const otherUnions = (p: Person, n: number) =>
    view?.key === 'sang' && (n === 2 || n === 3)
      ? views.filter((v) => v.via === p.id).map((v) => (
          <button key={v.key} className="ped-union" onClick={() => setViewKey(v.key)} title={`Afficher l’arbre avec ${v.label.toLowerCase()}`}>
            ♥ aussi avec {v.label.replace(/^(Sa mère|Son père) et /, '')} →
          </button>
        ))
      : []

  /** Parent manquant : la case vide permet de l'ajouter sans quitter l'arbre. */
  const unknown = (of: Person, n: number) => {
    const mother = n % 2 === 1
    // Dans une famille recomposée, le parent absent n'est pas un parent de naissance : simple mention
    if (n < 4 && view?.family) return <div className="ped-box ped-unknown">{mother ? 'Mère inconnue' : 'Père inconnu'}</div>
    return (
      <button
        type="button"
        className="ped-box ped-unknown ped-add"
        onClick={() => setAdding({ child: of, relation: mother ? 'mother' : 'father' })}
        title={`Ajouter ${mother ? 'la mère' : 'le père'} de ${fullName(of)}`}
      >
        + {mother ? 'Mère' : 'Père'}
      </button>
    )
  }

  return (
    <div className="pedigree-page">
      <div className="toolbar">
        <h1>
          {spouse ? 'Belle-famille de' : 'Ascendance de'} {root.given} <span className="surname">{root.surname}</span>
        </h1>
        {sosa1 && (atSosa1 || rootSosa !== undefined) && (
          <span
            className="muted small"
            title={atSosa1 ? 'La numérotation Sosa part de cette personne' : `Numéro Sosa de ${fullName(root)} dans l’ascendance de ${fullName(sosa1)}`}
          >
            Sosa <span className="sosa">{atSosa1 ? '1' : rootSosa!.toLocaleString('fr-FR')}</span>
            {atSosa1 ? ' · racine de l’arbre' : ` de ${short(sosa1)}`}
          </span>
        )}
        {modes}
        <div className="seg">
          <button onClick={goUp} disabled={!sosa[2] && !sosa[3]} title="Centrer l’arbre sur le parent (↑)">
            ↑ Parent
          </button>
          <button
            onClick={goForward}
            disabled={!children.length}
            title={
              forward
                ? `Redescendre vers ${fullName(forward)} (↓)`
                : children.length
                  ? 'Choisir l’enfant vers lequel redescendre (↓)'
                  : 'Aucun enfant connu'
            }
          >
            ↓ Enfant
          </button>
          <button
            onClick={goOrigin}
            disabled={!sosa1 || atSosa1}
            title={
              sosa1 && !atSosa1
                ? `Revenir au Sosa 1 : ${fullName(sosa1)}, racine de l’arbre (Début)`
                : 'Vous êtes au Sosa 1 de l’arbre'
            }
          >
            ⤓ Sosa 1
          </button>
        </div>
        <div className="seg">
          {[3, 4, 5, 6].map((g) => (
            <button key={g} className={g === gens ? 'on' : ''} onClick={() => setG(g)}>
              {g} gén.
            </button>
          ))}
        </div>
        <div className="seg" role="group" aria-label="Zoom">
          <button onClick={() => canvas.step(-1)} disabled={canvas.zoom <= ZOOM_MIN} title="Dézoomer (molette)">
            −
          </button>
          <button onClick={() => canvas.setZoom(1)} title="Taille normale">
            {Math.round(canvas.zoom * 100)} %
          </button>
          <button onClick={() => canvas.step(1)} disabled={canvas.zoom >= ZOOM_MAX} title="Zoomer (molette)">
            +
          </button>
          <button onClick={canvas.center} title="Revenir à la personne centrale">
            ⌖
          </button>
        </div>
        <a className="btn" href={href('fiche', root.id)}>
          Voir la fiche
        </a>
      </div>
      {views.length > 1 && (
        <div className="ped-views" role="radiogroup" aria-label="Famille affichée dans l’arbre">
          <span className="ped-views-title">Afficher</span>
          {views.map((v) => (
            <button
              key={v.key}
              role="radio"
              aria-checked={v === view}
              className={`ped-view ${v === view ? 'on' : ''}`}
              onClick={() => setViewKey(v.key)}
            >
              <b>{v.label}</b>
              <span>{v.detail}</span>
            </button>
          ))}
        </div>
      )}
      <p className="muted small ped-help">
        Glisser pour se déplacer · molette pour zoomer ou dézoomer · clic sur une personne : l’arbre se centre sur elle · <b>Fiche</b> : ouvrir sa fiche · <kbd>↑</kbd> <kbd>↓</kbd> monter ou
        descendre d’une génération · <kbd>Début</kbd> revenir au Sosa 1
      </p>

      {children.length > 0 && (
        <div className={`ped-children ${showChildren ? 'highlight' : ''}`}>
          <span className="ped-children-title">↓ {showChildren ? 'Vers quel enfant redescendre ?' : 'Enfants'}</span>
          {children.map((c) => (
            <PersonChip key={c.id} p={c} view="arbre" />
          ))}
        </div>
      )}
      <div className="ped-canvas" ref={canvas.ref} {...canvas.handlers}>
      <div
        className="pedigree"
        style={{
          gridTemplateColumns: `repeat(${gens}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(${rows}, minmax(${rowH}px, auto))`,
          minHeight,
          minWidth: gens * 190,
          zoom: canvas.zoom,
        }}
      >
        {Array.from({ length: total - 1 }, (_, k) => k + 1).map((n) => {
          const g = Math.floor(Math.log2(n))
          const i = n - 2 ** g
          const span = 2 ** (gens - 1 - g)
          const p = sosa[n]
          const hasParents = g < gens - 1 && p // parents connus, ou cases pour les ajouter
          return (
            <div
              key={n}
              className={`ped-slot ${hasParents ? 'has-parents' : ''}`}
              style={{ gridColumn: g + 1, gridRow: `${i * span + 1} / span ${span}` }}
            >
              {n === 1 && p ? (
                // Personne centrale au milieu exact de sa colonne, fratrie de part et d'autre
                <div className="ped-rootcol">
                  <div className="ped-sibs above">
                    {aboveAll.map((s) => (
                      <SiblingBox key={s.id} p={s} half={false} onOpen={goBlood} />
                    ))}
                  </div>
                  {box(p, n, g)}
                  <div className="ped-sibs below">
                    {belowAll.map((s) => (
                      <SiblingBox key={s.id} p={s} half={!full.has(s.id)} onOpen={goBlood} />
                    ))}
                  </div>
                </div>
              ) : p ? (
                <div className="ped-stack">
                  {box(p, n, g)}
                  {otherUnions(p, n)}
                </div>
              ) : (
                g > 0 && sosa[n >> 1] && unknown(sosa[n >> 1]!, n)
              )}
            </div>
          )
        })}
      </div>
      </div>
      {adding && <AddPersonDialog person={adding.child} relation={adding.relation} onClose={() => setAdding(null)} />}
    </div>
  )
}
