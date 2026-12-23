// Dossiers d'énigme : une question difficile, des hypothèses, et les indices pour ou contre chacune.
// Rangés dans l'arbre comme le journal (enregistrements « _ENIG », ignorés par les autres logiciels).

import { insertRoot, removeRoot, setSub } from './edit'
import { fullName, normalize, parentsOf, roleLabel, siblingsOf, unionsOf, type Database, type Person } from './model'
import { child, children, isV7, makeNode, val, type GNode } from './parse'
import { escapeAt, textOf } from './text'

export const ENIGMA_TAG = '_ENIG'

export const ENIGMA_STATES = { cours: 'En cours', pause: 'En pause', resolue: 'Résolue' } as const
export type EnigmaState = keyof typeof ENIGMA_STATES
export const VERDICTS = { etude: 'À l’étude', retenue: 'Retenue', ecartee: 'Écartée' } as const
export type Verdict = keyof typeof VERDICTS

export interface Hypothesis {
  /** numéro propre au dossier, cité par les indices */
  n: number
  text: string
  person?: string
  verdict: Verdict
}
export interface EnigmaClue {
  text: string
  reference: string
  link: string
  /** hypothèses que l'indice appuie, et celles qu'il contredit ; ni l'un ni l'autre : à classer */
  pro: number[]
  con: number[]
}
export interface Enigma {
  id?: string
  question: string
  state: EnigmaState
  /** où en est la recherche */
  note: string
  persons: string[]
  hypotheses: Hypothesis[]
  clues: EnigmaClue[]
  /** dernier changement (AAAA-MM-JJ) */
  day: string
}

export const emptyEnigma = (): Enigma => ({ question: '', state: 'cours', note: '', persons: [], hypotheses: [], clues: [], day: '' })

const pick = <K extends string>(labels: Record<K, string>, v: string | undefined, fallback: K): K => (v !== undefined && Object.hasOwn(labels, v) ? (v as K) : fallback)

export function readEnigmas(db: Database): Enigma[] {
  const v7 = isV7(db.roots)
  const text = (n: GNode, tag: string) => {
    const c = child(n, tag)
    return c ? textOf(c, v7) : ''
  }
  const order = Object.keys(ENIGMA_STATES)
  return db.roots
    .filter((r) => r.tag === ENIGMA_TAG && r.xref)
    .map((r): Enigma => ({
      id: r.xref,
      question: text(r, '_QUEST'),
      state: pick(ENIGMA_STATES, val(r, '_STATE'), 'cours'),
      note: text(r, '_NOTE'),
      persons: children(r, '_INDI').map((c) => c.pointer!).filter(Boolean),
      hypotheses: children(r, '_HYP').map((h) => ({ n: Number(h.value) || 0, text: text(h, '_TEXT'), person: child(h, '_INDI')?.pointer, verdict: pick(VERDICTS, val(h, '_VERDICT'), 'etude') })),
      clues: children(r, '_INDICE').map((c) => ({
        text: text(c, '_TEXT'), reference: text(c, '_REF'), link: text(c, '_LIEN'),
        pro: children(c, '_POUR').map((x) => Number(x.value)), con: children(c, '_CONTRE').map((x) => Number(x.value)),
      })),
      day: val(r, '_DAY') ?? '',
    }))
    .sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state) || b.day.localeCompare(a.day))
}

