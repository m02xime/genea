// Ce que les dates connues permettent de déduire : bornes d'une date imprécise, personnes sans doute vivantes,
// période probable d'une naissance, d'un mariage ou d'un décès manquant.

import { parseDate, yearLabel, type GDate } from './dates'
import { fullName, parentsOf, unionsOf, type Database, type Family, type GEvent, type Person } from './model'

export interface Bounds {
  min?: number
  max?: number
}

/** Marge, en années, des dates « vers » ou « estimé », et des dates calculées (d'après un âge). */
const ABOUT = 5
const CALCULATED = 2

/** Années entre lesquelles se place une date. « avant 1850 » n'a pas de minimum, « après 1850 » pas de maximum. */
export function yearBounds(d: GDate | undefined): Bounds {
  if (d?.year === undefined) return {}
  const raw = d.raw.trim()
  const range = /^(?:BET\s+.+?\s+AND|FROM\s+.+?\s+TO)\s+(.+)$/i.exec(raw)
  if (range) return { min: d.year, max: parseDate(range[1])?.year ?? undefined }
  const q = /^(ABT|ABOUT|CA|CIRCA|EST|CAL|BEF|AFT|FROM|TO)\b/i.exec(raw)?.[1].toUpperCase()
  if (q === 'BEF' || q === 'TO') return { max: d.year }
  if (q === 'AFT' || q === 'FROM') return { min: d.year }
  if (q === 'CAL') return { min: d.year - CALCULATED, max: d.year + CALCULATED }
  if (q) return { min: d.year - ABOUT, max: d.year + ABOUT }
  return { min: d.year, max: d.year }
}

/** Année connue sans réserve (ni « vers », ni « avant », ni intervalle). */
export const isExact = (d: GDate | undefined) => d?.year !== undefined && !d.approx && !/^\s*(FROM|TO|INT)\b/i.test(d.raw)

/** Écart d'âge entre deux dates sûres, en années révolues quand les jours sont connus. */
export function yearsBetween(from: GDate | undefined, to: GDate | undefined): number | undefined {
  if (!isExact(from) || !isExact(to)) return undefined
  const n = to!.year! - from!.year!
  const a = from!.sort % 10000, b = to!.sort % 10000
  return a >= 100 && b >= 100 && b < a ? n - 1 : n
}

// ——— Personnes sans doute vivantes ———

const LIFE = 100
/** Âges au-delà desquels on n'a (presque) plus d'enfant, et en deçà desquels on n'en a pas encore. */
const FATHER_MAX = 80
const MOTHER_MAX = 52
const PARENT_MIN = 14

const latestCache = new WeakMap<Database, Map<string, number>>()

/** Année de naissance au plus tard de chacun, d'après ses propres dates puis celles de sa famille. */
function latestBirths(db: Database): Map<string, number> {
  const cached = latestCache.get(db)
  if (cached) return cached
  const latest = new Map<string, number>()
  const lower = (id: string | undefined, year: number | undefined) => {
    if (!id || year === undefined || !db.persons.has(id) || (latest.get(id) ?? Infinity) <= year) return false
    latest.set(id, year)
    return true
  }
  for (const p of db.persons.values()) for (const e of p.events) lower(p.id, yearBounds(e.date).max)
  for (const f of db.families.values()) {
    const m = yearBounds(f.marriage?.date).max
    for (const s of [f.husb, f.wife]) lower(s, m === undefined ? undefined : m - PARENT_MIN)
  }
  // De proche en proche, sur quelques générations (un nombre de tours fixe : une filiation en boucle ne bloque rien)
  for (let round = 0, moved = true; moved && round < 12; round++) {
    moved = false
    for (const f of db.families.values()) {
      const dad = f.husb ? latest.get(f.husb) : undefined, mum = f.wife ? latest.get(f.wife) : undefined
      const fromParents = Math.min(dad === undefined ? Infinity : dad + FATHER_MAX, mum === undefined ? Infinity : mum + MOTHER_MAX)
      for (const c of f.children) {
        if (fromParents < Infinity && lower(c, fromParents)) moved = true
        const child = latest.get(c)
        if (child === undefined) continue
        for (const s of [f.husb, f.wife]) if (lower(s, child - PARENT_MIN)) moved = true
      }
    }
  }
  latestCache.set(db, latest)
  return latest
}

