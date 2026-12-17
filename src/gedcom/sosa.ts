import { parentsOf, type Database, type Person } from './model'

/**
 * Sosa 1 de l'arbre : la première personne du fichier GEDCOM. Les GEDCOM (Filae notamment)
 * n'ont pas de balise pour la désigner, mais placent en tête la personne racine de l'arbre.
 */
export function sosaRoot(db: Database): Person | undefined {
  return db.persons.values().next().value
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
