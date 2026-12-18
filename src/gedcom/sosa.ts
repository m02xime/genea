import { freshHeader, setSub } from './edit'
import { parentsOf, type Database, type Person } from './model'
import { child } from './parse'

/** Balise d'en-tête qui désigne le Sosa 1 (« 1 _ROOT @I12@ »), lue aussi chez d'autres logiciels. */
const ROOT_TAG = '_ROOT'

const headOf = (db: Database) => db.roots.find((r) => r.tag === 'HEAD')

/**
 * Sosa 1 désigné explicitement dans le fichier : `_ROOT` dans l'en-tête (écrit par Généa quand on
 * choisit le Sosa 1, et par certains logiciels), sinon une personne portant `_SOSA 1`.
 */
function declaredRoot(db: Database): Person | undefined {
  const ptr = child(headOf(db), ROOT_TAG)?.pointer
  const fromHead = ptr ? db.persons.get(ptr) : undefined
  if (fromHead) return fromHead
  for (const p of db.persons.values()) if (child(p.node, '_SOSA')?.value.trim() === '1') return p
  return undefined
}

/**
 * Sosa 1 de l'arbre : celui que le fichier désigne, sinon la première personne du fichier
 * (Filae, qui n'a pas de balise pour cela, place en tête la personne racine de l'arbre).
 */
export function sosaRoot(db: Database): Person | undefined {
  return declaredRoot(db) ?? db.persons.values().next().value
}

/** Le Sosa 1 a-t-il été choisi (balise du fichier), ou est-ce la première personne par défaut ? */
export function sosaRootIsDeclared(db: Database): boolean {
  return !!declaredRoot(db)
}

/** Désigne `personId` comme Sosa 1, dans l'en-tête du fichier : le choix suit l'export et la synchro. */
export function setSosaRoot(db: Database, personId: string) {
  let head = headOf(db)
  if (!head) {
    head = freshHeader()
    db.roots.unshift(head)
  }
  setSub(head, ROOT_TAG, personId)
}

/**
 * Numéro Sosa de chaque ancêtre de `root` (2n = père, 2n+1 = mère). Un ancêtre présent par
 * plusieurs lignées (implexe) garde son plus petit numéro. BigInt : au-delà d'une cinquantaine
 * de générations, les numéros dépassent la précision des nombres ordinaires.
 */
export function sosaNumbers(db: Database, root: Person): Map<string, bigint> {
  const nums = new Map<string, bigint>([[root.id, 1n]])
  // Génération par génération, dans l'ordre croissant des numéros : la première fois
  // qu'on rencontre quelqu'un, c'est avec son plus petit numéro.
  let level: [Person, bigint][] = [[root, 1n]]
  while (level.length) {
    const next: [Person, bigint][] = []
    for (const [p, n] of level) {
      const { father, mother } = parentsOf(db, p)
      for (const [parent, m] of [[father, 2n * n], [mother, 2n * n + 1n]] as const) {
        if (!parent || nums.has(parent.id)) continue
        nums.set(parent.id, m)
        next.push([parent, m])
      }
    }
    level = next
  }
  return nums
}

export type Lineage = 'all' | 'direct' | 'paternal' | 'maternal'

/**
 * Personnes d'une lignée du Sosa 1 : lui et tous ses ascendants directs, ou seulement le côté
 * de son père (Sosa 2 et ses ascendants) ou de sa mère (Sosa 3 et ses ascendants).
 * Le Sosa 1 fait partie de chaque lignée. `undefined` : pas de filtre.
 */
export function lineageMembers(db: Database, lineage: Lineage): Set<string> | undefined {
  if (lineage === 'all') return undefined
  const root = sosaRoot(db)
  if (!root) return new Set()
  if (lineage === 'direct') return new Set(sosaNumbers(db, root).keys())
  const { father, mother } = parentsOf(db, root)
  const side = lineage === 'paternal' ? father : mother
  return new Set([root.id, ...(side ? sosaNumbers(db, side).keys() : [])])
}
