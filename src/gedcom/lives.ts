// Frise des vies : début et fin de chaque vie, et grands événements traversés.

import type { Database, Person } from './model'
import { birthPeriod, deathPeriod, lifeStatus } from './period'

export interface Life {
  p: Person
  /** années où la personne était sûrement en vie */
  start: number
  end: number
  /** années possibles avant et après : date imprécise ou inconnue */
  from: number
  to: number
  alive: boolean
}

/** Au-delà, une date inconnue n'apprend plus rien : l'incertitude dessinée s'arrête là. */
const DOUBT = 15

/** Vie d'une personne, ou rien si aucune date (la sienne ou celles de sa famille) ne la situe. */
export function lifeOf(db: Database, p: Person): Life | undefined {
  const born = birthPeriod(db, p), died = deathPeriod(db, p)
  const alive = lifeStatus(db, p) === 'vivant'
  const now = new Date().getFullYear()
  const start = born?.max ?? p.birthYear ?? born?.min ?? died?.min ?? p.deathYear
  if (start === undefined) return undefined
  const end = Math.max(start, alive ? now : p.death ? died?.min ?? p.deathYear ?? start : died?.min ?? start)
  return {
    p, start, end, alive,
    from: Math.min(start, Math.max(born?.min ?? start - DOUBT, start - DOUBT)),
    to: alive ? end : Math.max(end, Math.min(died?.max ?? end + DOUBT, end + DOUBT)),
  }
}

/** Ces deux personnes ont-elles pu vivre en même temps ? */
export const couldMeet = (a: Life, b: Life) => a.from <= b.to && b.from <= a.to

export interface HistoryEvent {
  from: number
  to: number
  label: string
}
export const HISTORY: HistoryEvent[] = [
  { from: 1337, to: 1453, label: 'Guerre de Cent Ans' },
  { from: 1562, to: 1598, label: 'Guerres de Religion' },
  { from: 1618, to: 1648, label: 'Guerre de Trente Ans' },
  { from: 1693, to: 1694, label: 'Grande famine' },
  { from: 1709, to: 1709, label: 'Grand hiver' },
  { from: 1756, to: 1763, label: 'Guerre de Sept Ans' },
  { from: 1789, to: 1799, label: 'Révolution' },
  { from: 1803, to: 1815, label: 'Guerres napoléoniennes' },
  { from: 1832, to: 1832, label: 'Choléra' },
  { from: 1848, to: 1848, label: 'Révolution de 1848' },
  { from: 1870, to: 1871, label: 'Guerre de 1870' },
  { from: 1914, to: 1918, label: 'Guerre 14-18' },
  { from: 1939, to: 1945, label: 'Guerre 39-45' },
  { from: 1954, to: 1962, label: 'Guerre d’Algérie' },
]

/** Événements traversés, avec l'âge de la personne à leur début. */
export const livedThrough = (l: Life) =>
  HISTORY.filter((h) => h.from <= l.end && h.to >= l.start).map((h) => {
    const born = l.p.birthYear ?? l.start
    return { ...h, age: h.from >= born ? h.from - born : undefined }
  })
