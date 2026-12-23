// Places des cases de l'arbre d'ascendance. La personne centrale est en (0, 0), ses ancêtres vont vers la droite.
// Une ligne par bout de branche : une lignée courte ne réserve pas la place d'une lignée complète.

import { parentsOf, type Database, type Family, type Person } from './model'

export interface Box {
  x: number
  y: number
  w: number
  h: number
}
export type CellKind = 'person' | 'unknown' | 'sibling' | 'child'
export interface Cell extends Box {
  key: string
  kind: CellKind
  /** la personne ; pour un parent inconnu, l'enfant dont le parent manque */
  p: Person
  sosa: bigint
  /** 0 : la personne centrale */
  gen: number
  branch?: number
  /** déjà développé ailleurs, sous ce numéro */
  first?: bigint
  /** des parents sont connus au-delà des générations affichées */
  more?: boolean
}
export interface Link {
  key: string
  d: string
  branch?: number
}

export const CARD = { w: 226, h: 60 }
const PILL = { w: 150, h: 28 }
const SMALL = { w: 200, h: 44 }
const COLUMN = CARD.w + 58
const GAP = 12

export const generationOf = (n: bigint) => n.toString(2).length - 1

/** Branche (0 à 3) : celle du grand-parent par lequel passe ce numéro. Le père suit son père, la mère le sien. */
export function branchOf(n: bigint): number | undefined {
  if (n < 2n) return undefined
  if (n < 4n) return n === 2n ? 0 : 2
  return Number(n >> BigInt(generationOf(n) - 2)) - 4
}

export function boundsOf(boxes: Box[]): Box {
  const x = Math.min(...boxes.map((b) => b.x)), y = Math.min(...boxes.map((b) => b.y))
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y }
}

interface Place {
  p: Person
  sosa: bigint
  gen: number
  first?: bigint
  more?: boolean
  parents: (Place | { missing: bigint })[]
}

interface Options {
  /** générations dessinées, la personne comprise */
  gens: number
  /** couple mis au rang des parents à la place des parents de naissance */
  family?: Family
  above: Person[]
  below: Person[]
  children: Person[]
}

export function layoutAscent(db: Database, root: Person, { gens, family, above, below, children }: Options): { cells: Cell[]; links: Link[]; bounds: Box } {
  // Génération par génération : un ancêtre présent par plusieurs lignées est développé sous son plus petit numéro
  const seen = new Map<string, bigint>()
  const top: Place = { p: root, sosa: 1n, gen: 0, parents: [] }
  const queue = [top]
  for (const one of queue) {
    const first = seen.get(one.p.id)
    if (first !== undefined) {
      one.first = first
      continue
    }
    seen.set(one.p.id, one.sosa)
    const f = one.gen === 0 ? family : undefined
    const { father, mother } = f ? { father: db.persons.get(f.husb ?? ''), mother: db.persons.get(f.wife ?? '') } : parentsOf(db, one.p)
    if (one.gen >= gens - 1) {
      one.more = !!(father || mother)
      continue
    }
    one.parents = [father, mother].map((p, i) => {
      const sosa = one.sosa * 2n + BigInt(i)
      if (!p) return { missing: sosa }
      const place: Place = { p, sosa, gen: one.gen + 1, parents: [] }
      queue.push(place)
      return place
    })
  }

  const cells: Cell[] = []
  const links: Link[] = []
  /** milieu de la personne centrale, ramené à 0 à la fin : changer de générations ne la déplace pas */
  let middle = 0
  const elbow = (x1: number, y1: number, x2: number, y2: number) => {
    y1 -= middle
    y2 -= middle
    const mid = (x1 + x2) / 2
    return y1 === y2 ? `M${x1} ${y1}H${x2}` : `M${x1} ${y1}H${mid}V${y2}H${x2}`
  }
  const lines: [bigint, number, number, number, number][] = []
  let next = 0
  /** Pose la branche et renvoie le milieu de la case. */
  const put = (one: Place): number => {
    const x = one.gen * COLUMN
    const ys = one.parents.map((q) => {
      if ('p' in q) return { y: put(q), sosa: q.sosa }
      const y = next + PILL.h / 2
      cells.push({ key: `?${q.missing}`, kind: 'unknown', p: one.p, sosa: q.missing, gen: one.gen + 1, x: x + COLUMN, y: next, ...PILL, branch: branchOf(q.missing) })
      next += PILL.h + GAP
      return { y, sosa: q.missing }
    })
    let mid: number
    if (ys.length) mid = (ys[0].y + ys[ys.length - 1].y) / 2
    else {
      mid = next + CARD.h / 2
      next += CARD.h + GAP
    }
    for (const { y, sosa } of ys) lines.push([sosa, x + CARD.w, mid, x + COLUMN, y])
    cells.push({ key: `${one.sosa}`, kind: 'person', p: one.p, sosa: one.sosa, gen: one.gen, x, y: mid - CARD.h / 2, ...CARD, branch: branchOf(one.sosa), first: one.first, more: one.more })
    return mid
  }
  middle = put(top)
  for (const [sosa, ...at] of lines) links.push({ key: `${sosa}`, d: elbow(...at), branch: branchOf(sosa) })

  // Fratrie au-dessus et au-dessous de la personne, enfants à sa gauche
  const step = SMALL.h + 6
  const side = (list: Person[], y: (i: number) => number, x: number, kind: CellKind) =>
    list.forEach((p, i) => cells.push({ key: `${kind}${p.id}`, kind, p, sosa: 0n, gen: 0, x, y: y(i), ...SMALL }))
  side(above, (i) => middle - CARD.h / 2 - GAP + 6 - (above.length - i) * step, 0, 'sibling')
  side(below, (i) => middle + CARD.h / 2 + GAP + i * step, 0, 'sibling')
  const start = middle - (children.length * step - 6) / 2
  side(children, (i) => start + i * step, -COLUMN, 'child')
  children.forEach((c, i) => links.push({ key: `child${c.id}`, d: elbow(-COLUMN + SMALL.w, start + i * step + SMALL.h / 2, 0, middle) }))

  for (const one of cells) one.y -= middle
  return { cells, links, bounds: boundsOf(cells) }
}

/** Nombre de générations connues, la personne comprise. */
export function depthOf(numbers: Map<string, bigint>): number {
  let most = 1n
  for (const n of numbers.values()) if (n > most) most = n
  return generationOf(most) + 1
}

/** « Père », « Grand-mère »… d'après la génération. */
export function ancestorLabel(gen: number, sex: Person['sex']): string {
  if (gen === 0) return 'Personne centrale'
  if (gen === 1) return sex === 'F' ? 'Mère' : sex === 'M' ? 'Père' : 'Parent'
  if (gen > 4) return `Ancêtre à la ${gen + 1}ᵉ génération`
  const word = `${'arrière-'.repeat(gen - 2)}${sex === 'F' ? 'grand-mère' : sex === 'M' ? 'grand-père' : 'grand-parent'}`
  return word[0].toUpperCase() + word.slice(1)
}
