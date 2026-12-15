// Comparaison de deux versions d'un arbre (mise à jour depuis un nouvel export) :
// rapproche les personnes d'une version à l'autre, puis distingue ajouts, retraits et modifications.

import { fullName, normalize, parentsOf, splitPlace, unionsOf, type Database, type GEvent, type Person } from './model'

export interface Modified {
  before: Person
  after: Person
  /** changements lisibles : « Naissance : 1850 → 12 mars 1850 », « + Résidence 1900 Lyon »… */
  changes: string[]
}

export interface TreeDiff {
  added: Person[]
  removed: Person[]
  modified: Modified[]
  unchanged: number
  /** très peu de personnes en commun : probablement un autre arbre */
  unrelated: boolean
}

const nameKey = (p: Person) => normalize(`${p.given}|${p.surname}`)
const SEX = { M: 'homme', F: 'femme', U: 'inconnu' }

/**
 * Rapproche les personnes des deux versions, du critère le plus sûr au plus lâche, chaque personne n'étant appariée qu'une fois :
 * 1. même nom, prénom et année de naissance ;
 * 2. même identifiant (@I12@) et même nom ou même prénom (les identifiants peuvent changer d'un export à l'autre) ;
 * 3. même nom et prénom, seuls de leur sorte de chaque côté (année de naissance corrigée ou ajoutée) ;
 * 4. même année de naissance et même nom ou même prénom, seuls de leur sorte (orthographe corrigée).
 */
function match(before: Person[], after: Person[]): [Person, Person][] {
  const pairs: [Person, Person][] = []
  const left = new Set(before)
  const right = new Set(after)
  const pair = (a: Person, b: Person) => {
    pairs.push([a, b])
    left.delete(a)
    right.delete(b)
  }

  /** apparie les personnes de même clé : seulement si elle est unique de chaque côté (`unique`), sinon dans l'ordre */
  const byKey = (key: (p: Person) => string | undefined, unique: boolean) => {
    const group = (set: Set<Person>) => {
      const m = new Map<string, Person[]>()
      for (const p of set) {
        const k = key(p)
        if (k !== undefined) m.set(k, [...(m.get(k) ?? []), p])
      }
      return m
    }
    const l = group(left), r = group(right)
    for (const [k, as] of l) {
      const bs = r.get(k)
      if (!bs) continue
      if (unique) {
        if (as.length === 1 && bs.length === 1) pair(as[0], bs[0])
      } else for (let i = 0; i < Math.min(as.length, bs.length); i++) pair(as[i], bs[i])
    }
  }

  byKey((p) => `${nameKey(p)}|${p.birthYear ?? ''}`, false)
  const byId = new Map([...right].map((p) => [p.id, p]))
  for (const a of [...left]) {
    const b = byId.get(a.id)
    if (b && right.has(b) && (normalize(a.surname) === normalize(b.surname) || normalize(a.given) === normalize(b.given))) pair(a, b)
  }
  byKey(nameKey, true)
  byKey((p) => (p.birthYear === undefined ? undefined : `s|${normalize(p.surname)}|${p.birthYear}|${p.sex}`), true)
  byKey((p) => (p.birthYear === undefined ? undefined : `g|${normalize(p.given)}|${p.birthYear}|${p.sex}`), true)
  return pairs
}

const place = (e: GEvent) => (e.place ? splitPlace(e.place).full : '')
const describe = (e: GEvent) => [e.label, e.date?.text, place(e), e.value].filter(Boolean).join(' ')
const sig = (e: GEvent) => [e.tag, e.type, e.date?.raw, place(e), e.value].join('|')
const arrow = (a?: string, b?: string) => `${a || '—'} → ${b || '—'}`

/** Différences entre deux événements de même nature, uniques chez la personne (naissance, décès…). */
function eventChanges(a: GEvent, b: GEvent): string[] {
  const out: string[] = []
  if ((a.date?.raw ?? '') !== (b.date?.raw ?? '')) out.push(`${a.label} : ${arrow(a.date?.text, b.date?.text)}`)
  if (place(a) !== place(b)) out.push(`${a.label}, lieu : ${arrow(place(a), place(b))}`)
  if ((a.value ?? '') !== (b.value ?? '')) out.push(`${a.label} : ${arrow(a.value, b.value)}`)
  if (a.notes.join('\n') !== b.notes.join('\n')) out.push(`${a.label} : notes modifiées`)
  if (a.citations.length !== b.citations.length) out.push(`${a.label}, sources : ${a.citations.length} → ${b.citations.length}`)
  return out
}

