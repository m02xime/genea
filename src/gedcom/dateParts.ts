// Décomposition d'une date GEDCOM en champs de formulaire (qualificatif, calendrier, jour / mois / année) et inversement.

import { GED_MONTH_CODES, REP_MONTH_CODES } from './dates'

export type Qualifier = 'exact' | 'abt' | 'est' | 'cal' | 'bef' | 'aft' | 'bet' | 'fromto' | 'from' | 'to'
export type Calendar = 'G' | 'R' | 'J'

export const QUALIFIERS: { q: Qualifier; label: string; ged: string; second?: string }[] = [
  { q: 'exact', label: 'Le', ged: '' },
  { q: 'abt', label: 'Vers', ged: 'ABT' },
  { q: 'bef', label: 'Avant', ged: 'BEF' },
  { q: 'aft', label: 'Après', ged: 'AFT' },
  { q: 'bet', label: 'Entre', ged: 'BET', second: 'et' },
  { q: 'fromto', label: 'De', ged: 'FROM', second: 'à' },
  { q: 'est', label: 'Estimée', ged: 'EST' },
  { q: 'cal', label: 'Calculée', ged: 'CAL' },
  { q: 'from', label: 'Depuis', ged: 'FROM' },
  { q: 'to', label: 'Jusqu’au', ged: 'TO' },
]

export interface DatePart {
  day: string
  /** 1 à 12 (13 pour les jours complémentaires républicains), '' si inconnu */
  month: string
  year: string
}

export interface DateValue {
  q: Qualifier
  cal: Calendar
  a: DatePart
  b: DatePart
}

export const emptyPart = (): DatePart => ({ day: '', month: '', year: '' })
export const emptyDate = (): DateValue => ({ q: 'exact', cal: 'G', a: emptyPart(), b: emptyPart() })
export const isRange = (q: Qualifier) => q === 'bet' || q === 'fromto'

// Échappements jusqu'en 5.5.1 ; mots-clés suivis d'une espace en GEDCOM 7 (« FRENCH_R 3 GERM 11 »)
const ESCAPES: Record<string, Calendar> = { '@#DGREGORIAN@': 'G', '@#DJULIAN@': 'J', '@#DFRENCH R@': 'R', 'GREGORIAN ': 'G', 'JULIAN ': 'J', 'FRENCH_R ': 'R' }
const escapeOf = (cal: Calendar) => (cal === 'R' ? '@#DFRENCH R@' : cal === 'J' ? '@#DJULIAN@' : '')

function parsePart(s: string): { cal: Calendar; part: DatePart } | null {
  let rest = s.trim().toUpperCase()
  let cal: Calendar = 'G'
  for (const [esc, c] of Object.entries(ESCAPES)) {
    if (rest.startsWith(esc)) {
      cal = c
      rest = rest.slice(esc.length).trim()
    }
  }
  const tokens = rest.split(/\s+/).filter(Boolean)
  if (!tokens.length || tokens.length > 3) return null
  const codes = cal === 'R' ? REP_MONTH_CODES : GED_MONTH_CODES
  const part = emptyPart()
  const year = tokens.pop()!
  if (!/^\d{1,4}$/.test(year)) return null // « 1750/51 », « B.C. »… : laissés à la saisie libre
  part.year = year
  if (tokens.length) {
    const mi = codes.indexOf(tokens.pop()!)
    if (mi < 0) return null
    part.month = String(mi + 1)
  }
  if (tokens.length) {
    const d = tokens.pop()!
    if (!/^\d{1,2}$/.test(d)) return null
    part.day = String(Number(d))
  }
  return { cal, part }
}

/** null : date non représentable par les champs (texte libre, double datation…) */
export function parseDateValue(ged: string): DateValue | null {
  const s = ged.trim().toUpperCase()
  if (!s) return emptyDate()
  let m: RegExpExecArray | null
  if ((m = /^BET (.+) AND (.+)$/.exec(s)) || (m = /^FROM (.+) TO (.+)$/.exec(s))) {
    const a = parsePart(m[1]), b = parsePart(m[2])
    if (!a || !b) return null
    return { q: s.startsWith('BET') ? 'bet' : 'fromto', cal: a.cal, a: a.part, b: b.part }
  }
  const prefixed = QUALIFIERS.find((x) => x.ged && !isRange(x.q) && s.startsWith(x.ged + ' '))
  const q = prefixed?.q ?? 'exact'
  const a = parsePart(prefixed ? s.slice(prefixed.ged.length + 1) : s)
  if (!a) return null
  return { q, cal: a.cal, a: a.part, b: emptyPart() }
}

function partToGedcom(p: DatePart, cal: Calendar): string {
  if (!p.year.trim()) return ''
  const codes = cal === 'R' ? REP_MONTH_CODES : GED_MONTH_CODES
  const month = p.month ? codes[Number(p.month) - 1] : ''
  return [escapeOf(cal), month && p.day ? String(Number(p.day)) : '', month, p.year.trim()].filter(Boolean).join(' ')
}

export function dateValueToGedcom(v: DateValue): string {
  const a = partToGedcom(v.a, v.cal)
  if (!a) return ''
  const def = QUALIFIERS.find((x) => x.q === v.q)!
  if (isRange(v.q)) {
    const b = partToGedcom(v.b, v.cal)
    if (!b) return v.q === 'bet' ? `AFT ${a}` : `FROM ${a}`
    return v.q === 'bet' ? `BET ${a} AND ${b}` : `FROM ${a} TO ${b}`
  }
  return def.ged ? `${def.ged} ${a}` : a
}
