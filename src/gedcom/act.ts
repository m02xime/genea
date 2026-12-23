// Saisie d'un acte d'état civil ou d'un registre paroissial : l'événement, les personnes citées et la source,
// enregistrés en une seule modification.

import { addEvent, addParent, addSpouse, createPerson, linkChild, parentFamily, writeEvent, type CitationInput } from './edit'
import { parseDate } from './dates'
import { EVENT_LABELS, fullName, normalize, type Database, type GEvent, type Person, type Sex } from './model'
import { child, makeNode, val, type GNode } from './parse'
import { ALIVE } from './period'
import { escapeAt } from './text'

export type RecordKind = 'naissance' | 'mariage' | 'deces'
export const RECORD_TAG: Record<RecordKind, string> = { naissance: 'BIRT', mariage: 'MARR', deces: 'DEAT' }

/** Rôles proposés pour les personnes citées, avec leur code GEDCOM 7. */
export const WITNESS_ROLES: Record<string, string> = { témoin: 'WITN', parrain: 'GODP', marraine: 'GODP', ami: 'FRIEND', voisin: 'NGHBR', déclarant: 'OTHER', officiant: 'OFFICIATOR' }

export interface WitnessInput {
  /** relation déjà écrite, laissée telle quelle si rien n'a changé */
  node?: GNode
  personId?: string
  name: string
  role: string
}

/** Écrit la liste des témoins d'un événement ; ceux qui n'ont pas changé gardent leur nœud. */
export function writeWitnesses(db: Database, event: GNode, list: WitnessInput[]) {
  const kept = new Set(list.map((w) => w.node).filter(Boolean))
  // Une relation illisible (sans personne ni nom) n'est pas affichée : elle n'est pas touchée
  const shown = (c: GNode) => (c.tag === 'ASSO' && (!!c.pointer || !!val(c, 'PHRASE') || (!!c.value.trim() && c.value.trim() !== '@VOID@'))) || (c.tag === '_WITN' && (!!c.pointer || !!c.value.trim()))
  event.children = event.children.filter((c) => !shown(c) || kept.has(c))
  for (const w of list) {
    if (w.node || (!w.personId && !w.name.trim())) continue
    const l = event.level + 1
    let node: GNode
    if (db.v7) {
      const code = WITNESS_ROLES[w.role] ?? 'OTHER'
      // Parrain et marraine partagent un code ; un rôle libre s'écrit OTHER avec sa précision
      const role = makeNode(l + 1, 'ROLE', code, code === 'OTHER' || code === 'GODP' ? [makeNode(l + 2, 'PHRASE', w.role)] : [])
      node = makeNode(l, 'ASSO', w.personId ?? '@VOID@', [...(w.personId ? [] : [makeNode(l + 1, 'PHRASE', escapeAt(w.name.trim()))]), role])
    } else node = makeNode(l, w.personId ? 'ASSO' : '_WITN', w.personId ?? escapeAt(w.name.trim()), [makeNode(l + 1, 'RELA', w.role)])
    event.children.push(node)
  }
}

export type Life = '' | 'vivant' | 'decede'

export interface CitedPerson {
  /** fiche existante ; sinon elle est créée si un nom est donné */
  id?: string
  given: string
  surname: string
  sex: Sex
  /** ce que l'acte dit de cette personne */
  life: Life
}
export interface Subject extends CitedPerson {
  father: CitedPerson
  mother: CitedPerson
}

export interface RecordInput {
  kind: RecordKind
  /** une personne, ou les deux époux */
  subjects: Subject[]
  /** date GEDCOM */
  date: string
  place: string
  /** la date et le lieu de l'acte remplacent ceux de l'arbre quand ils diffèrent */
  prefer: boolean
  citations: CitationInput[]
  notes: string[]
  witnesses: WitnessInput[]
}