/** « mort », « vivant » (né il y a moins de 100 ans, sans décès connu) ou « inconnu » quand rien ne situe la personne. */
export function lifeStatus(db: Database, p: Person): 'mort' | 'vivant' | 'inconnu' {
  if (p.death) return 'mort'
  const born = latestBirths(db).get(p.id)
  if (born === undefined) return 'inconnu'
  return born < new Date().getFullYear() - LIFE ? 'mort' : 'vivant'
}

// ——— Périodes probables ———

/** Indice qui borne une période : ce qu'on sait, et de qui. */
export interface Clue {
  text: string
  person?: Person
}

export interface Period extends Bounds {
  from?: Clue
  to?: Clue
}

export type VitalKind = 'naissance' | 'mariage' | 'deces'

class Range {
  p: Period = {}
  atLeast(year: number | undefined, text: string, person?: Person) {
    if (year !== undefined && (this.p.min === undefined || year > this.p.min)) Object.assign(this.p, { min: year, from: { text, person } })
  }
  atMost(year: number | undefined, text: string, person?: Person) {
    if (year !== undefined && (this.p.max === undefined || year < this.p.max)) Object.assign(this.p, { max: year, to: { text, person } })
  }
  /** Rien si les indices se contredisent : c'est alors une incohérence, signalée par « Vérifier ». */
  done(): Period | undefined {
    const { min, max } = this.p
    if ((min === undefined && max === undefined) || (min !== undefined && max !== undefined && min > max)) return undefined
    return this.p
  }
}

const plus = (y: number | undefined, n: number) => (y === undefined ? undefined : y + n)
const year = (d: GDate | undefined) => yearLabel(d) ?? d?.text ?? ''
/** Événements qui peuvent avoir lieu après la mort. */
const AFTER_DEATH = new Set(['DEAT', 'BURI', 'CREM', 'PROB', 'WILL', '_FUN', 'EVEN', 'FACT'])
/** Événement écrit par la saisie d'un acte, quand un parent y est dit vivant. */
export const ALIVE = 'Vivant à cette date'

export function birthPeriod(db: Database, p: Person): Period | undefined {
  const r = new Range()
  const own = yearBounds(p.birth?.date)
  if (p.birth?.date) {
    r.atLeast(own.min, `date notée : ${p.birth.date.text}`)
    r.atMost(own.max, `date notée : ${p.birth.date.text}`)
  }
  for (const e of p.events) if (e !== p.birth) r.atMost(yearBounds(e.date).max, `${e.label.toLowerCase()} en ${year(e.date)}`)
  r.atLeast(plus(yearBounds(p.death?.date).min, -105), `décès en ${year(p.death?.date)}, à 105 ans au plus`)
  for (const u of unionsOf(db, p)) {
    r.atMost(plus(yearBounds(u.family.marriage?.date).max, -PARENT_MIN), `mariage en ${year(u.family.marriage?.date)}, à ${PARENT_MIN} ans au moins`)
    for (const c of u.children) {
      const b = yearBounds(c.birth?.date)
      r.atMost(plus(b.max, -PARENT_MIN), `naissance d’un enfant en ${year(c.birth?.date)}`, c)
      r.atLeast(plus(b.min, p.sex === 'F' ? -MOTHER_MAX : -FATHER_MAX), `encore ${p.sex === 'F' ? 'mère' : 'parent'} en ${year(c.birth?.date)}`, c)
    }
  }
  const { father, mother } = parentsOf(db, p)
  for (const [par, late, word] of [[father, FATHER_MAX, 'père'], [mother, MOTHER_MAX, 'mère']] as const) {
    if (!par) continue
    const b = yearBounds(par.birth?.date), d = yearBounds(par.death?.date)
    r.atLeast(plus(b.min, PARENT_MIN), `naissance ${word === 'père' ? 'du père' : 'de la mère'} en ${year(par.birth?.date)}`, par)
    r.atMost(plus(b.max, late), `${word} né${word === 'mère' ? 'e' : ''} en ${year(par.birth?.date)}, parent jusqu’à ${late} ans au plus`, par)
    // Un enfant peut naître quelques mois après la mort de son père
    if (par.death?.tag === 'DEAT') r.atMost(plus(d.max, word === 'père' ? 1 : 0), `décès ${word === 'père' ? 'du père' : 'de la mère'} en ${year(par.death.date)}`, par)
  }
  return r.done()
}