export function writeEnigma(db: Database, e: Enigma): string {
  const esc = (s: string) => escapeAt(s.trim())
  let node = e.id ? db.roots.find((r) => r.tag === ENIGMA_TAG && r.xref === e.id) : undefined
  if (!node) {
    const max = Math.max(0, ...db.roots.map((x) => Number(/^@ENIG(\d+)@$/.exec(x.xref ?? '')?.[1] ?? 0)))
    node = makeNode(0, ENIGMA_TAG, '', [], `@ENIG${max + 1}@`)
    insertRoot(db, node)
  }
  setSub(node, '_QUEST', esc(e.question))
  setSub(node, '_STATE', e.state)
  setSub(node, '_NOTE', esc(e.note))
  setSub(node, '_DAY', e.day)
  node.children = node.children.filter((c) => !['_INDI', '_HYP', '_INDICE'].includes(c.tag))
  for (const id of e.persons) node.children.push(makeNode(1, '_INDI', id))
  for (const h of e.hypotheses) {
    const x = makeNode(1, '_HYP', String(h.n))
    setSub(x, '_TEXT', esc(h.text))
    setSub(x, '_INDI', h.person)
    setSub(x, '_VERDICT', h.verdict)
    node.children.push(x)
  }
  const known = new Set(e.hypotheses.map((h) => h.n))
  for (const c of e.clues) {
    const x = makeNode(1, '_INDICE')
    setSub(x, '_TEXT', esc(c.text))
    setSub(x, '_REF', esc(c.reference))
    setSub(x, '_LIEN', esc(c.link))
    for (const n of c.pro) if (known.has(n)) x.children.push(makeNode(2, '_POUR', String(n)))
    for (const n of c.con) if (known.has(n)) x.children.push(makeNode(2, '_CONTRE', String(n)))
    node.children.push(x)
  }
  return node.xref!
}

export function deleteEnigma(db: Database, id: string) {
  const node = db.roots.find((r) => r.tag === ENIGMA_TAG && r.xref === id)
  if (node) removeRoot(db, node)
}

/** Personnes du dossier et de ses hypothèses. */
export const personsOf = (db: Database, e: Enigma): Person[] =>
  [...new Set([...e.persons, ...e.hypotheses.flatMap((h) => h.person ?? [])])].flatMap((id) => db.persons.get(id) ?? [])

/** Parents, frères et sœurs, conjoints et enfants. */
export function closeKin(db: Database, p: Person): Person[] {
  const { father, mother } = parentsOf(db, p)
  return [father, mother, ...siblingsOf(db, p), ...unionsOf(db, p).flatMap((u) => [u.spouse, ...u.children])].filter((x): x is Person => !!x)
}

export interface Recurring {
  name: string
  person?: Person
  roles: string[]
  /** actes où la personne est citée */
  acts: string[]
}

/** Ne disent rien de l'entourage : le prêtre et l'officier signent tous les actes de la commune. */
const OFFICIAL = /officiant|pr[êe]tre|eccl[ée]siastique|scellement/

/** Témoins, parrains, amis et voisins cités dans au moins deux actes de la famille proche, hors de cette famille. */
export function recurringWitnesses(db: Database, persons: Person[]): Recurring[] {
  const circle = new Set(persons.flatMap((p) => [p, ...closeKin(db, p)]))
  const found = new Map<string, Recurring & { nodes: Set<GNode> }>()
  const add = (owner: GNode, label: string, id: string | undefined, name: string | undefined, role: string) => {
    const person = id ? db.persons.get(id) : undefined
    if ((person && circle.has(person)) || (!person && !name) || OFFICIAL.test(role)) return
    const shown = person ? fullName(person) : name!
    const key = person?.id ?? normalize(shown).replace(/[^a-z]+/g, ' ').trim()
    let r = found.get(key)
    if (!r) found.set(key, (r = { name: shown, person, roles: [], acts: [], nodes: new Set() }))
    if (r.nodes.has(owner)) return
    r.nodes.add(owner)
    r.acts.push(label)
    if (!r.roles.includes(role)) r.roles.push(role)
  }
  const families = new Set<string>()
  for (const p of circle) {
    for (const e of p.events) for (const w of e.witnesses) add(e.node, `${e.label} de ${fullName(p)}`, w.personId, w.name, w.role)
    for (const a of children(p.node, 'ASSO')) add(a, `Fiche de ${fullName(p)}`, a.pointer, val(a, 'PHRASE'), roleLabel(val(a, 'RELA') ?? val(a, 'ROLE') ?? 'relation'))
    p.fams.forEach((f) => families.add(f))
  }
  for (const id of families) {
    const f = db.families.get(id)
    if (!f) continue
    const couple = [f.husb, f.wife].flatMap((x) => (x ? db.persons.get(x) ?? [] : [])).map(fullName).join(' et ')
    for (const e of f.events) for (const w of e.witnesses) add(e.node, `${e.label} de ${couple}`, w.personId, w.name, w.role)
  }
  return [...found.values()].filter((r) => r.nodes.size > 1).sort((a, b) => b.nodes.size - a.nodes.size)
}
