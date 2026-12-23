// Places des cases de la descendance et de la vue famille. La personne centrale est au point (0, 0).
// Un même calcul sert dans les deux sens : la descendance va vers la droite, la famille se lit de haut en bas.

import { boundsOf, branchOf, type Box, type Link } from './ascent'
import { halfSiblingVia, parentsOf, siblingsOf, unionsOf, type Database, type Person } from './model'

export type RelativeKind = 'person' | 'spouse' | 'ancestor' | 'sibling' | 'unknown'
export interface RelativeCell extends Box {
  key: string
  kind: RelativeKind
  /** la personne ; pour un parent inconnu, l'enfant dont le parent manque */
  p: Person
  /** générations sous la personne centrale (négatif : au-dessus) */
  gen: number
  /** numéro d'Aboville : 1.2 = deuxième enfant du premier enfant */
  number?: string
  /** conjoint de cette personne */
  of?: Person
  sosa?: bigint
  branch?: number
  /** déjà développé ailleurs dans le dessin */
  again?: boolean
  /** des enfants, ou des parents, sont connus au-delà des générations affichées */
  more?: boolean
  half?: boolean
}
export interface Drawing {
  cells: RelativeCell[]
  links: Link[]
  bounds: Box
}

const RIGHT = { w: 226, h: 60, step: 226 + 58, gap: 14 }
const DOWN = { w: 196, h: 60, step: 60 + 56, gap: 16 }
/** Entre deux conjoints. */
const JOIN = 6
const PILL_H = 28

interface Block {
  p: Person
  gen: number
  number: string
  /** place occupée, en travers du sens de lecture */
  size: number
  /** début de la case de la personne dans cette place */
  at: number
  spouses: Person[]
  children: { block: Block; offset: number; spouse: number }[]
  again: boolean
  more: boolean
}

/** Générations de descendants connues, la personne comprise. */
export function descentDepth(db: Database, root: Person): number {
  const seen = new Set([root.id])
  let level = [root], depth = 0
  while (level.length) {
    depth++
    const next: Person[] = []
    for (const p of level)
      for (const u of unionsOf(db, p))
        for (const c of u.children) {
          if (seen.has(c.id)) continue
          seen.add(c.id)
          next.push(c)
        }
    level = next
  }
  return depth
}

function descend(db: Database, root: Person, gens: number, down: boolean): { cells: RelativeCell[]; links: Link[] } {
  const { w, h, step, gap } = down ? DOWN : RIGHT
  const across = down ? w : h, along = down ? h : w
  const seen = new Set<string>()
  const build = (p: Person, gen: number, number: string): Block => {
    const again = seen.has(p.id)
    seen.add(p.id)
    const unions = again ? [] : unionsOf(db, p)
    const block: Block = { p, gen, number, size: 0, at: 0, spouses: unions.flatMap((u) => u.spouse ?? []), children: [], again, more: false }
    const couple = across + block.spouses.length * (across + JOIN)
    if (gen >= gens - 1) block.more = unions.some((u) => u.children.length)
    else {
      let offset = 0, rank = 0
      for (const u of unions)
        for (const c of u.children) {
          const child = build(c, gen + 1, `${number ? `${number}.` : ''}${++rank}`)
          block.children.push({ block: child, offset, spouse: u.spouse ? block.spouses.indexOf(u.spouse) : -1 })
          offset += child.size + gap
        }
    }
    const first = block.children[0], last = block.children[block.children.length - 1]
    if (!first) {
      block.size = couple
      return block
    }
    // Le couple se place en face du milieu de ses enfants
    block.at = (first.offset + first.block.at + last.offset + last.block.at + across) / 2 - couple / 2
    if (block.at < 0) {
      for (const c of block.children) c.offset -= block.at
      block.at = 0
    }
    block.size = Math.max(last.offset + last.block.size, block.at + couple)
    return block
  }
  const top = build(root, 0, '')
  const cells: RelativeCell[] = []
  const links: Link[] = []
  const origin = top.at + across / 2
  const box = (gen: number, at: number): Box => (down ? { x: at, y: gen * step - h / 2, w, h } : { x: gen * step - w / 2, y: at, w, h })
  const put = (b: Block, start: number) => {
    const at = start + b.at - origin
    cells.push({ key: `d${b.number}`, kind: 'person', p: b.p, gen: b.gen, number: b.number, again: b.again, more: b.more, ...box(b.gen, at) })
    b.spouses.forEach((s, i) => cells.push({ key: `s${b.number}-${i}`, kind: 'spouse', p: s, of: b.p, gen: b.gen, ...box(b.gen, at + (i + 1) * (across + JOIN)) }))
    const edge = b.gen * step + along / 2, room = step - along
    for (const c of b.children) {
      // Un seul conjoint : le trait part d'entre les deux cases ; plusieurs : de celle de l'autre parent
      const from = at + (c.spouse < 0 ? across / 2 : b.spouses.length === 1 ? across + JOIN / 2 : (c.spouse + 1) * (across + JOIN) + across / 2)
      const to = start + c.offset + c.block.at - origin + across / 2
      const bend = edge + room / 2 + (b.spouses.length > 1 ? (Math.max(0, c.spouse) % 4) * 6 - 9 : 0)
      const end = edge + room
      let d: string
      if (Math.abs(from - to) < 0.5) d = down ? `M${from} ${edge}V${end}` : `M${edge} ${from}H${end}`
      else d = down ? `M${from} ${edge}V${bend}H${to}V${end}` : `M${edge} ${from}H${bend}V${to}H${end}`
      links.push({ key: `d${c.block.number}`, d })
      put(c.block, start + c.offset)
    }
  }
  put(top, 0)
  return { cells, links }
}

