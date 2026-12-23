// Copie de l'arbre à donner : les personnes sans doute vivantes n'y sont plus que des cases anonymes.

import { PRIVATE_TAGS } from './journal'
import type { Database } from './model'
import { child, children, makeNode, type GNode } from './parse'
import { lifeStatus } from './period'

/** Liens gardés pour que la personne masquée tienne sa place entre ses parents et ses enfants. */
const LINKS = new Set(['FAMC', 'FAMS'])
const FAMILY_LINKS = new Set(['HUSB', 'WIFE', 'CHIL'])

export function isHidden(db: Database, id: string | undefined): boolean {
  const p = id ? db.persons.get(id) : undefined
  // Dans le doute (aucune date pour situer la personne), elle est masquée
  return !!p && lifeStatus(db, p) !== 'mort'
}

/** Copie sans les personnes vivantes, ni les notes, sources et documents qui ne servaient qu'à elles. */
export function withoutLiving(db: Database): { roots: GNode[]; hidden: number } {
  const hidden = new Set([...db.persons.keys()].filter((id) => isHidden(db, id)))
  // Une relation (parrain, témoin…) vers une personne masquée disparaît, où qu'elle soit écrite
  const strip = (n: GNode): GNode => {
    n.children = n.children.filter((c) => !(['ASSO', '_ASSO', 'ALIA', '_WITN'].includes(c.tag) && c.pointer && hidden.has(c.pointer)))
    n.children.forEach(strip)
    return n
  }
  const roots = db.roots
    .filter((r) => !PRIVATE_TAGS.includes(r.tag))
    .map((r) => {
      if (r.tag === 'INDI' && hidden.has(r.xref!)) {
        const sex = child(r, 'SEX')
        return makeNode(0, 'INDI', '', [
          makeNode(1, 'NAME', 'Personne vivante //'),
          ...(sex ? [makeNode(1, 'SEX', sex.value)] : []),
          ...r.children.filter((c) => LINKS.has(c.tag)).map((c) => structuredClone(c)),
        ], r.xref)
      }
      if (r.tag === 'FAM' && [...children(r, 'HUSB'), ...children(r, 'WIFE')].some((c) => hidden.has(c.pointer ?? '')))
        return makeNode(0, 'FAM', '', r.children.filter((c) => FAMILY_LINKS.has(c.tag)).map((c) => structuredClone(c)), r.xref)
      return strip(structuredClone(r))
    })

  // Notes, sources, dépôts et documents devenus orphelins : retirés, ils peuvent parler des personnes masquées
  const byId = new Map(roots.filter((r) => r.xref).map((r) => [r.xref!, r]))
  const reached = new Set<GNode>()
  const visit = (n: GNode) => {
    const target = n.pointer ? byId.get(n.pointer) : undefined
    if (target && !reached.has(target)) {
      reached.add(target)
      visit(target)
    }
    n.children.forEach(visit)
  }
  const RECORDS = new Set(['NOTE', 'SNOTE', 'OBJE', 'SOUR', 'REPO'])
  roots.filter((r) => !RECORDS.has(r.tag)).forEach(visit)
  return { roots: roots.filter((r) => !RECORDS.has(r.tag) || reached.has(r)), hidden: hidden.size }
}
