// Contrôle de cohérence de l'arbre : dates impossibles, âges invraisemblables, doublons probables, personnes sans lien.
// Prudent avec les dates imprécises : une date « vers », « avant » ou « entre » ne suffit pas à signaler une erreur de peu.

import type { GDate } from './dates'
import { fullName, normalize, parentsOf, type Database, type Person } from './model'
import { sosaNumbers, sosaRoot } from './sosa'

export type CheckKind = 'dates' | 'ages' | 'doublons' | 'liens'

export interface Issue {
  /** identifiant stable, pour retenir les alertes que l'utilisateur a écartées */
  key: string
  kind: CheckKind
  /** impossible (erreur certaine) ou seulement surprenant */
  sure: boolean
  text: string
  persons: Person[]
}

const TOLERANCE = 5
const qualifier = (d: GDate) => /^\s*(BEF|AFT|BET|FROM|TO)\b/i.exec(d.raw)?.[1].toUpperCase()

/** Vrai si `a` est à coup sûr postérieure à `b`. */
function isAfter(a?: GDate, b?: GDate): boolean {
  if (!a?.year || !b?.year) return false
  if (['BEF', 'TO', 'BET'].includes(qualifier(a) ?? '') || ['AFT', 'FROM', 'BET'].includes(qualifier(b) ?? '')) return false
  if (a.approx || b.approx) return a.year - b.year > TOLERANCE
  // Jour et mois connus des deux côtés : comparaison exacte, sinon à l'année
  return a.sort % 100 && b.sort % 100 ? a.sort > b.sort : a.year > b.year
}

/** Écart en années entre deux dates suffisamment sûres. */
function gap(from?: GDate, to?: GDate): number | undefined {
  if (!from?.year || !to?.year || qualifier(from) || qualifier(to)) return undefined
  return to.year - from.year
}

