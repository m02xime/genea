// Copie de l'arbre à donner : les personnes sans doute vivantes n'y sont plus que des cases anonymes.

import { PRIVATE_TAGS } from './journal'
import { normalize, type Database } from './model'
import { child, children, makeNode, type GNode } from './parse'
import { filePath } from './text'
import { lifeStatus } from './period'

/** Liens gardés pour que la personne masquée tienne sa place entre ses parents et ses enfants. */
const LINKS = new Set(['FAMC', 'FAMS'])
const FAMILY_LINKS = new Set(['HUSB', 'WIFE', 'CHIL'])

export function isHidden(db: Database, id: string | undefined): boolean {
  const p = id ? db.persons.get(id) : undefined
  // Dans le doute (aucune date pour situer la personne), elle est masquée
  return !!p && lifeStatus(db, p) !== 'mort'
}

/** Champs qui ne racontent rien : le nom d'une autre personne, une date, un lieu, un chemin de fichier. */
const PLAIN = new Set(['NAME', 'GIVN', 'SURN', 'DATE', 'PLAC', 'FILE', 'FORM', 'LATI', 'LONG', 'SEX', 'LANG', 'MIME', 'MEDI'])
const MAX_WORDS = 8

/** Remplace dans un texte les noms complets des personnes masquées (« Paul Martin », « MARTIN Paul Louis »). */
export function nameShield(names: { given: string; surname: string }[]): (text: string) => string {
  const words = (s: string) => normalize(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  const keys = new Set<string>()
  for (const n of names) {
    const given = words(n.given), surname = words(n.surname)
    if (!given.length || !surname.length) continue
    // Le premier prénom suffit, suivi ou non des autres
    for (let i = 1; i <= given.length; i++) {
      const g = given.slice(0, i)
      keys.add([...g, ...surname].join(' ')).add([...surname, ...g].join(' '))
    }
  }
  if (!keys.size) return (text) => text
  return (text) => {
    const found = [...text.matchAll(/[\p{L}\p{N}\p{M}]+/gu)].map((m) => ({ at: m.index, end: m.index + m[0].length, word: normalize(m[0]) }))
    let out = '', last = 0
    for (let i = 0; i < found.length; i++) {
      let n = Math.min(MAX_WORDS, found.length - i)
      while (n > 1 && !keys.has(found.slice(i, i + n).map((w) => w.word).join(' '))) n--
      if (n < 2) continue
      out += text.slice(last, found[i].at) + 'personne vivante'
      last = found[i + n - 1].end
      i += n - 1
    }
    return last ? out + text.slice(last) : text
  }
}

/** Copie sans les personnes vivantes, ni les notes, sources et documents qui ne servaient qu'à elles. */
export function withoutLiving(db: Database): { roots: GNode[]; hidden: number } {
  const hidden = new Set([...db.persons.keys()].filter((id) => isHidden(db, id)))
  const shield = nameShield([...hidden].map((id) => db.persons.get(id)!))
  // Une photo qui est aussi sur la fiche d'une personne masquée la montrerait sans doute : elle ne part pas
  const faces = new Set([...hidden].flatMap((id) => db.persons.get(id)!.media.map((m) => m.file)))
  const shows = (n: GNode) => faces.size > 0 && n.tag === 'OBJE' && children(n, 'FILE').some((f) => faces.has(filePath(f.value, db.v7)))
  const banned = new Set(db.roots.filter(shows).map((r) => r.xref))
  // Une relation (parrain, témoin…) vers une personne masquée disparaît, où qu'elle soit écrite
  const strip = (n: GNode): GNode => {
    n.children = n.children.filter((c) => !(['ASSO', '_ASSO', 'ALIA', '_WITN'].includes(c.tag) && c.pointer && hidden.has(c.pointer)))
    n.children = n.children.filter((c) => !shows(c) && !(c.tag === 'OBJE' && c.pointer && banned.has(c.pointer)))
    // Les coordonnées de qui a établi le fichier ne partent pas avec lui
    if (n.tag === 'SUBM') n.children = n.children.filter((c) => c.tag === 'NAME')
    // Un nom cité dans une note, une transcription ou un titre
    if (n.value && !n.pointer && !PLAIN.has(n.tag)) n.value = shield(n.value)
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