function eventsChanges(as: GEvent[], bs: GEvent[]): string[] {
  const out: string[] = []
  const tags = [...new Set([...as, ...bs].map((e) => e.tag))]
  for (const tag of tags) {
    const ea = as.filter((e) => e.tag === tag), eb = bs.filter((e) => e.tag === tag)
    if (ea.length === 1 && eb.length === 1) {
      out.push(...eventChanges(ea[0], eb[0]))
      continue
    }
    const sa = new Set(ea.map(sig)), sb = new Set(eb.map(sig))
    for (const e of eb) if (!sa.has(sig(e))) out.push(`+ ${describe(e)}`)
    for (const e of ea) if (!sb.has(sig(e))) out.push(`− ${describe(e)}`)
  }
  return out
}

const present = (list: (Person | undefined)[]) => list.filter((p): p is Person => !!p)

/**
 * Proches ajoutés et retirés : « Conjoints : + Marie DURAND, − Jeanne MARTIN ».
 * Les proches sont comparés par rapprochement (`same`), pas par nom : un proche dont seul le nom a changé n'apparaît pas.
 */
function relativesChanges(label: string, a: Person[], b: Person[], same: Map<Person, Person>): string[] {
  const mapped = new Set(a.map((p) => same.get(p)))
  const kept = new Set(b)
  const plus = b.filter((p) => !mapped.has(p)), minus = a.filter((p) => !kept.has(same.get(p)!))
  if (!plus.length && !minus.length) return []
  return [`${label} : ${[...plus.map((p) => `+ ${fullName(p)}`), ...minus.map((p) => `− ${fullName(p)}`)].join(', ')}`]
}

function personChanges(db1: Database, a: Person, db2: Database, b: Person, same: Map<Person, Person>): string[] {
  const out: string[] = []
  if (fullName(a) !== fullName(b)) out.push(`Nom : ${arrow(fullName(a), fullName(b))}`)
  if (a.sex !== b.sex) out.push(`Sexe : ${arrow(SEX[a.sex], SEX[b.sex])}`)
  if ((a.nickname ?? '') !== (b.nickname ?? '')) out.push(`Surnom : ${arrow(a.nickname, b.nickname)}`)
  out.push(...eventsChanges(a.events, b.events))

  const pa = parentsOf(db1, a), pb = parentsOf(db2, b)
  out.push(...relativesChanges('Parents', present([pa.father, pa.mother]), present([pb.father, pb.mother]), same))
  const ua = unionsOf(db1, a), ub = unionsOf(db2, b)
  out.push(...relativesChanges('Conjoints', present(ua.map((u) => u.spouse)), present(ub.map((u) => u.spouse)), same))
  out.push(...relativesChanges('Enfants', ua.flatMap((u) => u.children), ub.flatMap((u) => u.children), same))
  // Mariage et autres événements du couple, rattachés au même conjoint
  for (const u of ua) {
    const v = ub.find((x) => (u.spouse ? x.spouse === same.get(u.spouse) : !x.spouse))
    if (v) out.push(...eventsChanges(u.family.events, v.family.events))
  }

  if (a.notes.join('\n') !== b.notes.join('\n')) out.push('Notes modifiées')
  if (a.citations.length !== b.citations.length) out.push(`Sources : ${a.citations.length} → ${b.citations.length}`)
  if (a.media.length !== b.media.length) out.push(`Médias : ${a.media.length} → ${b.media.length}`)
  return out
}

export function compareTrees(before: Database, after: Database): TreeDiff {
  const pairs = match(before.personList, after.personList)
  const paired1 = new Set(pairs.map(([a]) => a)), paired2 = new Set(pairs.map(([, b]) => b))
  const same = new Map(pairs)
  const modified: Modified[] = []
  for (const [a, b] of pairs) {
    const changes = personChanges(before, a, after, b, same)
    if (changes.length) modified.push({ before: a, after: b, changes })
  }
  const common = pairs.length
  return {
    added: after.personList.filter((p) => !paired2.has(p)),
    removed: before.personList.filter((p) => !paired1.has(p)),
    modified,
    unchanged: common - modified.length,
    unrelated: before.personList.length > 5 && common < Math.min(before.personList.length, after.personList.length) / 3,
  }
}