const isKnown = (c: CitedPerson) => !!(c.id || c.given.trim() || c.surname.trim())
const indi = (db: Database, id: string) => db.roots.find((r) => r.tag === 'INDI' && r.xref === id)
const isPlain = (date: string) => !!date && !/^(ABT|BEF|AFT|BET|FROM|TO|EST|CAL|INT)\b|^\(/i.test(date)

export interface Difference {
  field: 'date' | 'lieu'
  tree: string
  act: string
}

/** Ce que l'arbre dit autrement que l'acte. */
export function differences(event: GEvent | undefined, date: string, place: string): Difference[] {
  const out: Difference[] = []
  const d = parseDate(date)
  // « 1758 » puis « 14 mars 1758 » : l'acte précise, il ne contredit pas
  const refines = !!event?.date && !!d && ` ${d.text}`.endsWith(` ${event.date.text}`)
  if (event?.date && d && !refines) out.push({ field: 'date', tree: event.date.text, act: d.text })
  const same = (a: string, b: string) => a.replace(/[\s,]+/g, ' ').trim().toLowerCase() === b.replace(/[\s,]+/g, ' ').trim().toLowerCase()
  if (event?.place && place.trim() && !same(event.place, place)) out.push({ field: 'lieu', tree: event.place.replace(/[,\s]+$/, ''), act: place.replace(/[,\s]+$/, '') })
  return out
}

/** Événement de l'arbre que cet acte décrit. */
export function eventOf(kind: RecordKind, subject: Person | undefined, familyId: string | undefined, db: Database): GEvent | undefined {
  if (kind === 'mariage') return familyId ? db.families.get(familyId)?.marriage : undefined
  return subject?.events.find((e) => e.tag === RECORD_TAG[kind])
}

const LABELS: Record<RecordKind, string> = { naissance: 'l’acte de naissance', mariage: 'l’acte de mariage', deces: 'l’acte de décès' }

/** Renvoie l'événement écrit, à qui rattacher les images, et les personnes de l'acte. */
export function saveRecord(db: Database, input: RecordInput): { event: GNode; ids: string[] } {
  const [first, second] = input.subjects
  if (!isKnown(first)) throw new Error('Choisissez la personne de l’acte.')
  const names = new Map<string, string>()
  const made = new Map<CitedPerson, string>()
  const idOf = (c: CitedPerson) => {
    const known = c.id ? db.persons.get(c.id) : undefined
    const id = known?.id ?? createPerson(db, { given: c.given, surname: c.surname, sex: c.sex })
    made.set(c, id)
    names.set(id, known ? fullName(known) : `${c.given} ${c.surname}`.trim())
    return id
  }
  const ids = input.subjects.map((s) => (isKnown(s) ? idOf(s) : undefined))
  const personId = ids[0]!
  if (ids[0] === ids[1]) throw new Error('Les deux époux sont la même personne.')

  // ——— L'événement ———
  const tag = RECORD_TAG[input.kind]
  let owner: GNode
  if (input.kind === 'mariage') {
    if (!second || !ids[1]) throw new Error('Indiquez les deux époux.')
    const couple = db.roots.find((r) => r.tag === 'FAM' && [ids[0], ids[1]].every((id) => r.children.some((c) => (c.tag === 'HUSB' || c.tag === 'WIFE') && c.pointer === id)))
    const created = couple ? undefined : addSpouse(db, ids[0]!, ids[1]!)
    owner = couple ?? db.roots.find((r) => r.xref === created)!
  } else owner = indi(db, personId)!
  const model = [...db.persons.values(), ...db.families.values()].find((x) => x.node === owner)
  const old = model?.events.find((e) => e.tag === tag)
  const diff = differences(old, input.date, input.place)
  const differs = (f: Difference['field']) => diff.some((d) => d.field === f)
  const keepDate = !input.date || (differs('date') && !input.prefer)
  const keepPlace = !input.place.trim() || (differs('lieu') && !input.prefer)
  // La version écartée n'est pas perdue : elle reste en note
  const lost = diff.map((d) => (input.prefer ? `Avant la lecture de l’acte, ${d.field} noté${d.field === 'date' ? 'e' : ''} : ${d.tree}` : `D’après l’acte, ${d.field} : ${d.act}`))
  const event = {
    tag,
    type: old?.type,
    value: old?.value,
    date: keepDate ? child(old?.node, 'DATE')?.value ?? '' : input.date,
    place: keepPlace ? old?.place ?? '' : input.place,
    cause: old?.cause,
    notes: [...(old?.notes ?? []), ...[...input.notes, ...lost].filter((n) => n.trim() && !old?.notes.includes(n))],
    citations: [...(old?.citations ?? []).map((c) => ({ node: c.node, sourceId: c.sourceId ?? '', page: c.page, text: c.text, quality: c.quality })), ...input.citations],
  }
  let node = old?.node
  if (node) {
    // Une date en texte libre (GEDCOM 7 : DATE vide > PHRASE) est laissée telle quelle si elle ne change pas
    const free = keepDate ? child(node, 'DATE') : undefined
    const before = free && structuredClone(free)
    writeEvent(db, node, event)
    if (before) {
      const now = child(node, 'DATE')
      if (now) Object.assign(now, before)
      else node.children.unshift(before)
    }
  } else node = addEvent(db, owner, event)
  writeWitnesses(db, node, [...(old?.witnesses ?? []).map((w) => ({ ...w, name: w.name ?? '' })), ...input.witnesses])

  // ——— Les parents ———
  input.subjects.forEach((s, i) => {
    const id = ids[i]
    if (!id) return
    const parents = [s.father, s.mother].map((c) => (isKnown(c) ? { c, id: idOf(c) } : undefined))
    const roles = ['HUSB', 'WIFE'] as const
    const fam = parentFamily(db, id)
    const [f, m] = parents
    if (!fam && f && m) {
      // Le couple existe déjà dans l'arbre : l'enfant le rejoint
      const couple = db.roots.find((r) => r.tag === 'FAM' && child(r, 'HUSB')?.pointer === f.id && child(r, 'WIFE')?.pointer === m.id)
      if (couple) return linkChild(db, couple, id)
    }
    parents.forEach((x, k) => {
      if (!x) return
      const current = child(parentFamily(db, id), roles[k])?.pointer
      if (current !== x.id) addParent(db, id, x.id, roles[k])
    })
  })

  // ——— Vivant ou décédé ce jour-là ———
  const when = parseDate(input.date)?.text
  const about = ids.filter((x): x is string => !!x).map((x) => names.get(x)).join(' et ')
  const said = `dans ${LABELS[input.kind]} de ${about}${when ? ` (${when})` : ''}`
  const cited = input.subjects.flatMap((s) => [s.father, s.mother])
  for (const c of cited) {
    if (!c.life || !isKnown(c)) continue
    const id = made.get(c)
    const target = id ? indi(db, id) : undefined
    if (!target) continue
    const dead = child(target, 'DEAT')
    if (c.life === 'decede') {
      // Un décès déjà noté en dit plus ; sans source ici, pour que l'acte de décès reste à chercher
      if (!dead) addEvent(db, target, { tag: 'DEAT', date: isPlain(input.date) ? `BEF ${input.date}` : undefined, notes: [`Dit décédé ${said}`], citations: [] })
    } else if (isPlain(input.date) && !parseDate(child(dead, 'DATE')?.value)?.year)
      addEvent(db, target, { tag: 'EVEN', type: ALIVE, date: input.date, notes: [`Cité vivant ${said}`], citations: [] })
  }
  return { event: node, ids: ids.filter((x): x is string => !!x) }
}

/** Fiches du même nom et du même premier prénom, nées à peu près la même année si elle est connue des deux côtés. */
export function namesakes(db: Database, given: string, surname: string, year?: number): Person[] {
  const first = (s: string) => normalize(s).split(/[\s,-]+/)[0]
  const [g, s] = [first(given), normalize(surname).trim()]
  if (!g || !s) return []
  return db.personList
    .filter((p) => normalize(p.surname).trim() === s && first(p.given) === g && (year === undefined || p.birthYear === undefined || Math.abs(p.birthYear - year) <= 3))
}

/** Libellé de l'historique. */
export const recordLabel = (kind: RecordKind) => `Acte saisi : ${EVENT_LABELS[RECORD_TAG[kind]].toLowerCase()}`
