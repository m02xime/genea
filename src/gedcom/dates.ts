// Interprétation des dates GEDCOM, affichage en français.
// Gère les qualificatifs (ABT, BEF, BET…AND…), le calendrier julien et le calendrier républicain.

export interface GDate {
  raw: string
  text: string
  year?: number
  /** clé de tri AAAAMMJJ (0 si inconnue) */
  sort: number
  approx: boolean
  /** repère devant l'année seule : ~ (approximative), < (avant), > (après) */
  mark?: '~' | '<' | '>'
}

/** Année seule avec son repère : « ~1850 », « <1700 », « >1900 ». */
export const yearLabel = (d: GDate | undefined) =>
  d?.year === undefined ? undefined : `${d.mark ?? (d.approx ? '~' : '')}${d.year}`

/** Date dans une phrase : « né le 14 février 1921 », « né en 1921 », « né vers 1921 ». */
export const inSentence = (text: string) =>
  /^\d{1,2}(er)?\s+\D/.test(text) ? `le ${text}` : /^(\d{3,4}(\s|$)|(janv|févr|mars|avril|mai|juin|juil|août|sept|oct|nov|déc))/.test(text) ? `en ${text}` : text

/** Les repères « ~ », « < » et « > » s'écrivent en toutes lettres dans un texte suivi. */
export const inWords = (s: string) => s.replace(/~\s*/g, 'vers ').replace(/<\s*/g, 'avant ').replace(/>\s*/g, 'après ')

const MONTHS: Record<string, number> = {
  JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12,
}
const MONTHS_FR = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre']

const REP_MONTHS = ['VEND', 'BRUM', 'FRIM', 'NIVO', 'PLUV', 'VENT', 'GERM', 'FLOR', 'PRAI', 'MESS', 'THER', 'FRUC', 'COMP']
const REP_MONTHS_FR = ['vendémiaire', 'brumaire', 'frimaire', 'nivôse', 'pluviôse', 'ventôse', 'germinal', 'floréal', 'prairial', 'messidor', 'thermidor', 'fructidor', 'jour complémentaire']
// Calendrier hébraïque (@#DHEBREW@ / HEBREW) : mois GEDCOM et noms français ; ADS = Adar II (années embolismiques)
const HEB_MONTHS = ['TSH', 'CSH', 'KSL', 'TVT', 'SHV', 'ADR', 'ADS', 'NSN', 'IYR', 'SVN', 'TMZ', 'AAV', 'ELL']
const HEB_MONTHS_FR = ['tichri', 'hechvan', 'kislev', 'tevet', 'chevat', 'adar', 'adar II', 'nissan', 'iyar', 'sivan', 'tamouz', 'av', 'eloul']
// Mois hébraïques de l'année civile suivante (nissan → eloul tombent dans l'année grégorienne « an − 3760 »,
// tichri → adar dans « an − 3761 ») : suffisant pour situer et trier la date
const HEB_LATE = new Set(['NSN', 'IYR', 'SVN', 'TMZ', 'AAV', 'ELL'])

// 1er vendémiaire de l'an N (calendrier grégorien), années sextiles III, VII, XI
const REP_YEAR_START: Record<number, [number, number, number]> = {
  1: [1792, 9, 22], 2: [1793, 9, 22], 3: [1794, 9, 22], 4: [1795, 9, 23], 5: [1796, 9, 22],
  6: [1797, 9, 22], 7: [1798, 9, 22], 8: [1799, 9, 23], 9: [1800, 9, 23], 10: [1801, 9, 23],
  11: [1802, 9, 23], 12: [1803, 9, 24], 13: [1804, 9, 23], 14: [1805, 9, 23],
}

