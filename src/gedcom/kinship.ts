// Lien de parenté entre deux personnes : ancêtres communs (parenté par le sang), sinon chemin par alliance.

import { parentsOf, siblingsOf, unionsOf, type Database, type Person } from './model'

const bySex = (p: Person, m: string, f: string, u: string) => (p.sex === 'M' ? m : p.sex === 'F' ? f : u)
const great = (n: number) => 'arrière-'.repeat(Math.max(0, n))

/**
 * Ce que B est pour A : « grand-père », « cousine germaine »…
 * @param up générations de A jusqu'à l'ancêtre commun
 * @param down générations de B jusqu'à l'ancêtre commun
 * @param half un seul ancêtre commun (et non un couple)
 */
export function kinshipName(up: number, down: number, b: Person, half = false): string {
  if (!up && !down) return 'la même personne'
  // Au-delà de quatre « arrière- », on compte les générations
  const far = Math.abs(up - down)
  if (!down && up > 6) return `ancêtre direct${bySex(b, '', 'e', '')} (${up} générations)`
  if (!up && down > 6) return `descendant${bySex(b, '', 'e', '')} direct${bySex(b, '', 'e', '')} (${down} générations)`
  if (down === 1 && up > 7) return `${bySex(b, 'grand-oncle', 'grand-tante', 'grand-oncle ou grand-tante')}, à ${far} générations d’écart`
  if (up === 1 && down > 7) return `${bySex(b, 'petit-neveu', 'petite-nièce', 'petit-neveu ou petite-nièce')}, à ${far} générations d’écart`
  if (!down) return up === 1 ? bySex(b, 'père', 'mère', 'parent') : great(up - 2) + bySex(b, 'grand-père', 'grand-mère', 'grand-parent')
  if (!up) return down === 1 ? bySex(b, 'fils', 'fille', 'enfant') : great(down - 2) + bySex(b, 'petit-fils', 'petite-fille', 'petit-enfant')
  if (up === 1 && down === 1) return (half ? 'demi-' : '') + bySex(b, 'frère', 'sœur', half ? 'frère ou demi-sœur' : 'frère ou sœur')
  if (down === 1) return great(up - 3) + (up > 2 ? 'grand-' : '') + bySex(b, 'oncle', 'tante', 'oncle ou tante')
  if (up === 1) return great(down - 3) + (down > 2 ? bySex(b, 'petit-neveu', 'petite-nièce', 'petit-neveu ou petite-nièce') : bySex(b, 'neveu', 'nièce', 'neveu ou nièce'))
  const n = Math.min(up, down)
  const gap = far
  const cousin = bySex(b, 'cousin', 'cousine', 'cousin')
  const name = n === 2 ? `${cousin} ${bySex(b, 'germain', 'germaine', 'germain')}` : n === 3 ? `${cousin} ${bySex(b, 'issu', 'issue', 'issu')} de germains` : `${cousin} au ${n - 1}ᵉ degré`
  return gap ? `${name}, à ${gap} génération${gap > 1 ? 's' : ''} d’écart` : name
}

interface Step {
  person: Person
  dist: number
  /** personne d'où l'on vient en remontant */
  from?: string
}

function ancestorsOf(db: Database, p: Person): Map<string, Step> {
  const out = new Map<string, Step>([[p.id, { person: p, dist: 0 }]])
  // Une Map se parcourt dans l'ordre d'ajout, éléments ajoutés en route compris : parcours en largeur
  for (const { person, dist } of out.values()) {
    const { father, mother } = parentsOf(db, person)
    for (const par of [father, mother]) if (par && !out.has(par.id)) out.set(par.id, { person: par, dist: dist + 1, from: person.id })
  }
  return out
}

function pathDown(steps: Map<string, Step>, top: string): Person[] {
  const path: Person[] = []
  for (let id: string | undefined = top; id; id = steps.get(id)!.from) path.push(steps.get(id)!.person)
  return path
}

export interface BloodLink {
  /** ancêtre commun, ou couple */
  common: Person[]
  up: number
  down: number
  /** de l'ancêtre commun jusqu'à A, et jusqu'à B (ancêtre compris) */
  pathA: Person[]
  pathB: Person[]
  /** ce que B est pour A */
  name: string
}

/** Liens par le sang, du plus proche au plus lointain (plusieurs en cas d'implexe). */
export function bloodLinks(db: Database, a: Person, b: Person): BloodLink[] {
  const ancA = ancestorsOf(db, a), ancB = ancestorsOf(db, b)
  const common = [...ancA.keys()].filter((id) => ancB.has(id))
  // Les ascendants d'un ancêtre commun le sont aussi : on ne garde que les plus proches
  const covered = new Set<string>()
  for (const id of common) {
    const { father, mother } = parentsOf(db, db.persons.get(id)!)
    for (const par of [father, mother]) if (par) covered.add(par.id)
  }
  const links: BloodLink[] = []
  for (const id of common) {
    if (covered.has(id)) continue
    const sa = ancA.get(id)!, sb = ancB.get(id)!
    const pathA = pathDown(ancA, id), pathB = pathDown(ancB, id)
    // Couple : même chemin pour les deux ancêtres, à l'ancêtre près
    const couple = links.find((l) => l.up === sa.dist && l.down === sb.dist && sa.dist && sb.dist && l.pathA[1] === pathA[1] && l.pathB[1] === pathB[1])
    if (couple) couple.common.push(sa.person)
    else links.push({ common: [sa.person], up: sa.dist, down: sb.dist, pathA, pathB, name: '' })
  }
  for (const l of links) l.name = kinshipName(l.up, l.down, b, l.common.length < 2)
  return links.sort((x, y) => x.up + x.down - (y.up + y.down))
}

export interface AllianceStep {
  person: Person
  /** lien avec la personne précédente du chemin : « son père », « son épouse » */
  relation?: string
}

/** Plus court chemin passant par les parents, enfants, frères et sœurs et conjoints ; undefined si rien ne les relie. */
export function alliancePath(db: Database, a: Person, b: Person): AllianceStep[] | undefined {
  const from = new Map<string, { prev?: string; relation?: string }>([[a.id, {}]])
  for (const id of from.keys()) {
    if (id === b.id) break
    const p = db.persons.get(id)!
    const add = (q: Person | undefined, relation: string) => q && !from.has(q.id) && from.set(q.id, { prev: id, relation })
    const { father, mother } = parentsOf(db, p)
    add(father, 'son père')
    add(mother, 'sa mère')
    for (const u of unionsOf(db, p)) {
      if (u.spouse) add(u.spouse, bySex(u.spouse, 'son époux', 'son épouse', 'son conjoint'))
      for (const c of u.children) add(c, bySex(c, 'son fils', 'sa fille', 'son enfant'))
    }
    for (const s of siblingsOf(db, p)) add(s, bySex(s, 'son frère', 'sa sœur', 'son frère ou sa sœur'))
  }
  if (!from.has(b.id)) return undefined
  const path: AllianceStep[] = []
  for (let id: string | undefined = b.id; id; id = from.get(id)!.prev) path.unshift({ person: db.persons.get(id)!, relation: from.get(id)!.relation })
  return path
}