export function checkTree(db: Database): Issue[] {
  const out: Issue[] = []
  const add = (kind: CheckKind, sure: boolean, code: string, text: string, ...persons: Person[]) =>
    out.push({ key: `${code}:${persons.map((p) => p.id).join(',')}`, kind, sure, text, persons })
  const e = (p: Person) => (p.sex === 'F' ? 'e' : '')
  const now = new Date().getFullYear()

  for (const p of db.persons.values()) {
    const born = p.birth?.date, died = p.death?.date
    if (isAfter(born, died)) add('dates', true, 'ne-apres-deces', `${p.birth!.tag === 'BIRT' ? 'Né' : 'Baptisé'}${e(p)} après son décès`, p)
    else {
      const age = gap(born, died)
      if (age !== undefined && age > 110) add('ages', false, 'age', `Aurait vécu ${age} ans`, p)
      for (const ev of p.events) {
        if (ev === p.birth || ev === p.death || ev.date?.year === undefined) continue
        if (isAfter(born, ev.date)) add('dates', true, `avant-naissance-${ev.tag}`, `${ev.label} (${ev.date.text}) avant sa naissance`, p)
        else if (!['BURI', 'CREM', 'PROB', 'WILL', '_FUN', 'EVEN', 'FACT', 'DEAT'].includes(ev.tag) && isAfter(ev.date, died)) add('dates', true, `apres-deces-${ev.tag}`, `${ev.label} (${ev.date.text}) après son décès`, p)
      }
    }
    for (const d of [born, died]) if (d?.year && d.year > now) add('dates', true, 'futur', `Date dans le futur : ${d.text}`, p)
    if (!p.famc.length && !p.fams.length && db.persons.size > 1) add('liens', false, 'isole', 'Sans aucun lien familial dans l’arbre', p)
  }

  for (const f of db.families.values()) {
    const husb = f.husb ? db.persons.get(f.husb) : undefined, wife = f.wife ? db.persons.get(f.wife) : undefined
    for (const s of [husb, wife]) {
      if (!s) continue
      const m = f.marriage?.date
      if (isAfter(m, s.death?.date)) add('dates', true, 'marie-apres-deces', `Marié${e(s)} (${m!.text}) après son décès`, s)
      else if (isAfter(s.birth?.date, m)) add('dates', true, 'marie-avant-naissance', `Marié${e(s)} (${m!.text}) avant sa naissance`, s)
      else {
        const age = gap(s.birth?.date, m)
        if (age !== undefined && age < 13) add('ages', false, 'marie-jeune', `Marié${e(s)} vers ${age} ans`, s)
      }
    }
    for (const cid of f.children) {
      const c = db.persons.get(cid)
      if (!c || parentsOf(db, c).family !== f) continue
      for (const par of [husb, wife]) {
        if (!par) continue
        if (par === c) {
          add('liens', true, 'soi-meme', 'Est son propre parent', c)
          continue
        }
        const mother = par === wife
        const age = gap(par.birth?.date, c.birth?.date)
        if (isAfter(par.birth?.date, c.birth?.date)) add('dates', true, 'parent-plus-jeune', `Né${e(c)} avant ${mother ? 'sa mère' : 'son père'}`, c, par)
        else if (age !== undefined && age < 13) add('ages', false, 'parent-jeune', `${mother ? 'Sa mère' : 'Son père'} aurait eu ${age} ans à sa naissance`, c, par)
        else if (age !== undefined && age > (mother ? 52 : 80)) add('ages', false, 'parent-age', `${mother ? 'Sa mère' : 'Son père'} aurait eu ${age} ans à sa naissance`, c, par)
        const late = par.death?.tag === 'DEAT' ? gap(par.death.date, c.birth?.date) : undefined
        // Un enfant peut naître dans les mois qui suivent le décès de son père
        if (late !== undefined && !par.death!.date!.approx && !c.birth!.date!.approx && (mother ? isAfter(c.birth!.date, par.death!.date) : late > 1))
          add('dates', true, 'ne-apres-parent', `Né${e(c)} après le décès de ${mother ? 'sa mère' : 'son père'} (${par.death!.date!.text})`, c, par)
      }
    }
  }

  // Doublons probables : même nom, même premier prénom, même année de naissance
  const groups = new Map<string, Person[]>()
  for (const p of db.persons.values()) {
    if (!p.surname || !p.given || !p.birthYear || p.birth?.date?.approx) continue
    const key = `${normalize(p.surname)}|${normalize(p.given).split(/[\s,-]+/)[0]}|${p.birthYear}`
    groups.set(key, [...(groups.get(key) ?? []), p])
  }
  for (const g of groups.values()) {
    if (g.length < 2) continue
    // Des frères et sœurs nés la même année ne sont pas des doublons si leurs prénoms complets diffèrent
    const names = new Set(g.map((p) => normalize(p.given)))
    if (g.every((p) => p.famc[0] && p.famc[0] === g[0].famc[0]) && names.size === g.length) continue
    add('doublons', false, 'doublon', `Même nom et même année de naissance (${g[0].birthYear}) : ${g.length} fiches`, ...g)
  }
  return out.sort((a, b) => Number(b.sure) - Number(a.sure) || fullName(a.persons[0]).localeCompare(fullName(b.persons[0]), 'fr'))
}

export interface Lead {
  person: Person
  sosa: bigint
  missing: string[]
}

/** Pistes de recherche : ascendants directs du Sosa 1 auxquels il manque une information essentielle, les plus proches d'abord. */
export function researchLeads(db: Database): Lead[] {
  const root = sosaRoot(db)
  if (!root) return []
  const now = new Date().getFullYear()
  const out: Lead[] = []
  for (const [id, sosa] of sosaNumbers(db, root)) {
    const p = db.persons.get(id)!
    const { father, mother } = parentsOf(db, p)
    const missing: string[] = []
    if (!father && !mother) missing.push('parents')
    else if (!father) missing.push('père')
    else if (!mother) missing.push('mère')
    if (!p.birth?.date) missing.push('date de naissance')
    if (!p.birth?.place) missing.push('lieu de naissance')
    if (!p.death && p.birthYear && now - p.birthYear > 110) missing.push('décès')
    if (missing.length) out.push({ person: p, sosa, missing })
  }
  return out
}