function roman(n: number): string {
  const map: [number, string][] = [[10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']]
  let r = ''
  for (const [v, s] of map) while (n >= v) { r += s; n -= v }
  return r
}

interface Simple { text: string; year?: number; month?: number; day?: number }

function parseSimple(input: string): Simple | null {
  let s = input.trim()
  if (!s) return null
  let calendar = 'GREGORIAN'
  // GEDCOM 5.5 : « @#DJULIAN@ 12 MAR 1700 » ; GEDCOM 7 : « JULIAN 12 MAR 1700 », « FRENCH_R 3 GERM 11 »
  const esc = /^@#D([A-Z ]+?)@\s*/i.exec(s) ?? /^(GREGORIAN|JULIAN|FRENCH_R|HEBREW)\s+/i.exec(s)
  if (esc) {
    calendar = esc[1].trim().toUpperCase()
    s = s.slice(esc[0].length)
  }

  // Format numérique non standard : 12/03/1850
  const num = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{3,4})$/.exec(s)
  if (num) {
    const [d, mo, y] = [Number(num[1]), Number(num[2]), Number(num[3])]
    return { text: `${d === 1 ? '1er' : d} ${MONTHS_FR[mo - 1] ?? mo} ${y}`, year: y, month: mo, day: d }
  }

  // Avant notre ère : « B.C. » jusqu'en 5.5.1, « BCE » en GEDCOM 7 (le mot est retiré pour ne pas gêner la lecture de « 44 BCE »)
  const words = s.toUpperCase().split(/\s+/)
  const tokens = words.filter((t) => !/^(B\.C\.|BC|BCE)$/.test(t))
  const bc = tokens.length < words.length
  let day: number | undefined
  let month: number | undefined
  let year: number | undefined
  let yearText = ''

  if (calendar.startsWith('FRENCH')) {
    for (const t of tokens) {
      const mi = REP_MONTHS.indexOf(t)
      if (mi >= 0) month = mi + 1
      else if (/^\d+$/.test(t)) {
        if (month === undefined && day === undefined) day = Number(t)
        else year = Number(t)
      }
    }
    if (year === undefined && day !== undefined && month === undefined) { year = day; day = undefined }
    if (year === undefined) return { text: input.trim() }
    let text = `an ${roman(year)}`
    if (month) text = `${REP_MONTHS_FR[month - 1]} ${text}`
    if (day) text = `${day === 1 ? '1er' : day} ${text}`
    const start = REP_YEAR_START[year]
    if (start) {
      const base = Date.UTC(start[0], start[1] - 1, start[2])
      const offset = ((month ?? 1) - 1) * 30 + ((day ?? 1) - 1)
      const g = new Date(base + offset * 86400000)
      const gy = g.getUTCFullYear(), gm = g.getUTCMonth() + 1, gd = g.getUTCDate()
      if (day && month) text += ` (${gd === 1 ? '1er' : gd} ${MONTHS_FR[gm - 1]} ${gy})`
      return { text, year: gy, month: month ? gm : undefined, day: day ? gd : undefined }
    }
    return { text, year: 1791 + year }
  }

  if (calendar === 'HEBREW') {
    let mo: string | undefined
    for (const t of tokens) {
      if (HEB_MONTHS.includes(t)) mo = t
      else if (/^\d+$/.test(t)) {
        if (!mo && day === undefined && tokens.length > 1 && tokens.indexOf(t) === 0) day = Number(t)
        else year = Number(t)
      }
    }
    if (year === undefined) return { text: input.trim() }
    let text = `${year}`
    if (mo) text = `${HEB_MONTHS_FR[HEB_MONTHS.indexOf(mo)]} ${text}`
    if (day) text = `${day === 1 ? '1er' : day} ${text}`
    // Équivalent grégorien approché (à un an près pour une année seule)
    return { text: `${text} (calendrier hébraïque)`, year: year - (mo && HEB_LATE.has(mo) ? 3760 : 3761) }
  }

  for (const t of tokens) {
    if (MONTHS[t]) month = MONTHS[t]
    else if (/^\d{1,2}$/.test(t) && month === undefined && day === undefined && tokens.length > 1 && tokens.indexOf(t) === 0) day = Number(t)
    else if (/^\d{1,4}(\/\d{1,4})?$/.test(t)) {
      yearText = t
      year = Number(t.split('/')[0])
    }
  }
  if (year === undefined && month === undefined) return { text: input.trim() }

  let text = yearText || ''
  if (month) text = `${MONTHS_FR[month - 1]} ${text}`.trim()
  if (day) text = `${day === 1 ? '1er' : day} ${text}`
  if (bc) text += ' av. J.-C.'
  if (calendar === 'JULIAN') text += ' (julien)'
  return { text, year: bc && year ? -year : year, month, day }
}

const sortKey = (s: Simple | null, delta = 0) =>
  s?.year !== undefined ? s.year * 10000 + (s.month ?? 0) * 100 + (s.day ?? 0) + delta : 0

export function parseDate(raw: string | undefined): GDate | undefined {
  if (!raw || !raw.trim()) return undefined
  const s = raw.trim()

  const phrase = /^\((.*)\)$/.exec(s)
  // Une date à calendrier (@#D…) mise entre parenthèses par erreur est relue comme une vraie date
  if (phrase && isWrappedCalendarDate(raw)) return parseDate(phrase[1])
  if (phrase) return { raw, text: phrase[1], sort: 0, approx: true }

  const up = s.toUpperCase()
  let m: RegExpExecArray | null

  if ((m = /^BET\s+(.+?)\s+AND\s+(.+)$/i.exec(s))) {
    const a = parseSimple(m[1]), b = parseSimple(m[2])
    return { raw, text: `entre ${a?.text ?? m[1]} et ${b?.text ?? m[2]}`, year: a?.year, sort: sortKey(a), approx: true }
  }
  if ((m = /^FROM\s+(.+?)\s+TO\s+(.+)$/i.exec(s))) {
    const a = parseSimple(m[1]), b = parseSimple(m[2])
    return { raw, text: `de ${a?.text ?? m[1]} à ${b?.text ?? m[2]}`, year: a?.year, sort: sortKey(a), approx: false }
  }
  if ((m = /^INT\s+(.+?)\s*\((.*)\)$/i.exec(s))) {
    const a = parseSimple(m[1])
    return { raw, text: `${a?.text ?? m[1]} (${m[2]})`, year: a?.year, sort: sortKey(a), approx: false }
  }

  // Les symboles (~ vers, < avant, > après) sont collés à la date : « ~1850 », « <12 mars 1850 »
  const prefixes: [string, string, number, boolean][] = [
    ['ABT', '~', 0, true], ['ABOUT', '~', 0, true], ['CA', '~', 0, true], ['CIRCA', '~', 0, true],
    ['CAL', 'calculé', 0, true], ['EST', 'estimé', 0, true], ['BEF', '<', -1, true],
    ['AFT', '>', 1, true], ['FROM', 'depuis', 0, false], ['TO', 'jusqu’au', 0, false],
  ]
  for (const [p, fr, delta, approx] of prefixes) {
    if (up.startsWith(p + ' ') || up.startsWith(p + '. ')) {
      const a = parseSimple(s.slice(s.indexOf(' ') + 1))
      const sep = /^[~<>]$/.test(fr) ? '' : ' '
      const mark = fr === '<' || fr === '>' ? fr : approx ? '~' : undefined
      return { raw, text: `${fr}${sep}${a?.text ?? ''}`.trim(), year: a?.year, sort: sortKey(a, delta), approx, mark }
    }
  }

  const a = parseSimple(s)
  return { raw, text: a?.text ?? s, year: a?.year, sort: sortKey(a), approx: false }
}

// ——— Conversions et libellés partagés avec la saisie des dates ———

/** Écriture GEDCOM 7 d'une date : calendriers sans échappement (« @#DFRENCH R@ » → « FRENCH_R »), « B.C. » → « BCE ». */
export function dateToV7(date: string): string {
  return date
    .replace(/@#DFRENCH R@/gi, 'FRENCH_R')
    .replace(/@#DJULIAN@/gi, 'JULIAN')
    .replace(/@#DHEBREW@/gi, 'HEBREW')
    .replace(/@#DGREGORIAN@/gi, '')
    .replace(/\bB\.C\.(?=\s|$)/gi, 'BCE')
    .replace(/\s+/g, ' ')
    .trim()
}

export const GED_MONTH_CODES = Object.keys(MONTHS)
export const MONTH_NAMES_FR = MONTHS_FR
export const REP_MONTH_CODES = REP_MONTHS
export const REP_MONTH_NAMES = REP_MONTHS_FR
export const REP_LAST_YEAR = 14
export { roman }

const DAY = 86400000
const repStart = (an: number) => {
  const s = REP_YEAR_START[an]
  return s ? Date.UTC(s[0], s[1] - 1, s[2]) : undefined
}
// Le calendrier républicain est abandonné le 1er janvier 1806 (11 nivôse an XIV)
const REP_END = Date.UTC(1806, 0, 1)

/** 18 brumaire an VIII → [1799, 11, 9] */
export function republicanToGregorian(an: number, month: number, day: number): [number, number, number] | undefined {
  const start = repStart(an)
  if (start === undefined || month < 1 || month > 13 || day < 1 || day > 30) return undefined
  const g = new Date(start + ((month - 1) * 30 + (day - 1)) * DAY)
  return [g.getUTCFullYear(), g.getUTCMonth() + 1, g.getUTCDate()]
}

/** [1799, 11, 9] → [8, 2, 18] (an, mois, jour), si la date tombe dans la période républicaine */
export function gregorianToRepublican(year: number, month: number, day: number): [number, number, number] | undefined {
  const t = Date.UTC(year, month - 1, day)
  if (t >= REP_END) return undefined
  for (let an = REP_LAST_YEAR; an >= 1; an--) {
    const start = repStart(an)!
    if (t >= start) {
      const offset = Math.round((t - start) / DAY)
      return [an, Math.floor(offset / 30) + 1, (offset % 30) + 1]
    }
  }
  return undefined
}

/** « (@#DFRENCH R@ 3 GERM 11) » : date valide enfermée par erreur dans une phrase (anciennes versions de la saisie). */
export function isWrappedCalendarDate(raw: string): boolean {
  return /^\(\s*(?:[A-Z]{3} )?@#D[A-Z ]+@[^()]*\)$/i.test(raw.trim())
}
export const unwrapDate = (raw: string) => (isWrappedCalendarDate(raw) ? raw.trim().slice(1, -1).trim() : raw)