export function deathPeriod(db: Database, p: Person): Period | undefined {
  const r = new Range()
  if (p.death?.date) {
    const own = yearBounds(p.death.date)
    r.atLeast(own.min, `date notée : ${p.death.date.text}`)
    r.atMost(own.max, `date notée : ${p.death.date.text}`)
  }
  const born = yearBounds(p.birth?.date)
  r.atMost(plus(born.max, 105), `naissance en ${year(p.birth?.date)}, 105 ans au plus`)
  r.atLeast(born.min, `naissance en ${year(p.birth?.date)}`)
  for (const e of p.events) {
    if (e === p.birth) continue
    const b = yearBounds(e.date)
    if (e.tag === 'BURI' || e.tag === 'CREM') r.atMost(b.max, `${e.label.toLowerCase()} en ${year(e.date)}`)
    else if (!AFTER_DEATH.has(e.tag) || e.type === ALIVE) r.atLeast(b.min, `${e.label.toLowerCase()} en ${year(e.date)}`)
  }
  for (const u of unionsOf(db, p)) {
    r.atLeast(yearBounds(u.family.marriage?.date).min, `mariage en ${year(u.family.marriage?.date)}`)
    for (const c of u.children) r.atLeast(plus(yearBounds(c.birth?.date).min, p.sex === 'F' ? 0 : -1), `naissance d’un enfant en ${year(c.birth?.date)}`, c)
  }
  return r.done()
}

export function marriagePeriod(db: Database, f: Family): Period | undefined {
  const r = new Range()
  if (f.marriage?.date) {
    const own = yearBounds(f.marriage.date)
    r.atLeast(own.min, `date notée : ${f.marriage.date.text}`)
    r.atMost(own.max, `date notée : ${f.marriage.date.text}`)
  }
  for (const id of [f.husb, f.wife]) {
    const s = id ? db.persons.get(id) : undefined
    if (!s) continue
    r.atLeast(plus(yearBounds(s.birth?.date).min, PARENT_MIN), `naissance d’un époux en ${year(s.birth?.date)}`, s)
    r.atMost(yearBounds(s.death?.date).max, `décès d’un époux en ${year(s.death?.date)}`, s)
  }
  // Le plus souvent avant le premier enfant : dit comme tel dans l'indice
  const kids = f.children.map((c) => db.persons.get(c)).filter((c): c is Person => !!c?.birth?.date?.year)
  const first = kids.sort((a, b) => a.birth!.date!.sort - b.birth!.date!.sort)[0]
  if (first) r.atMost(yearBounds(first.birth!.date).max, `premier enfant connu en ${year(first.birth!.date)} (le mariage le précède en général)`, first)
  return r.done()
}

/** « entre 1812 et 1820 », « avant 1820 », « après 1812 », « 1815 ». */
export function periodText({ min, max }: Bounds): string {
  if (min !== undefined && max !== undefined) return min === max ? `en ${min}` : `entre ${min} et ${max}`
  return max !== undefined ? `avant ${max}` : min !== undefined ? `après ${min}` : ''
}

/** Période probable à montrer : seulement si la date manque ou reste imprécise, et si l'on en apprend quelque chose. */
export function usefulPeriod(e: GEvent | undefined, period: Period | undefined): Period | undefined {
  if (!period || isExact(e?.date)) return undefined
  const own = yearBounds(e?.date)
  return own.min === period.min && own.max === period.max ? undefined : period
}

export const clueText = (c: Clue) => (c.person ? `${c.text} (${fullName(c.person)})` : c.text)
