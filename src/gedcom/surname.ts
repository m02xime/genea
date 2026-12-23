// Fiche d'un patronyme : ses porteurs dans le temps et dans l'espace, et les orthographes voisines.

import { careerOf } from './occupations'
import { lifeOf } from './lives'
import { parentsOf, splitPlace, unionsOf, type Database, type Person } from './model'
import { phoneticKey } from './phonetic'
import { centuryOf } from './stats'

export interface SurnamePlace {
  key: string
  n: number
  minYear?: number
  maxYear?: number
}
export interface SurnameFacts {
  /** porteur connu le plus ancien, daté */
  oldest?: { person: Person; year: number }
  centuries: [century: number, n: number][]
  places: SurnamePlace[]
  variants: { name: string; n: number }[]
  givens: [string, number][]
  trades: { key: string; label: string; n: number }[]
  /** porteurs sans parent connu : les lignées du nom commencent à eux */
  heads: Person[]
}

/** Lettres et sons : « LEFEBVRE » et « LEFÈVRE », « MARTIN » et « MARTINS ». */
const keyOf = (name: string) => name.split(/[\s'’-]+/).map(phoneticKey).join(' ')

export function surnameFacts(db: Database, name: string): SurnameFacts {
  const persons = db.surnames.get(name) ?? []
  const birth = (p: Person) => p.birthYear ?? lifeOf(db, p)?.start
  const dated = persons.flatMap((p) => {
    const year = birth(p)
    return year === undefined ? [] : [{ person: p, year }]
  })
  const centuries = new Map<number, number>()
  for (const d of dated) centuries.set(centuryOf(d.year), (centuries.get(centuryOf(d.year)) ?? 0) + 1)

  const places = new Map<string, SurnamePlace & { who: Set<string> }>()
  const givens = new Map<string, number>()
  const trades = new Map<string, { key: string; label: string; n: number }>()
  for (const p of persons) {
    for (const e of [...p.events, ...unionsOf(db, p).flatMap((u) => (u.family.marriage ? [u.family.marriage] : []))]) {
      if (!e.place) continue
      const key = splitPlace(e.place).full
      const at = places.get(key) ?? { key, n: 0, who: new Set<string>() }
      places.set(key, at)
      at.who.add(p.id)
      at.n = at.who.size
      const y = e.date?.year
      if (y !== undefined) {
        at.minYear = Math.min(at.minYear ?? y, y)
        at.maxYear = Math.max(at.maxYear ?? y, y)
      }
    }
    const first = p.given.split(/[\s,]+/)[0]
    if (first) givens.set(first, (givens.get(first) ?? 0) + 1)
    for (const c of new Map(careerOf(p).map((x) => [x.key, x])).values()) {
      const t = trades.get(c.key) ?? { key: c.key, label: c.label, n: 0 }
      t.n++
      trades.set(c.key, t)
    }
  }
  const sound = keyOf(name)
  const byCount = (a: [string, number], b: [string, number]) => b[1] - a[1] || a[0].localeCompare(b[0], 'fr')
  return {
    oldest: dated.sort((a, b) => a.year - b.year)[0],
    centuries: [...centuries].sort((a, b) => a[0] - b[0]),
    places: [...places.values()].sort((a, b) => b.n - a.n || (a.minYear ?? 9999) - (b.minYear ?? 9999)),
    variants: sound.trim() ? [...db.surnames].filter(([s]) => s !== name && !s.startsWith('(') && keyOf(s) === sound).map(([s, list]) => ({ name: s, n: list.length })).sort((a, b) => b.n - a.n) : [],
    givens: [...givens].sort(byCount).slice(0, 8),
    trades: [...trades.values()].sort((a, b) => b.n - a.n).slice(0, 8),
    heads: persons.filter((p) => {
      const { father, mother } = parentsOf(db, p)
      return !father && !mother
    }),
  }
}
