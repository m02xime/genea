// Conversion d'une date saisie en français vers le format GEDCOM.
// « vers 1850 » → ABT 1850 ; « 12/03/1850 » → 12 MAR 1850 ; « entre 1850 et 1860 » → BET 1850 AND 1860 ;
// « 18 brumaire an VIII » → @#DFRENCH R@ 18 BRUM 8. Une date déjà au format GEDCOM est conservée telle quelle.

import { normalize } from './model'

const GED_MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
const FR_MONTHS: [RegExp, number][] = [
  [/^janv?(ier)?\.?$/, 1], [/^fevr?(ier)?\.?$/, 2], [/^mars$/, 3], [/^avr(il)?\.?$/, 4], [/^mai$/, 5], [/^juin$/, 6],
  [/^juil(let)?\.?$/, 7], [/^aout$/, 8], [/^sept?(embre)?\.?$/, 9], [/^oct(obre)?\.?$/, 10], [/^nov(embre)?\.?$/, 11], [/^dec(embre)?\.?$/, 12],
]
const REP_MONTHS: [RegExp, string][] = [
  [/^vendemiaire$/, 'VEND'], [/^brumaire$/, 'BRUM'], [/^frimaire$/, 'FRIM'], [/^nivose$/, 'NIVO'], [/^pluviose$/, 'PLUV'],
  [/^ventose$/, 'VENT'], [/^germinal$/, 'GERM'], [/^floreal$/, 'FLOR'], [/^prairial$/, 'PRAI'], [/^messidor$/, 'MESS'],
  [/^thermidor$/, 'THER'], [/^fructidor$/, 'FRUC'], [/^(jours? )?complementaires?$/, 'COMP'],
]

function fromRoman(s: string): number | undefined {
  const v: Record<string, number> = { i: 1, v: 5, x: 10 }
  if (!/^[ivx]+$/i.test(s)) return undefined
  let n = 0
  const t = s.toLowerCase()
  for (let i = 0; i < t.length; i++) {
    const a = v[t[i]], b = v[t[i + 1]] ?? 0
    n += a < b ? -a : a
  }
  return n
}

function simple(input: string): string | undefined {
  const s = normalize(input).replace(/\s+/g, ' ').trim()
  let m: RegExpExecArray | null

  // 12/03/1850, 12-03-1850, 12.03.1850
  if ((m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{3,4})$/.exec(s))) {
    const mo = Number(m[2])
    if (mo >= 1 && mo <= 12) return `${Number(m[1])} ${GED_MONTHS[mo - 1]} ${m[3]}`
  }
  // 03/1850
  if ((m = /^(\d{1,2})[/.-](\d{3,4})$/.exec(s))) {
    const mo = Number(m[1])
    if (mo >= 1 && mo <= 12) return `${GED_MONTHS[mo - 1]} ${m[2]}`
  }
  // 1850, 1750/51
  if (/^\d{3,4}(\/\d{1,4})?$/.test(s)) return s

  // Calendrier républicain : 18 brumaire an VIII, brumaire an 8, an VIII
  if ((m = /^(?:(\d{1,2})(?:er)? )?(?:([a-z ]+?) )?an ([ivx]+|\d{1,2})$/.exec(s))) {
    const year = /^\d+$/.test(m[3]) ? Number(m[3]) : fromRoman(m[3])
    const month = m[2] ? REP_MONTHS.find(([re]) => re.test(m![2]))?.[1] : undefined
    if (year && (!m[2] || month)) return ['@#DFRENCH R@', m[1], month, year].filter(Boolean).join(' ')
  }

  // 12 mars 1850, 1er mars 1850, mars 1850
  if ((m = /^(?:(\d{1,2})(?:er)? )?([a-z.]+) (\d{3,4})$/.exec(s))) {
    const mo = FR_MONTHS.find(([re]) => re.test(m![2]))?.[1]
    if (mo) return [m[1] ? Number(m[1]) : '', GED_MONTHS[mo - 1], m[3]].filter(Boolean).join(' ')
  }
  return undefined
}

export interface DateConversion {
  gedcom: string
  /** false : saisie non reconnue, enregistrée comme texte libre */
  recognized: boolean
}

export function toGedcomDate(input: string): DateConversion {
  const raw = input.trim()
  if (!raw) return { gedcom: '', recognized: true }

  // Déjà au format GEDCOM
  // (« @#DFRENCH R@ » : pas de limite de mot après @#D, d'où le test séparé)
  // ou « JULIAN 12 MAR 1700 », « FRENCH_R 3 GERM 11 » : calendriers écrits en toutes lettres par GEDCOM 7
  if (/^(?:(?:ABT|BEF|AFT|BET|FROM|TO|EST|CAL|INT)\b|@#D|(?:GREGORIAN|JULIAN|FRENCH_R|HEBREW) )/i.test(raw) || /\b(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\b/.test(raw)) {
    return { gedcom: raw.toUpperCase(), recognized: true }
  }

  const s = normalize(raw).replace(/\s+/g, ' ')
  let m: RegExpExecArray | null
  if ((m = /^entre (?:le )?(.+?) et (?:le )?(.+)$/.exec(s))) {
    const a = simple(m[1]), b = simple(m[2])
    if (a && b) return { gedcom: `BET ${a} AND ${b}`, recognized: true }
  }
  if ((m = /^(?:de|du) (.+?) (?:a|au) (.+)$/.exec(s))) {
    const a = simple(m[1]), b = simple(m[2])
    if (a && b) return { gedcom: `FROM ${a} TO ${b}`, recognized: true }
  }
  const prefixes: [RegExp, string][] = [
    [/^(vers|env\.?|environ|ca\.?|circa|~) ?/, 'ABT'],
    [/^(avant|av\.?) (le )?/, 'BEF'],
    [/^(apres|ap\.?) (le )?/, 'AFT'],
    [/^estimee? /, 'EST'],
    [/^calculee? /, 'CAL'],
    [/^(depuis|a partir de|a partir du) (le )?/, 'FROM'],
    [/^(jusqu'?a|jusqu'?au) /, 'TO'],
  ]
  for (const [re, ged] of prefixes) {
    const pm = re.exec(s)
    if (pm) {
      const d = simple(s.slice(pm[0].length))
      if (d) return { gedcom: `${ged} ${d}`, recognized: true }
    }
  }
  const d = simple(s)
  if (d) return { gedcom: d, recognized: true }
  return { gedcom: `(${raw.replace(/[()]/g, '')})`, recognized: false }
}
