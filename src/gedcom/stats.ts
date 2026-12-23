// Statistiques de l'arbre. Chaque valeur garde la liste de ses personnes : un nombre et sa liste ne peuvent pas se contredire.

import { fullName, normalize, parentsOf, splitPlace, unionsOf, type Database, type Family, type LatLon, type Person } from './model'
import { isExact, lifeStatus, yearsBetween } from './period'
import { hasProof } from './research'
import { lineageMembers, sosaNumbers, sosaRoot, type Lineage } from './sosa'

export interface Selection {
  lineage: Lineage
  sex: 'all' | 'M' | 'F'
  /** siècle de naissance */
  century?: number
}

export interface Bar {
  label: string
  persons: Person[]
  /** valeur affichée, si ce n'est pas le nombre de personnes */
  value?: number
  /** précision après la valeur */
  note?: string
}

export interface Measure {
  n: number
  median?: number
  mean?: number
  bars: Bar[]
  byCentury: Bar[]
  /** personnes concernées dont les dates sont trop imprécises pour compter */
  excluded: Person[]
}

export const centuryOf = (year: number) => Math.ceil(year / 100)
export const centuryLabel = (c: number) => `${c}ᵉ s.`

export function selectPersons(db: Database, s: Selection): Person[] {
  const members = lineageMembers(db, s.lineage)
  return [...db.persons.values()].filter(
    (p) => (!members || members.has(p.id)) && (s.sex === 'all' || p.sex === s.sex) && (s.century === undefined || (p.birthYear !== undefined && centuryOf(p.birthYear) === s.century)),
  )
}

const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b), m = s.length >> 1
  return !s.length ? undefined : s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : undefined)

interface Sample {
  person: Person
  value: number
}

function measure(samples: Sample[], excluded: Person[], step: number, unit = 'ans', negative = false): Measure {
  const values = samples.map((s) => s.value)
  const bars: Bar[] = []
  if (values.length) {
    const lo = Math.floor(Math.min(...values) / step), hi = Math.floor(Math.max(...values) / step)
    for (let k = negative ? lo : Math.max(0, lo); k <= hi; k++) {
      const persons = samples.filter((s) => Math.floor(s.value / step) === k).map((s) => s.person)
      const last = bars[bars.length - 1]
      // Plusieurs tranches vides à la suite n'en font qu'une
      if (!persons.length && last && !last.persons.length) last.label = `${/^-?\d+/.exec(last.label)![0]} à ${(k + 1) * step - 1} ${unit}`
      else bars.push({ label: step === 1 ? `${k} ${unit}` : `${k * step} à ${(k + 1) * step - 1} ${unit}`, persons })
    }
  }
  const centuries = new Map<number, Sample[]>()
  for (const s of samples) {
    const c = s.person.birthYear && centuryOf(s.person.birthYear)
    if (c) centuries.set(c, [...(centuries.get(c) ?? []), s])
  }
  return {
    n: samples.length, median: median(values), mean: mean(values), bars, excluded,
    byCentury: [...centuries].sort((a, b) => a[0] - b[0]).map(([c, l]) => ({ label: centuryLabel(c), persons: l.map((s) => s.person), value: median(l.map((s) => s.value)), note: `${l.length} pers.` })),
  }
}

/** Compte par libellé, du plus fréquent au moins fréquent. */
function tally(pairs: [string, Person][], limit = 15): Bar[] {
  const m = new Map<string, Map<string, Person[]>>()
  for (const [label, p] of pairs) {
    const k = normalize(label)
    const spellings = m.get(k) ?? new Map<string, Person[]>()
    spellings.set(label, [...(spellings.get(label) ?? []), p])
    m.set(k, spellings)
  }
  return [...m.values()]
    .map((s) => ({ label: [...s].sort((a, b) => b[1].length - a[1].length)[0][0], persons: [...s.values()].flat() }))
    .sort((a, b) => b.persons.length - a.persons.length || a.label.localeCompare(b.label, 'fr'))
    .slice(0, limit)
}

const firstUnion = (db: Database, p: Person) => unionsOf(db, p).find((u) => u.family.marriage?.date?.year)
const firstChild = (db: Database, p: Person) =>
  unionsOf(db, p).flatMap((u) => u.children).filter((c) => c.birth?.date?.year).sort((a, b) => a.birth!.date!.sort - b.birth!.date!.sort)[0]

export function ages(db: Database, list: Person[]) {
  const build = (of: (p: Person) => { applies: boolean; value?: number }, step: number, negative = false) => {
    const samples: Sample[] = [], excluded: Person[] = []
    for (const person of list) {
      const r = of(person)
      if (!r.applies) continue
      if (r.value !== undefined && r.value > (negative ? -80 : -1) && r.value < 120) samples.push({ person, value: r.value })
      else excluded.push(person)
    }
    return measure(samples, excluded, step, 'ans', negative)
  }
  const wed = (p: Person) => firstUnion(db, p)
  return {
    death: build((p) => ({ applies: p.death?.tag === 'DEAT', value: yearsBetween(p.birth?.date, p.death?.date) }), 10),
    marriage: build((p) => ({ applies: !!wed(p), value: yearsBetween(p.birth?.date, wed(p)?.family.marriage?.date) }), 5),
    firstChild: build((p) => ({ applies: !!firstChild(db, p), value: yearsBetween(p.birth?.date, firstChild(db, p)?.birth?.date) }), 5),
    // Compté une fois par couple, du côté du mari : positif quand il est l'aîné
    spouses: build((p) => {
      const s = p.sex === 'M' ? wed(p)?.spouse ?? unionsOf(db, p).find((u) => u.spouse)?.spouse : undefined
      return { applies: !!s, value: s && isExact(p.birth?.date) && isExact(s.birth?.date) ? s.birth!.date!.year! - p.birth!.date!.year! : undefined }
    }, 5, true),
  }
}

