// Frise : chaque personne est une barre, de sa naissance à son décès, devant les grands événements.

import { useEffect, useMemo, useRef, useState } from 'react'
import { branchOf } from '../gedcom/ascent'
import { couldMeet, HISTORY, lifeOf, livedThrough, type Life } from '../gedcom/lives'
import { fullName, lifespan } from '../gedcom/model'
import { isExact } from '../gedcom/period'
import { lineageMembers, sosaNumbers, sosaRoot } from '../gedcom/sosa'
import { href } from '../router'
import { getPref, setPref } from '../storage'
import { BranchLegend } from './AncestorPanel'
import { Empty, useDb } from './common'
import { LineageSeg, useLineage } from './Lineage'

const ROW = 28
const HEAD = 64
/** Lignes dessinées au-dessus et au-dessous de l'écran. */
const SPARE = 12
const STEPS = [5, 10, 20, 25, 50, 100, 200]
const ZOOMS = [1, 2, 4, 8]
const plural = (n: number, word: string) => `${n.toLocaleString('fr-FR')} ${word}${n > 1 ? 's' : ''}`

export function Lives() {
  const db = useDb()
  const [lineage, setLineage] = useLineage()
  const [order, setOrder] = useState(() => getPref('lifeOrder') ?? 'naissance')
  const [zoom, setZoom] = useState(1)
  const [chosen, setChosen] = useState<string>()
  const box = useRef<HTMLDivElement>(null)
  const [view, setView] = useState({ top: 0, width: 900, height: 600 })

  const sosa = useMemo(() => {
    const root = sosaRoot(db)
    return root ? sosaNumbers(db, root) : new Map<string, bigint>()
  }, [db])
  const { lives, unknown } = useMemo(() => {
    const members = lineageMembers(db, lineage)
    const list = [...db.persons.values()].filter((p) => !members || members.has(p.id))
    const lives = list.map((p) => lifeOf(db, p)).filter((l): l is Life => !!l)
    return { lives, unknown: list.length - lives.length }
  }, [db, lineage])
  const rows = useMemo(() => {
    const bySosa = (a: Life, b: Life) => {
      const x = sosa.get(a.p.id), y = sosa.get(b.p.id)
      if (x === undefined || y === undefined) return x === y ? a.start - b.start : x === undefined ? 1 : -1
      return x < y ? -1 : 1
    }
    return [...lives].sort(order === 'sosa' ? bySosa : (a, b) => a.start - b.start || a.end - b.end)
  }, [lives, order, sosa])

  const me = lives.find((l) => l.p.id === chosen)
  const met = useMemo(() => (me ? lives.filter((l) => l !== me && couldMeet(me, l)) : []), [lives, me])

  // Taille de la zone, pour que toute la frise tienne dans la largeur
  const some = rows.length > 0
  useEffect(() => {
    const el = box.current
    if (!el) return
    const measure = () => setView({ top: el.scrollTop, width: el.clientWidth, height: el.clientHeight })
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [some])

  const names = view.width < 560 ? 118 : 210
  const first = Math.floor((Math.min(...lives.map((l) => l.from)) - 5) / 10) * 10
  const last = Math.max(...lives.map((l) => l.to)) + 8
  const scale = (Math.max(200, view.width - names - 12) * zoom) / Math.max(1, last - first)
  const x = (year: number) => names + (year - first) * scale
  const width = x(last)
  const step = STEPS.find((s) => s * scale >= 52) ?? 500
  const ticks: number[] = []
  for (let y = Math.ceil(first / step) * step; y <= last; y += step) ticks.push(y)
  // Noms des événements : sur deux lignes, et seulement ceux qui ont la place
  const ends = [-1e9, -1e9]
  const events = HISTORY.filter((h) => h.to >= first && h.from <= last).map((h) => {
    const left = Math.max(names + 2, x(h.from)), room = h.label.length * 6.4 + 10
    const lane = left + room > width ? -1 : ends.findIndex((e) => e <= left)
    if (lane >= 0) ends[lane] = left + room
    return { ...h, lane, left }
  })

  /** Change l'échelle en gardant au même endroit l'année au milieu de l'écran. */
  const zoomTo = (z: number) => {
    const el = box.current
    const center = el ? (el.scrollLeft + (view.width - names) / 2) / zoom : 0
    setZoom(z)
    requestAnimationFrame(() => el && (el.scrollLeft = center * z - (view.width - names) / 2))
  }
  const from = Math.max(0, Math.floor(view.top / ROW) - SPARE)
  const shown = rows.slice(from, from + Math.ceil(view.height / ROW) + 2 * SPARE)
  const years = (l: Life) => {
    const text = lifespan(l.p) || (l.start === l.end ? `vers ${l.start}` : `vers ${l.start} – ${l.end}`)
    const exact = isExact(l.p.birth?.date) && isExact(l.p.death?.date)
    return exact ? `${text}, ${l.end - l.start} ans environ` : text
  }

  return (
    <div className="lives-page wide">
      <div className="toolbar">
        <h1>Frise des vies</h1>
        <LineageSeg value={lineage} onChange={setLineage} label="Personnes affichées" />
        <select
          className="gen-select"
          aria-label="Ordre"
          value={order}
          onChange={(e) => {
            setOrder(e.target.value)
            setPref('lifeOrder', e.target.value === 'naissance' ? null : e.target.value)
          }}
        >
          <option value="naissance">Par date de naissance</option>
          <option value="sosa">Par génération</option>
        </select>
        <div className="seg" role="group" aria-label="Échelle">
          <button onClick={() => zoomTo(ZOOMS[ZOOMS.indexOf(zoom) - 1])} disabled={zoom === ZOOMS[0]} aria-label="Resserrer les années" title="Resserrer les années">
            −
          </button>
          <button onClick={() => zoomTo(ZOOMS[ZOOMS.indexOf(zoom) + 1])} disabled={zoom === ZOOMS[ZOOMS.length - 1]} aria-label="Étaler les années" title="Étaler les années">
            +
          </button>
        </div>
      </div>
      {!some ? (
        <Empty>Aucune personne datée dans cette sélection.</Empty>
      ) : (
        <>
          <BranchLegend hint="clic : qui a pu connaître qui" />
          <div className="life-info" aria-live="polite">
            {me ? (
              <>
                <p>
                  <a href={href('fiche', me.p.id)}>
                    <b>{fullName(me.p)}</b>
                  </a>{' '}
                  <span className="muted">{years(me)}</span> · a pu connaître <b>{plural(met.length, 'personne')}</b> de cette frise.{' '}
                  <button className="linklike small" onClick={() => setChosen(undefined)}>
                    Tout montrer
                  </button>
                </p>
                {livedThrough(me).length > 0 && (
                  <p className="small muted">
                    A traversé :{' '}
                    {livedThrough(me)
                      .map((h) => `${h.label}${h.age === undefined ? '' : h.age ? ` (vers ${h.age} an${h.age > 1 ? 's' : ''})` : ' (à la naissance)'}`)
                      .join(', ')}
                  </p>
                )}
              </>
            ) : (
              <p className="small muted">
                {plural(rows.length, 'personne')}. Les extrémités pâles sont des dates imprécises ou inconnues.
                {unknown > 0 && ` ${plural(unknown, 'personne')} sans aucun repère de date.`}
              </p>
            )}
          </div>
          <div className="life" ref={box} tabIndex={0} role="group" aria-label="Frise des vies" onScroll={(e) => setView({ ...view, top: e.currentTarget.scrollTop })}>
            <div className="life-inner" style={{ width, height: HEAD + rows.length * ROW }}>
              <div className="life-head" style={{ width, height: HEAD }}>
                <span className="life-corner" style={{ width: names }} />
                {events.map((h) => h.lane >= 0 && (
                  <span key={h.label} className="life-event" style={{ left: h.left, top: 4 + h.lane * 18 }} title={h.from === h.to ? `${h.from}` : `${h.from} – ${h.to}`}>
                    {h.label}
                  </span>
                ))}
                {ticks.map((t) => (
                  <span key={t} className="life-tick" style={{ left: x(t) }}>
                    {t}
                  </span>
                ))}
              </div>
              {ticks.map((t) => <i key={t} className="life-line" style={{ left: x(t), top: HEAD }} />)}
              {events.map((h) => <i key={h.label} className="life-band" style={{ left: x(h.from), top: HEAD, width: Math.max(2, (h.to - h.from) * scale) }} />)}
              {shown.map((l, i) => {
                const n = sosa.get(l.p.id)
                const branch = n === undefined ? undefined : branchOf(n)
                const off = me && me !== l && !couldMeet(me, l)
                return (
                  <button
                    key={l.p.id}
                    type="button"
                    className={`life-row ${branch !== undefined ? `branch-${branch}` : ''} ${me === l ? 'on' : ''} ${off ? 'off' : ''}`}
                    style={{ top: HEAD + (from + i) * ROW, width, height: ROW }}
                    aria-pressed={me === l}
                    title={`${fullName(l.p)} · ${years(l)}`}
                    onClick={() => setChosen(me === l ? undefined : l.p.id)}
                  >
                    <span className="life-name" style={{ width: names }}>
                      {l.p.given.split(' ')[0]} <b>{l.p.surname}</b>
                    </span>
                    <span className="life-doubt" style={{ left: x(l.from), width: Math.max(3, (l.to - l.from) * scale) }} />
                    <span className={`life-bar ${l.alive ? 'alive' : ''}`} style={{ left: x(l.start), width: Math.max(3, (l.end - l.start) * scale) }} />
                  </button>
                )
              })}
            </div>
          </div>
        </>
      )}
    </div>
  )
}