/** Descendance de gauche à droite, chaque conjoint sous la personne. */
export function layoutDescent(db: Database, root: Person, gens: number): Drawing {
  const { cells, links } = descend(db, root, gens, false)
  return { cells, links, bounds: boundsOf(cells) }
}

interface Up {
  p?: Person
  child: Person
  sosa: bigint
  /** place occupée en largeur, et milieu de la case dans cette place */
  size: number
  mid: number
  parents: { up: Up; offset: number }[]
  more: boolean
}

interface FamilyOptions {
  /** générations au-dessus et au-dessous de la personne */
  up: number
  down: number
  siblings: boolean
}

/** Famille de haut en bas : grands-parents, parents, fratrie et conjoints, enfants, petits-enfants. */
export function layoutFamily(db: Database, root: Person, { up, down, siblings }: FamilyOptions): Drawing {
  const { cells, links } = descend(db, root, down + 1, true)
  const { w, h, step, gap } = DOWN
  const top = -h / 2, room = step - h
  const row = cells.filter((c) => c.gen === 0)

  // ——— Ancêtres ———
  const build = (p: Person | undefined, child: Person, sosa: bigint, gen: number): Up => {
    const one: Up = { p, child, sosa, size: w, mid: w / 2, parents: [], more: false }
    if (!p) return one
    const { father, mother } = parentsOf(db, p)
    if (gen >= up) {
      one.more = !!(father || mother)
      return one
    }
    // Au-delà des parents, une case « à ajouter » seulement quand l'autre parent est connu
    if (gen > 0 && !father && !mother) return one
    const a = { up: build(father, p, 2n * sosa, gen + 1), offset: 0 }
    const b = { up: build(mother, p, 2n * sosa + 1n, gen + 1), offset: a.up.size + gap }
    one.mid = (a.up.mid + b.offset + b.up.mid) / 2
    one.size = b.offset + b.up.size
    one.parents = [a, b]
    return one
  }
  /** milieu du père et de la mère */
  const parentAt: (number | undefined)[] = []
  const put = (one: Up, start: number, gen: number) => {
    const middle = start + one.mid, y = gen * step + top
    if (gen < 0) {
      const branch = branchOf(one.sosa)
      if (one.p) cells.push({ key: `a${one.sosa}`, kind: 'ancestor', p: one.p, gen, sosa: one.sosa, branch, more: one.more, x: middle - w / 2, y, w, h })
      else cells.push({ key: `?${one.sosa}`, kind: 'unknown', p: one.child, gen, sosa: one.sosa, branch, x: middle - w / 2 + 28, y: y + h - PILL_H, w: w - 56, h: PILL_H })
    }
    for (const { up: parent, offset } of one.parents) {
      const x = start + offset + parent.mid
      if (gen === 0) parentAt.push(x)
      links.push({ key: `a${parent.sosa}`, branch: branchOf(parent.sosa), d: `M${x} ${y - room}V${y - room / 2}H${middle}V${y}` })
      put(parent, start + offset, gen - 1)
    }
  }
  const above = build(root, root, 1n, 0)
  put(above, -above.mid, 0)

  // ——— Fratrie, de part et d'autre du couple, dans l'ordre de la famille ———
  if (siblings) {
    const order = parentsOf(db, root).family?.children ?? []
    const list = siblingsOf(db, root)
    const older = list.filter((s) => order.includes(s.id) && order.indexOf(s.id) < order.indexOf(root.id))
    const others = list.filter((s) => !older.includes(s))
    const place = (s: Person, x: number) => {
      const half = !order.includes(s.id)
      cells.push({ key: `f${s.id}`, kind: 'sibling', p: s, gen: 0, x, y: top, w, h, half })
      if (!parentAt.length) return
      const middle = x + w / 2
      // Un demi-frère se rattache au seul parent commun, par un trait un peu plus haut
      const via = half ? parentAt[halfSiblingVia(db, root, s) === 'mother' ? 1 : 0] : undefined
      links.push({ key: `f${s.id}`, d: via === undefined ? `M${middle} ${top}V${top - room / 2}H0` : `M${via} ${top - room}V${top - room / 2 - 10}H${middle}V${top}` })
    }
    const left = Math.min(...row.map((c) => c.x)), right = Math.max(...row.map((c) => c.x + c.w))
    older.reverse().forEach((s, i) => place(s, left - (i + 1) * (w + gap)))
    others.forEach((s, i) => place(s, right + gap + i * (w + gap)))
  }
  return { cells, links, bounds: boundsOf(cells) }
}

/** « Fille », « Petit-fils », « Arrière-petite-fille »… */
export function descendantLabel(gen: number, sex: Person['sex']): string {
  if (gen === 0) return 'Personne centrale'
  if (gen > 5) return `Descendant${sex === 'F' ? 'e' : ''} à la ${gen + 1}ᵉ génération`
  const word =
    gen === 1
      ? sex === 'F' ? 'fille' : sex === 'M' ? 'fils' : 'enfant'
      : `${'arrière-'.repeat(gen - 2)}${sex === 'F' ? 'petite-fille' : sex === 'M' ? 'petit-fils' : 'petit-enfant'}`
  return word[0].toUpperCase() + word.slice(1)
}