/** Couples dont l'un des conjoints est dans la sélection. */
function couples(db: Database, list: Person[]): { family: Family; person: Person }[] {
  const seen = new Set<string>()
  return list.flatMap((person) => person.fams.filter((f) => db.families.has(f) && !seen.has(f) && !!seen.add(f)).map((f) => ({ family: db.families.get(f)!, person })))
}

export function families(db: Database, list: Person[]) {
  const pairs = couples(db, list)
  const kids = (f: Family) => f.children.map((c) => db.persons.get(c)).filter((c): c is Person => !!c)
  const sizes = pairs.filter((c) => c.family.children.length).map((c) => ({ person: c.person, value: c.family.children.length }))

  const intervals: Sample[] = [], loose: Person[] = []
  for (const { family } of pairs) {
    const sorted = kids(family).filter((c) => c.birth?.date?.year).sort((a, b) => a.birth!.date!.sort - b.birth!.date!.sort)
    for (let i = 1; i < sorted.length; i++) {
      const [a, b] = [sorted[i - 1].birth!.date!, sorted[i].birth!.date!]
      if (isExact(a) && isExact(b)) intervals.push({ person: sorted[i], value: b.year! - a.year! })
      else loose.push(sorted[i])
    }
  }

  // Mortalité : parmi les personnes dont on connaît l'âge au décès
  const died = list.map((person) => ({ person, value: person.death?.tag === 'DEAT' ? yearsBetween(person.birth?.date, person.death.date) : undefined })).filter((x): x is Sample => x.value !== undefined && x.value >= 0)
  const under = (from: number, to: number) => died.filter((d) => d.value >= from && d.value < to).map((d) => d.person)
  const weddings = (p: Person) => unionsOf(db, p).filter((u) => u.spouse || u.family.marriage)
  const widowed = list.filter((p) => weddings(p).some((u) => u.spouse?.death?.date && p.death?.date && u.spouse.death.date.year! < p.death.date.year!))
  return {
    children: measure(sizes, [], 1, 'enf.'),
    childless: pairs.filter((c) => !c.family.children.length).map((c) => c.person),
    interval: measure(intervals, loose, 1),
    mortality: { known: died.length, bars: [{ label: 'Avant 1 an', persons: under(0, 1) }, { label: '1 à 4 ans', persons: under(1, 5) }, { label: '5 à 14 ans', persons: under(5, 15) }] as Bar[] },
    unions: [
      { label: '1 union', persons: list.filter((p) => weddings(p).length === 1) },
      { label: '2 unions', persons: list.filter((p) => weddings(p).length === 2) },
      { label: '3 ou plus', persons: list.filter((p) => weddings(p).length > 2) },
      { label: 'Veuf ou veuve', persons: widowed },
    ] as Bar[],
  }
}

const firstName = (p: Person) => p.given.split(/[\s,]+/)[0]

export function names(db: Database, list: Person[]) {
  const named = list.filter((p) => firstName(p))
  const of = (sex: 'M' | 'F') => tally(named.filter((p) => p.sex === sex).map((p) => [firstName(p), p]))
  const centuries = [...new Set(named.map((p) => p.birthYear && centuryOf(p.birthYear)).filter((c): c is number => !!c))].sort((a, b) => a - b)
  const inherits = (p: Person, from: (Person | undefined)[]) => from.some((x) => x && normalize(p.given).split(/[\s,-]+/).includes(normalize(firstName(x) ?? '')) && firstName(x))
  const withParents = named.filter((p) => parentsOf(db, p).family)
  const grand = (p: Person) => [parentsOf(db, p).father, parentsOf(db, p).mother].flatMap((x) => (x ? [parentsOf(db, x).father, parentsOf(db, x).mother] : []))
  return {
    surnames: tally(list.filter((p) => p.surname).map((p) => [p.surname, p])),
    men: of('M'),
    women: of('F'),
    centuries: centuries.map((c) => {
      const born = named.filter((p) => p.birthYear && centuryOf(p.birthYear) === c)
      const top = (sex: 'M' | 'F') => tally(born.filter((p) => p.sex === sex).map((p) => [firstName(p), p]), 3)
      return { century: c, men: top('M'), women: top('F') }
    }),
    passed: {
      known: withParents.length,
      bars: [
        { label: 'D’un parent', persons: withParents.filter((p) => inherits(p, [parentsOf(db, p).father, parentsOf(db, p).mother])) },
        { label: 'D’un grand-parent', persons: withParents.filter((p) => inherits(p, grand(p))) },
      ] as Bar[],
    },
  }
}

