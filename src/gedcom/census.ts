// Recensements de population : saisie d'un foyer entier, et recensements où un foyer reste à trouver.

import type { CitationInput } from './edit'
import { addChild, addEvent, addSpouse, createPerson, parentFamily, setSub, writeCitations } from './edit'
import { samePlace, type Reading } from './journal'
import { lifeOf, type Life } from './lives'
import { parentsOf, unionsOf, type Database, type GEvent, type Person, type Sex } from './model'
import { occupationKey } from './occupations'
import type { GNode } from './parse'
import { yearBounds } from './period'
import { escapeAt } from './text'

/** Listes nominatives françaises : tous les cinq ans, sauf 1871 (reporté à 1872) et 1916 (pas de recensement). */
export const CENSUS_YEARS = [1836, 1841, 1846, 1851, 1856, 1861, 1866, 1872, 1876, 1881, 1886, 1891, 1896, 1901, 1906, 1911, 1921, 1926, 1931, 1936, 1946]

/** Âge jusqu'auquel un enfant est cherché chez ses parents. */
const AT_HOME = 20

// ——— Foyers à trouver ———

export interface HouseholdYear {
  year: number
  members: Person[]
  /** membres dont la fiche ne cite pas ce recensement */
  missing: Person[]
  /** commune probable cette année-là */
  place?: string
  /** registre déjà lu sans succès */
  read: boolean
}
export interface Household {
  head: Person
  years: HouseholdYear[]
}

const censusOf = (p: Person, year: number) => p.events.find((e) => e.tag === 'CENS' && e.date?.year !== undefined && Math.abs(e.date.year - year) <= 1)

/** Lieu connu le plus proche de cette année dans la vie de la personne et de ses enfants. */
export function placeAt(db: Database, p: Person, year: number): string | undefined {
  const events: GEvent[] = [...p.events, ...unionsOf(db, p).flatMap((u) => [...u.family.events, ...u.children.flatMap((c) => c.birth ?? [])])]
  let best: GEvent | undefined, gap = Infinity
  for (const e of events) {
    if (!e.place || !e.date?.year) continue
    const d = Math.abs(e.date.year - year)
    if (d < gap) [best, gap] = [e, d]
  }
  return best?.place ?? p.birth?.place
}

/** « Ville, département, région, pays » : le pays n'est connu que s'il est écrit. */
const abroad = (place: string | undefined) => {
  const parts = (place ?? '').split(',').map((x) => x.trim()).filter(Boolean)
  return parts.length >= 5 && !parts.some((x) => /^france$/i.test(x))
}

/** Foyers des personnes données, avec les recensements qui ont pu les compter. */
export function households(db: Database, members: Set<string> | undefined, journal: Reading[]): Household[] {
  const lives = new Map<string, Life | undefined>()
  const life = (p: Person) => {
    if (!lives.has(p.id)) lives.set(p.id, lifeOf(db, p))
    return lives.get(p.id)
  }
  const alive = (p: Person | undefined, y: number) => {
    const l = p && life(p)
    return !!l && l.start <= y && l.end >= y
  }
  /** en couple cette année-là : marié, ou déjà un enfant */
  const spouseAt = (p: Person, y: number) =>
    unionsOf(db, p)
      .filter((u) => u.spouse && alive(u.spouse, y) && [u.family.marriage?.date, ...u.children.map((c) => c.birth?.date)].some((d) => (yearBounds(d).max ?? Infinity) <= y))
      .pop()?.spouse
  const headOf = (p: Person, y: number): Person => {
    const spouse = spouseAt(p, y)
    if (spouse) return p.sex === 'F' ? spouse : p
    if (y - (life(p)?.start ?? y) < AT_HOME) {
      const { father, mother } = parentsOf(db, p)
      if (alive(father, y)) return father!
      if (alive(mother, y)) return mother!
    }
    return p
  }
  const now = new Date().getFullYear()
  const out = new Map<string, Household>()
  for (const p of db.persons.values()) {
    if (members && !members.has(p.id)) continue
    const l = life(p)
    if (!l) continue
    for (const year of CENSUS_YEARS) {
      // Les listes se consultent au bout de 75 ans
      if (year < l.start || year > l.end || year > now - 75) continue
      const head = headOf(p, year)
      const home = out.get(head.id) ?? { head, years: [] }
      out.set(head.id, home)
      if (home.years.some((h) => h.year === year)) continue
      const people = householdAt(db, head, year, alive, spouseAt)
      const place = placeAt(db, head, year)
      if (abroad(place)) continue
      home.years.push({
        year,
        members: people,
        missing: people.filter((x) => !censusOf(x, year)),
        place,
        read: !!place && journal.some((r) => r.kind === 'recensement' && (r.result === 'rien' || r.result === 'absent') && r.from !== undefined && year >= r.from && year <= (r.to ?? r.from) && samePlace(r.place, place) && (!r.persons.length || r.persons.some((id) => people.some((x) => x.id === id)))),
      })
    }
  }
  for (const h of out.values()) h.years.sort((a, b) => a.year - b.year)
  return [...out.values()].filter((h) => h.years.length)
}

function householdAt(db: Database, head: Person, year: number, alive: (p: Person | undefined, y: number) => boolean, spouseAt: (p: Person, y: number) => Person | undefined): Person[] {
  const spouse = spouseAt(head, year)
  const kids = [...new Set([head, spouse].flatMap((x) => (x ? unionsOf(db, x).flatMap((u) => u.children) : [])))]
    .filter((c) => alive(c, year) && c.birthYear !== undefined && year - c.birthYear < AT_HOME && !spouseAt(c, year))
    .sort((a, b) => a.birthYear! - b.birthYear!)
  return [head, ...(spouse ? [spouse] : []), ...kids]
}

