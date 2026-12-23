// Questions à poser à la famille : ce qui manque sur les proches d'une personne.

import { inSentence, inWords } from './dates'
import { fullName, lifespan, parentsOf, siblingsOf, unionsOf, type Database, type GEvent, type Person } from './model'
import { isExact, lifeStatus } from './period'

export const TOPICS = { dates: 'Dates et lieux', parents: 'Parents', metiers: 'Métiers', photos: 'Photos' } as const
export type Topic = keyof typeof TOPICS

export interface Question {
  key: string
  topic: Topic
  text: string
}
export interface AboutPerson {
  person: Person
  /** ce que cette personne est pour celle autour de qui l'on cherche */
  relation: string
  questions: Question[]
}

const word = (p: Person, m: string, f: string, u: string) => (p.sex === 'M' ? m : p.sex === 'F' ? f : u)

/** Proches, du plus près au plus loin : parents, grands-parents, fratrie, oncles et tantes, conjoints, enfants. */
export function relatives(db: Database, root: Person): [Person, string][] {
  const out = new Map<string, [Person, string]>([[root.id, [root, '']]])
  const add = (p: Person | undefined, relation: string) => p && !out.has(p.id) && out.set(p.id, [p, relation])
  const up = (list: Person[]) =>
    list.flatMap((p) => {
      const { father, mother } = parentsOf(db, p)
      return [father, mother].filter((x): x is Person => !!x)
    })
  const parents = up([root]), grands = up(parents), greats = up(grands)
  for (const p of parents) add(p, word(p, 'père', 'mère', 'parent'))
  for (const p of grands) add(p, word(p, 'grand-père', 'grand-mère', 'grand-parent'))
  for (const u of unionsOf(db, root)) {
    add(u.spouse, word(u.spouse ?? root, 'conjoint', 'conjointe', 'conjoint'))
    for (const c of u.children) add(c, word(c, 'fils', 'fille', 'enfant'))
  }
  for (const p of siblingsOf(db, root)) add(p, word(p, 'frère', 'sœur', 'frère ou sœur'))
  for (const p of parents) for (const s of siblingsOf(db, p)) {
    add(s, word(s, 'oncle', 'tante', 'oncle ou tante'))
    for (const u of unionsOf(db, s)) add(u.spouse, `conjoint${u.spouse?.sex === 'F' ? 'e' : ''} de ${fullName(s)}`)
  }
  for (const p of greats) add(p, word(p, 'arrière-grand-père', 'arrière-grand-mère', 'arrière-grand-parent'))
  return [...out.values()]
}

/** « (nous avons : vers 1924, à Grenoble) » */
const known = (e: GEvent | undefined) => {
  const parts = [e?.date && inWords(inSentence(e.date.text)), e?.place && `à ${e.place.split(',')[0]}`].filter(Boolean)
  return parts.length ? ` (nous avons noté : ${parts.join(', ')})` : ''
}

export function questionsAbout(db: Database, p: Person): Question[] {
  const e = p.sex === 'F' ? 'e' : ''
  const he = p.sex === 'F' ? 'elle' : 'il'
  const life = lifeStatus(db, p)
  const out: Question[] = []
  const ask = (topic: Topic, what: string, text: string) => out.push({ key: `${p.id}:${what}`, topic, text })
  const part = (ev: GEvent | undefined, whole: string, day: string, place: string) => (isExact(ev?.date) && ev!.date!.sort % 100 ? place : ev?.place ? day : whole)

  if (!isExact(p.birth?.date) || !p.birth?.place) ask('dates', 'naissance', `${part(p.birth, `Quand et où est-${he} né${e}`, `Quand est-${he} né${e}`, `Où est-${he} né${e}`)} ?${known(p.birth)}`)
  for (const u of unionsOf(db, p)) {
    const m = u.family.marriage
    // Posée une fois par couple
    if (!u.spouse || (p.sex === 'F' && u.spouse.sex === 'M' && lifeStatus(db, u.spouse) !== 'inconnu') || (isExact(m?.date) && m?.place)) continue
    ask('dates', `mariage-${u.family.id}`, `${part(m, 'Quand et où', 'Quand', 'Où')} s’est-${he} marié${e} avec ${fullName(u.spouse)} ?${known(m)}`)
  }
  if (life !== 'vivant' && (!isExact(p.death?.date) || !p.death?.place))
    ask('dates', 'deces', `${p.death ? part(p.death, `Quand et où est-${he} mort${e}`, `Quand est-${he} mort${e}`, `Où est-${he} mort${e}`) : `Est-${he} mort${e}, quand et où`} ?${known(p.death)}`)
  const { father, mother } = parentsOf(db, p)
  if (!father || !mother) ask('parents', 'parents', father || mother ? `Comment s’appelait ${father ? 'sa mère' : 'son père'} ?` : 'Comment s’appelaient ses parents ?')
  if (!p.occupations.length && !(p.birthYear && (p.deathYear ?? new Date().getFullYear()) - p.birthYear < 15)) ask('metiers', 'metier', life === 'vivant' ? 'Quel est (ou était) son métier ?' : 'Quel était son métier ?')
  if (!p.media.some((m) => /\.(jpe?g|png|webp|gif|heic|avif|bmp|tiff?)$/i.test(m.file) || /photo|portrait/i.test(m.type ?? ''))) ask('photos', 'photo', `Avez-vous une photo ${p.sex === 'F' ? 'd’elle' : 'de lui'} ?`)
  return out
}

export function familyQuestions(db: Database, root: Person): AboutPerson[] {
  return relatives(db, root)
    .map(([person, relation]) => ({ person, relation, questions: questionsAbout(db, person) }))
    .filter((x) => x.questions.length)
}

/** La feuille en texte simple, pour un message. */
export const questionsText = (intro: string, list: AboutPerson[], outro: string) =>
  [intro.trim(), ...list.map((x) => [`${fullName(x.person)}${lifespan(x.person) ? ` (${inWords(lifespan(x.person))})` : ''}`, ...x.questions.map((q) => `- ${q.text}`)].join('\n')), outro.trim()].filter(Boolean).join('\n\n')