const MONTHS = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre']

export function calendar(db: Database, list: Person[]) {
  const monthOf = (d: { sort: number; year?: number } | undefined) => (d?.year ? Math.floor((d.sort % 10000) / 100) : 0)
  const months = (pairs: { person: Person; month: number }[]): Bar[] => MONTHS.map((label, i) => ({ label, persons: pairs.filter((x) => x.month === i + 1).map((x) => x.person) }))
  return {
    births: months(list.map((person) => ({ person, month: isExact(person.birth?.date) ? monthOf(person.birth!.date) : 0 }))),
    marriages: months(couples(db, list).map(({ family, person }) => ({ person, month: isExact(family.marriage?.date) ? monthOf(family.marriage!.date) : 0 }))),
    deaths: months(list.map((person) => ({ person, month: isExact(person.death?.date) ? monthOf(person.death!.date) : 0 }))),
  }
}

/** Distance à vol d'oiseau, en kilomètres. */
export function distanceKm(a: LatLon, b: LatLon): number {
  const rad = Math.PI / 180
  const h = Math.sin(((b[0] - a[0]) * rad) / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(((b[1] - a[1]) * rad) / 2) ** 2
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)))
}

const DISTANCES: [string, number][] = [['Même commune', 1], ['Moins de 10 km', 10], ['10 à 50 km', 50], ['50 à 200 km', 200], ['Plus de 200 km', Infinity]]

export function places(db: Database, list: Person[], coords: (place: string) => LatLon | undefined) {
  const distances = (pairs: { person: Person; a?: string; b?: string }[]) => {
    const known = pairs.filter((x) => x.a && x.b)
    const values: Sample[] = []
    const unplaced: Person[] = []
    for (const { person, a, b } of known) {
      if (splitPlace(a!).full === splitPlace(b!).full) values.push({ person, value: 0 })
      else {
        const x = coords(a!), y = coords(b!)
        if (x && y) values.push({ person, value: distanceKm(x, y) })
        else unplaced.push(person)
      }
    }
    return {
      n: values.length, median: median(values.map((v) => v.value)), unplaced,
      bars: DISTANCES.map(([label, max], i) => ({ label, persons: values.filter((v) => v.value < max && v.value >= (i ? DISTANCES[i - 1][1] : 0)).map((v) => v.person) })) as Bar[],
    }
  }
  return {
    births: tally(list.filter((p) => p.birth?.place).map((p) => [splitPlace(p.birth!.place!).name, p])),
    spouses: distances(couples(db, list).map(({ family, person }) => ({ person, a: db.persons.get(family.husb ?? '')?.birth?.place, b: db.persons.get(family.wife ?? '')?.birth?.place }))),
    parents: distances(list.map((person) => ({ person, a: person.birth?.place, b: parentsOf(db, person).father?.birth?.place ?? parentsOf(db, person).mother?.birth?.place }))),
  }
}

export function research(db: Database, list: Person[]) {
  const root = sosaRoot(db)
  const generations: (Bar & { total: number })[] = []
  let doubled: Person[] = []
  if (root) {
    // Cases d'ancêtres remplies : un ancêtre présent par deux lignées (implexe) y compte deux fois
    let level: Person[] = [root]
    const seen = new Map<string, Person>()
    const again = new Set<Person>()
    for (let g = 0; g < 20 && level.length; g++) {
      generations.push({ label: g === 0 ? 'Sosa 1' : `Génération ${g + 1}`, persons: [...new Set(level)], value: level.length, total: 2 ** g })
      for (const p of new Set(level)) seen.has(p.id) ? again.add(p) : seen.set(p.id, p)
      const here = new Set<Person>()
      for (const p of level) here.has(p) ? again.add(p) : here.add(p)
      level = level.flatMap((p) => { const { father, mother } = parentsOf(db, p); return [father, mother].filter((x): x is Person => !!x) })
      if (level.length > 200_000) break
    }
    doubled = [...again]
  }
  const proof = (label: string, all: Person[], ok: (p: Person) => boolean): Bar & { total: number } => ({ label, persons: all.filter(ok), total: all.length })
  const wed = couples(db, list).filter((c) => c.family.marriage)
  const proven = new Set(wed.filter((c) => hasProof(c.family.marriage)).map((c) => c.person))
  return {
    generations, doubled,
    ancestors: root ? sosaNumbers(db, root).size - 1 : 0,
    proofs: [
      proof('Naissances', list.filter((p) => p.birth), (p) => hasProof(p.birth)),
      { label: 'Mariages', persons: [...proven], value: wed.filter((c) => hasProof(c.family.marriage)).length, total: wed.length },
      proof('Décès', list.filter((p) => p.death), (p) => hasProof(p.death)),
    ],
    living: list.filter((p) => lifeStatus(db, p) === 'vivant'),
  }
}

export const personsTitle = (p: Person[]) => (p.length === 1 ? fullName(p[0]) : `${p.length.toLocaleString('fr-FR')} personnes`)