// ——— Saisie d'un foyer ———

export const HOUSE_ROLES = ['chef de ménage', 'épouse', 'époux', 'fils', 'fille', 'père', 'mère', 'frère', 'sœur', 'petit-fils', 'petite-fille', 'neveu', 'nièce', 'domestique', 'ouvrier', 'pensionnaire', 'autre'] as const
export type HouseRole = (typeof HOUSE_ROLES)[number]

export interface Member {
  /** fiche existante ; sinon elle est créée */
  id?: string
  given: string
  surname: string
  sex: Sex
  role: HouseRole
  age: string
  occupation: string
}

export interface CensusInput {
  year: number
  place: string
  address: string
  members: Member[]
  /** relie les nouvelles fiches au chef de ménage selon leur place dans le foyer */
  attach: boolean
  citations: CitationInput[]
}

/** Sexe que la place dans le foyer laisse deviner. */
export const roleSex = (r: HouseRole): Sex => (['épouse', 'fille', 'mère', 'sœur', 'petite-fille', 'nièce'].includes(r) ? 'F' : ['époux', 'fils', 'père', 'frère', 'petit-fils', 'neveu'].includes(r) ? 'M' : 'U')

/** Enregistre le recensement sur chaque fiche du foyer. Renvoie l'événement du chef de ménage (pour y joindre l'image) et les fiches. */
export function saveCensus(db: Database, input: CensusInput): { event: GNode; ids: string[] } {
  const people = input.members.filter((m) => m.id || m.given.trim() || m.surname.trim())
  if (!people.length) throw new Error('Indiquez au moins une personne.')
  if (new Set(people.map((m) => m.id).filter(Boolean)).size < people.filter((m) => m.id).length) throw new Error('Une même personne est inscrite deux fois.')
  const date = String(input.year)
  const node = (id: string) => db.roots.find((r) => r.tag === 'INDI' && r.xref === id)!
  const ageOf = (m: Member) => (/^\d{1,3}$/.test(m.age.trim()) ? Number(m.age) : undefined)
  const ids = people.map((m) => {
    if (m.id) return m.id
    const age = ageOf(m)
    return createPerson(db, { given: m.given, surname: m.surname, sex: m.sex, birthDate: age !== undefined ? `ABT ${input.year - age}` : undefined })
  })

  // ——— Nouvelles fiches : conjoint, puis enfants ———
  if (input.attach) {
    const head = ids[0]
    let couple: string | undefined
    people.forEach((m, i) => {
      if (!i || !(m.role === 'épouse' || m.role === 'époux')) return
      const known = db.roots.find((r) => r.tag === 'FAM' && [head, ids[i]].every((id) => r.children.some((c) => (c.tag === 'HUSB' || c.tag === 'WIFE') && c.pointer === id)))
      couple ??= known?.xref ?? (!m.id || !people[0].id ? addSpouse(db, head, ids[i]) : undefined)
    })
    people.forEach((m, i) => {
      if (!i || m.id || !(m.role === 'fils' || m.role === 'fille') || parentFamily(db, ids[i])) return
      // Sans conjoint dans le foyer : la seule union connue du chef, ou une nouvelle
      const unions = db.roots.filter((r) => r.tag === 'FAM' && r.children.some((c) => (c.tag === 'HUSB' || c.tag === 'WIFE') && c.pointer === head))
      addChild(db, head, ids[i], couple ?? (unions.length === 1 ? unions[0].xref : undefined))
      couple ??= db.roots.find((r) => r.tag === 'FAM' && r.children.some((c) => c.tag === 'CHIL' && c.pointer === ids[i]))?.xref
    })
  }

  // ——— L'événement, sur chaque fiche ———
  const line = (m: Member) => {
    const known = m.id ? db.persons.get(m.id) : undefined
    const name = known ? `${known.given} ${known.surname}`.trim() : `${m.given} ${m.surname}`.trim()
    const age = m.age.trim()
    return [name, m.role, age && (/^\d+$/.test(age) ? `${age} an${Number(age) > 1 ? 's' : ''}` : age), m.occupation.trim().toLowerCase()].filter(Boolean).join(', ')
  }
  const note = people.length > 1 ? `Foyer recensé : ${people.map(line).join(' ; ')}.` : ''
  const events = people.map((m, i) => {
    const owner = node(ids[i])
    const p = db.persons.get(ids[i])
    const old = p && censusOf(p, input.year)
    const event =
      old?.node ??
      addEvent(db, owner, { tag: 'CENS', date, place: input.place, notes: note ? [note] : [], citations: input.citations })
    if (old) {
      // Recensement déjà noté sur cette fiche : complété, jamais remplacé
      if (!old.place) setSub(event, 'PLAC', input.place, ['ADDR', 'AGE', 'CAUS', 'NOTE', 'SNOTE', 'SOUR', 'OBJE'])
      writeCitations(db, event, [...old.citations.map((c) => ({ node: c.node, sourceId: c.sourceId ?? '', page: c.page, text: c.text, quality: c.quality })), ...input.citations])
    }
    const rest = ['CAUS', 'NOTE', 'SNOTE', 'SOUR', 'OBJE']
    if (input.address.trim() && !old?.address) setSub(event, 'ADDR', escapeAt(input.address.trim()), ['AGE', ...rest])
    const age = ageOf(m)
    if (age !== undefined && !old?.age) setSub(event, 'AGE', `${age}y`, rest)
    const job = m.occupation.trim()
    if (job && !p?.events.some((e) => e.tag === 'OCCU' && e.value && occupationKey(e.value) === occupationKey(job) && e.date?.year === input.year))
      addEvent(db, owner, { tag: 'OCCU', value: job, date, place: input.place, notes: [], citations: input.citations })
    return event
  })
  return { event: events[0], ids }
}
