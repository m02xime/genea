// Récit de vie : un premier jet rédigé d'après les dates, les métiers et les événements, à relire et à compléter.
// Il est gardé comme une note de la fiche, reconnaissable à sa première ligne : les autres logiciels le lisent aussi.

import { inSentence, inWords, type GDate } from './dates'
import { careerOf } from './occupations'
import { fullName, lifespan, parentsOf, siblingsOf, splitPlace, unionsOf, type Database, type GEvent, type Person } from './model'
import { ALIVE, isExact, yearsBetween } from './period'
import { livedThrough, lifeOf } from './lives'
import { isHidden } from './privacy'

const TITLE = 'Récit de vie'
export const isStory = (note: string) => /^Récit de vie[ \t]*(\n|$)/.test(note)
export const storyNote = (p: Person) => p.notes.find(isStory)
export const storyBody = (note: string) => note.replace(/^Récit de vie[ \t]*\n*/, '').trim()
/** Notes de la fiche, le récit remplacé (ou retiré s'il est vide). */
export const withStory = (notes: string[], body: string) => [...(body.trim() ? [`${TITLE}\n\n${body.trim()}`] : []), ...notes.filter((n) => !isStory(n))]

const when = (d: GDate | undefined) => (d ? inWords(inSentence(d.text)) : '')
const where = (place: string | undefined) => {
  if (!place) return ''
  const { name, context } = splitPlace(place)
  return `à ${name}${context ? ` (${context})` : ''}`
}
const at = (e: GEvent | undefined) => [when(e?.date), where(e?.place)].filter(Boolean).join(' ')
const list = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} et ${items[items.length - 1]}` : items[0] ?? '')
const NUMBERS = ['', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix', 'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize']
const count = (n: number) => NUMBERS[n] ?? String(n)
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1)
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const vowel = (s: string) => /^[aeiouyàâéèêëîïôöûüœæh]/i.test(s)
const of = (s: string) => (vowel(s) ? `d’${s}` : `de ${s}`)
const years = (n: number) => `${n} an${n > 1 ? 's' : ''}`

/** Événements racontés à leur place dans le récit, ou qui n'apprennent rien. */
const TOLD = new Set(['BIRT', 'DEAT', 'OCCU', 'CENS', 'RESI', '_NAMS', 'IDNO', 'SSN', 'NCHI', 'NMR', '_DCAUSE', '_HEIG', '_WEIG', 'DSCR'])

export function draftStory(db: Database, p: Person): string {
  const he = p.sex === 'F' ? 'elle' : 'il'
  const He = upper(he)
  const e = p.sex === 'F' ? 'e' : ''
  const age = (d: GDate | undefined) => yearsBetween(p.birth?.date, d)
  const { father, mother } = parentsOf(db, p)
  const out: string[] = []

  // ——— Naissance et enfance ———
  const start: string[] = []
  const trade = (x: Person) => careerOf(x)[0]?.label.toLowerCase()
  const parent = (x: Person) => {
    const old = isHidden(db, x.id) ? undefined : yearsBetween(x.birth?.date, p.birth?.date)
    return [fullName(x), trade(x), old !== undefined && old > 12 && years(old)].filter(Boolean).join(', ')
  }
  const born = p.birth && at(p.birth)
  const parents = [father, mother].filter((x): x is Person => !!x)
  const child = p.sex === 'F' ? 'fille' : p.sex === 'M' ? 'fils' : 'enfant'
  if (born) start.push(`${fullName(p)} ${p.birth!.tag === 'BIRT' ? 'naît' : `est baptisé${e}`} ${born}.`)
  if (parents.length) start.push(`${born ? `${He} est` : `${fullName(p)} est`} ${p.sex === 'F' ? 'la' : p.sex === 'M' ? 'le' : 'l’'}${p.sex === 'U' ? '' : ' '}${child} ${parents.map((x) => of(parent(x))).reduce((a, b) => `${a}${a.includes(',') ? ',' : ''} et ${b}`)}.`)
  else if (!born) start.push(`On ne connaît ni la date ni le lieu de naissance ${of(fullName(p))}.`)
  const siblings = siblingsOf(db, p)
  if (siblings.length) {
    const all = [...siblings, p]
    const dated = all.every((x) => isExact(x.birth?.date))
    const rank = dated ? all.sort((a, b) => a.birth!.date!.sort - b.birth!.date!.sort).indexOf(p) + 1 : 0
    const place = rank === 1 ? `l’aîné${e}` : rank === all.length && all.length > 2 ? `${p.sex === 'F' ? 'la dernière' : 'le dernier'}` : rank ? `le ${rank}ᵉ` : ''
    start.push(place ? `${He} est ${place} des ${count(all.length)} enfants connus.` : `On lui connaît ${count(siblings.length)} ${siblings.length > 1 ? 'frères et sœurs' : siblings[0].sex === 'F' ? 'sœur' : 'frère'}.`.replace('un sœur', 'une sœur'))
  }
  for (const x of parents) {
    const n = x.death?.tag === 'DEAT' ? age(x.death.date) : undefined
    if (n !== undefined && n < 21) start.push(`${He} a ${n ? years(n) : 'moins d’un an'} quand ${x === father ? 'son père' : 'sa mère'} meurt, ${when(x.death!.date)}.`)
  }
  out.push(start.join(' '))

  // ——— Vie, dans l'ordre ———
  const life: { sort: number; text: string }[] = []
  const add = (d: GDate | undefined, text: string) => life.push({ sort: d?.sort || 9e7, text })
  for (const c of careerOf(p)) {
    const n = age(c.event.date)
    const job = c.label.toLowerCase()
    add(c.event.date, c.event.date ? `${upper(when(c.event.date))}, ${n !== undefined && n > 0 ? `à ${years(n)}, ` : ''}${he} est ${job}${c.event.place ? ` ${where(c.event.place)}` : ''}.` : `${He} est ${job}${c.event.place ? ` ${where(c.event.place)}` : ''}.`)
  }
  for (const ev of p.events) {
    if (ev.tag === 'CENS' || ev.tag === 'RESI') {
      const place = [ev.address?.split('\n')[0], where(ev.place)].filter(Boolean).join(', ')
      if (place && ev.date) add(ev.date, ev.tag === 'CENS' ? `Le recensement de ${ev.date.year ?? when(ev.date)} l${p.sex === 'F' ? 'a' : 'e'} trouve ${place}.` : `${He} habite ${place} ${when(ev.date)}.`)
      continue
    }
    if (TOLD.has(ev.tag) || ev === p.birth || ev === p.death || ev.type === ALIVE || (!ev.date && !ev.place)) continue
    const what = ['EVEN', 'FACT'].includes(ev.tag) ? ev.type ?? ev.value : ev.label
    if (what) add(ev.date, `${upper(what)}${ev.value && what !== ev.value ? ` (${lower(ev.value)})` : ''} ${at(ev)}.`)
  }
  for (const u of unionsOf(db, p)) {
    const wed = u.family.marriage
    const s = u.spouse
    const mine = age(wed?.date)
    const theirs = s && !isHidden(db, s.id) ? yearsBetween(s.birth?.date, wed?.date) : undefined
    const parts: string[] = []
    if (s) {
      const job = trade(s)
      const who = `${fullName(s)}${job ? `, ${job}` : ''}`
      parts.push(wed ? `${He} épouse ${who}${at(wed) ? `, ${at(wed)}` : ''}${mine !== undefined ? ` ; ${he} a ${years(mine)}${theirs !== undefined ? `, ${s.sex === 'F' ? 'elle' : s.sex === 'M' ? 'lui' : 'son conjoint'} ${years(theirs)}` : ''}` : ''}.` : `${He} vit en couple avec ${who}.`)
    } else if (wed && at(wed)) parts.push(`${He} se marie ${at(wed)}.`)
    if (u.children.length) {
      // Un enfant vivant est nommé en entier et sans date : l'export sans les vivants saura le masquer
      const kids = u.children.map((c) => (isHidden(db, c.id) ? fullName(c) : `${c.given || fullName(c)}${lifespan(c) ? ` (${inWords(lifespan(c))})` : ''}`))
      parts.push(`${s ? 'Ils ont' : `${He} a`} ${u.children.length === 1 ? 'un enfant' : `${count(u.children.length)} enfants`} : ${list(kids)}.`)
    }
    const widow = s?.death?.tag === 'DEAT' && s.death.date && (!p.death?.date || s.death.date.sort < p.death.date.sort) ? s.death : undefined
    if (parts.length) life.push({ sort: wed?.date?.sort || u.children.find((c) => c.birth?.date)?.birth?.date?.sort || 9e7, text: parts.join(' ') })
    if (widow) {
      const n = age(widow.date)
      add(widow.date, `${He} perd ${s!.sex === 'F' ? 'sa femme' : s!.sex === 'M' ? 'son mari' : 'son conjoint'} ${when(widow.date)}${n !== undefined ? `, à ${years(n)}` : ''}.`)
    }
  }
  life.sort((a, b) => a.sort - b.sort)
  if (life.length) out.push(life.map((x) => x.text).join(' '))

  // ——— L'époque ———
  const span = lifeOf(db, p)
  const seen = span ? livedThrough(span) : []
  if (seen.length && isExact(p.birth?.date))
    out.push(`Sa vie traverse ${list(seen.map((h) => `${/^Guerres/.test(h.label) ? 'les ' : /^(Guerre|Révolution|Grande)/.test(h.label) ? 'la ' : 'le '}${lower(h.label)}${h.age !== undefined && h.age > 0 ? ` (à partir de ${years(h.age)})` : ''}`))}.`)

  // ——— Décès ———
  if (p.death) {
    const n = p.death.tag === 'DEAT' ? age(p.death.date) : undefined
    const gone = at(p.death)
    if (gone) out.push(`${He} ${p.death.tag === 'DEAT' ? 'meurt' : `est inhumé${e}`} ${gone}${n !== undefined ? `, ${n ? `à ${years(n)}` : 'avant son premier anniversaire'}` : ''}${p.death.cause ? ` (${lower(p.death.cause)})` : ''}.`)
  }
  return out.filter(Boolean).join('\n\n')
}
