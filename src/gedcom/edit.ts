// Opérations d'édition sur l'arbre GEDCOM (les nœuds sont modifiés en place,
// le modèle est ensuite reconstruit par buildDatabase).

import type { Database, Sex } from './model'
import { child, children, makeNode, type GNode } from './parse'

// ——— Outils génériques ———

export function insertRoot(db: Database, node: GNode) {
  const trlr = db.roots.findIndex((r) => r.tag === 'TRLR')
  if (trlr >= 0) db.roots.splice(trlr, 0, node)
  else db.roots.push(node)
}

export function removeRoot(db: Database, node: GNode) {
  const i = db.roots.indexOf(node)
  if (i >= 0) db.roots.splice(i, 1)
}

export function removeChild(parent: GNode, node: GNode) {
  const i = parent.children.indexOf(node)
  if (i >= 0) parent.children.splice(i, 1)
}

/** Insère un enfant avant la première balise de fin (CHAN…) ou à la fin. */
function appendChild(parent: GNode, node: GNode, before: string[] = ['CHAN']) {
  const i = parent.children.findIndex((c) => before.includes(c.tag))
  if (i >= 0) parent.children.splice(i, 0, node)
  else parent.children.push(node)
}

/** Définit (ou supprime si vide) la première sous-balise `tag`. */
export function setSub(parent: GNode, tag: string, value: string | undefined, before: string[] = []) {
  const v = value?.trim() ?? ''
  const existing = child(parent, tag)
  if (!v) {
    if (existing) removeChild(parent, existing)
    return
  }
  if (existing) {
    existing.value = v
    existing.pointer = /^@[^@#][^@]*@$/.test(v) ? v : undefined
    return
  }
  const node = makeNode(parent.level + 1, tag, v)
  const i = parent.children.findIndex((c) => before.includes(c.tag))
  if (i >= 0) parent.children.splice(i, 0, node)
  else parent.children.push(node)
}

export function nextId(db: Database, prefix: 'I' | 'F' | 'S' | 'N'): string {
  let max = 0
  const re = new RegExp(`^@${prefix}(\\d+)@$`)
  for (const r of db.roots) {
    const m = r.xref && re.exec(r.xref)
    if (m) max = Math.max(max, Number(m[1]))
  }
  return `@${prefix}${max + 1}@`
}

// ——— Notes et citations ———

export function writeNotes(parent: GNode, notes: string[]) {
  for (const n of children(parent, 'NOTE')) removeChild(parent, n)
  for (const text of notes.map((t) => t.trim()).filter(Boolean)) appendChild(parent, makeNode(parent.level + 1, 'NOTE', text), ['SOUR', 'OBJE', 'CHAN'])
}

export interface CitationInput {
  sourceId: string
  page?: string
  text?: string
  quality?: string
}

export function writeCitations(parent: GNode, list: CitationInput[]) {
  for (const s of children(parent, 'SOUR')) removeChild(parent, s)
  for (const c of list) {
    if (!c.sourceId) continue
    const s = makeNode(parent.level + 1, 'SOUR', c.sourceId)
    if (c.page?.trim()) s.children.push(makeNode(s.level + 1, 'PAGE', c.page.trim()))
    if (c.quality) s.children.push(makeNode(s.level + 1, 'QUAY', c.quality))
    if (c.text?.trim()) s.children.push(makeNode(s.level + 1, 'DATA', '', [makeNode(s.level + 2, 'TEXT', c.text.trim())]))
    appendChild(parent, s, ['OBJE', 'CHAN'])
  }
}

// ——— Événements ———

export interface EventInput {
  tag: string
  type?: string
  value?: string
  date?: string
  place?: string
  cause?: string
  notes: string[]
  citations: CitationInput[]
}

/** Remplit un nœud d'événement ; les sous-balises inconnues (coordonnées, adresse…) sont conservées. */
export function writeEvent(node: GNode, input: EventInput) {
  node.tag = input.tag
  const hasDetails = !!(input.date || input.place || input.notes.length || input.citations.length)
  // Pour un événement sans détail, « Y » indique qu'il a bien eu lieu (ex. décès à date inconnue)
  node.value = input.value?.trim() || (['BIRT', 'DEAT', 'MARR', 'BURI', 'CHR', 'BAPM', 'DIV'].includes(input.tag) && !hasDetails ? 'Y' : '')
  setSub(node, 'TYPE', input.tag === 'EVEN' || input.tag === 'FACT' ? input.type : undefined)
  setSub(node, 'DATE', input.date, ['PLAC', 'AGE', 'CAUS', 'NOTE', 'SOUR', 'OBJE'])
  const plac = child(node, 'PLAC')
  if (plac && input.place && plac.value.trim() !== input.place.trim()) {
    // Lieu modifié : les anciennes coordonnées ne sont plus valables
    plac.children = plac.children.filter((c) => c.tag !== 'MAP')
  }
  setSub(node, 'PLAC', input.place, ['AGE', 'CAUS', 'NOTE', 'SOUR', 'OBJE'])
  setSub(node, 'CAUS', input.cause, ['NOTE', 'SOUR', 'OBJE'])
  writeNotes(node, input.notes)
  writeCitations(node, input.citations)
}

export function addEvent(owner: GNode, input: EventInput): GNode {
  const node = makeNode(owner.level + 1, input.tag)
  writeEvent(node, input)
  appendChild(owner, node, owner.tag === 'FAM' ? ['CHIL', 'NOTE', 'SOUR', 'OBJE', 'CHAN'] : ['FAMC', 'FAMS', 'NOTE', 'SOUR', 'OBJE', 'CHAN'])
  return node
}

// ——— Individus ———

export interface IdentityInput {
  given: string
  surname: string
  nickname?: string
  sex: Sex
}

export function writeIdentity(indi: GNode, input: IdentityInput) {
  const given = input.given.trim().replace(/\s+/g, ' ')
  const surname = input.surname.trim().replace(/\s+/g, ' ')
  let name = child(indi, 'NAME')
  if (!name) {
    name = makeNode(1, 'NAME')
    indi.children.unshift(name)
  }
  name.value = `${given} /${surname}/`.trim()
  setSub(name, 'GIVN', given, ['SURN', 'NICK'])
  setSub(name, 'SURN', surname, ['NICK'])
  setSub(name, 'NICK', input.nickname)
  const sex = input.sex === 'U' ? 'U' : input.sex
  const sexNode = child(indi, 'SEX')
  if (sexNode) sexNode.value = sex
  else indi.children.splice(indi.children.indexOf(name) + 1, 0, makeNode(1, 'SEX', sex))
}

export interface NewPersonInput extends IdentityInput {
  birthDate?: string
  birthPlace?: string
  deathDate?: string
  deathPlace?: string
}

export function createPerson(db: Database, input: NewPersonInput): string {
  const id = nextId(db, 'I')
  const indi = makeNode(0, 'INDI', '', [], id)
  writeIdentity(indi, input)
  if (input.birthDate || input.birthPlace) addEvent(indi, { tag: 'BIRT', date: input.birthDate, place: input.birthPlace, notes: [], citations: [] })
  if (input.deathDate || input.deathPlace) addEvent(indi, { tag: 'DEAT', date: input.deathDate, place: input.deathPlace, notes: [], citations: [] })
  insertRoot(db, indi)
  return id
}

// ——— Familles ———

const indiNode = (db: Database, id: string) => db.roots.find((r) => r.tag === 'INDI' && r.xref === id)
const famNode = (db: Database, id: string) => db.roots.find((r) => r.tag === 'FAM' && r.xref === id)

function addPointer(parent: GNode, tag: string, id: string, before: string[]) {
  if (children(parent, tag).some((c) => c.pointer === id)) return
  appendChild(parent, makeNode(parent.level + 1, tag, id), before)
}

function removePointers(parent: GNode, tag: string, id: string) {
  parent.children = parent.children.filter((c) => !(c.tag === tag && c.pointer === id))
}

export function createFamily(db: Database): GNode {
  const fam = makeNode(0, 'FAM', '', [], nextId(db, 'F'))
  insertRoot(db, fam)
  return fam
}

export function linkSpouse(db: Database, fam: GNode, personId: string, role: 'HUSB' | 'WIFE') {
  const existing = child(fam, role)
  if (existing && existing.pointer !== personId) throw new Error(role === 'HUSB' ? 'Cette famille a déjà un père / époux.' : 'Cette famille a déjà une mère / épouse.')
  if (!existing) {
    const node = makeNode(1, role, personId)
    // HUSB puis WIFE en tête de famille
    const idx = role === 'HUSB' ? 0 : fam.children.findIndex((c) => c.tag !== 'HUSB')
    fam.children.splice(idx < 0 ? fam.children.length : idx, 0, node)
  }
  const indi = indiNode(db, personId)
  if (indi) addPointer(indi, 'FAMS', fam.xref!, ['NOTE', 'SOUR', 'OBJE', 'CHAN'])
}

export function linkChild(db: Database, fam: GNode, childId: string) {
  addPointer(fam, 'CHIL', childId, ['NOTE', 'SOUR', 'OBJE', 'CHAN'])
  const indi = indiNode(db, childId)
  if (indi) addPointer(indi, 'FAMC', fam.xref!, ['FAMS', 'NOTE', 'SOUR', 'OBJE', 'CHAN'])
}

const roleFor = (sex: Sex, other?: Sex): 'HUSB' | 'WIFE' => (sex === 'F' || (sex === 'U' && other === 'M') ? 'WIFE' : 'HUSB')

function sexOf(db: Database, id: string): Sex {
  const v = child(indiNode(db, id), 'SEX')?.value.trim().toUpperCase()
  return v === 'M' || v === 'F' ? v : 'U'
}

/** Ajoute un parent ; réutilise la famille d'origine de l'enfant si la place est libre. */
export function addParent(db: Database, childId: string, parentId: string, role?: 'HUSB' | 'WIFE') {
  const r = role ?? roleFor(sexOf(db, parentId))
  const indi = indiNode(db, childId)
  const famId = children(indi, 'FAMC')[0]?.pointer ?? [...db.families.values()].find((f) => f.children.includes(childId))?.id
  let fam = famId ? famNode(db, famId) : undefined
  if (fam && child(fam, r)) {
    throw new Error(r === 'HUSB' ? 'Cette personne a déjà un père. Détachez-le d’abord.' : 'Cette personne a déjà une mère. Détachez-la d’abord.')
  }
  if (!fam) {
    fam = createFamily(db)
    linkChild(db, fam, childId)
  }
  linkSpouse(db, fam, parentId, r)
}

export function addSpouse(db: Database, personId: string, spouseId: string): string {
  const fam = createFamily(db)
  const a = sexOf(db, personId), b = sexOf(db, spouseId)
  const ra = roleFor(a, b)
  linkSpouse(db, fam, personId, ra)
  linkSpouse(db, fam, spouseId, ra === 'HUSB' ? 'WIFE' : 'HUSB')
  return fam.xref!
}

/** Ajoute un enfant à une union existante, ou à une nouvelle famille monoparentale. */
export function addChild(db: Database, parentId: string, childId: string, familyId?: string) {
  let fam = familyId ? famNode(db, familyId) : undefined
  if (!fam) {
    fam = createFamily(db)
    linkSpouse(db, fam, parentId, roleFor(sexOf(db, parentId)))
  }
  linkChild(db, fam, childId)
}

export function addSibling(db: Database, personId: string, siblingId: string) {
  const indi = indiNode(db, personId)
  const famId = children(indi, 'FAMC')[0]?.pointer
  let fam = famId ? famNode(db, famId) : undefined
  if (!fam) {
    fam = createFamily(db)
    linkChild(db, fam, personId)
  }
  linkChild(db, fam, siblingId)
}

/** Supprime une famille devenue vide (au plus un membre et aucun événement). */
function cleanupFamily(db: Database, fam: GNode) {
  const members = fam.children.filter((c) => ['HUSB', 'WIFE', 'CHIL'].includes(c.tag))
  const meaningful = fam.children.some((c) => !['HUSB', 'WIFE', 'CHIL', 'CHAN', '_UID', 'RIN'].includes(c.tag))
  if (members.length > 1 || meaningful) return
  for (const m of members) {
    const indi = indiNode(db, m.pointer!)
    if (indi) indi.children = indi.children.filter((c) => !((c.tag === 'FAMS' || c.tag === 'FAMC') && c.pointer === fam.xref))
  }
  removeRoot(db, fam)
}

export function unlinkChild(db: Database, familyId: string, childId: string) {
  const fam = famNode(db, familyId)
  if (!fam) return
  removePointers(fam, 'CHIL', childId)
  const indi = indiNode(db, childId)
  if (indi) removePointers(indi, 'FAMC', familyId)
  cleanupFamily(db, fam)
}

export function unlinkSpouse(db: Database, familyId: string, personId: string) {
  const fam = famNode(db, familyId)
  if (!fam) return
  removePointers(fam, 'HUSB', personId)
  removePointers(fam, 'WIFE', personId)
  const indi = indiNode(db, personId)
  if (indi) removePointers(indi, 'FAMS', familyId)
  cleanupFamily(db, fam)
}

export function deletePerson(db: Database, id: string) {
  const indi = indiNode(db, id)
  if (!indi) return
  const fams = db.roots.filter((r) => r.tag === 'FAM' && r.children.some((c) => c.pointer === id))
  for (const fam of fams) {
    fam.children = fam.children.filter((c) => !(['HUSB', 'WIFE', 'CHIL'].includes(c.tag) && c.pointer === id))
    cleanupFamily(db, fam)
  }
  removeRoot(db, indi)
}

// ——— Médias ———

export interface MediaInput {
  file: string
  form?: string
  title?: string
  primary?: boolean
  /** type de document (acte de naissance, recensement, photo…) */
  type?: string
}

/** Type de document en 5.5.1 : OBJE > FILE > FORM > MEDI. Les anciennes variantes (TYPE) sont remplacées. */
function writeMediaType(target: GNode, type: string | undefined) {
  const file = child(target, 'FILE')
  if (!file) return setSub(target, 'TYPE', type)
  let form = child(file, 'FORM')
  if (!form && type?.trim()) {
    const ext = file.value.trim().split(/[?#]/)[0].split('.').pop()?.toLowerCase() ?? ''
    form = makeNode(file.level + 1, 'FORM', ext.length <= 4 ? ext : '')
    file.children.unshift(form)
  }
  if (form) {
    form.children = form.children.filter((c) => c.tag !== 'TYPE')
    setSub(form, 'MEDI', type)
  }
  target.children = target.children.filter((c) => c.tag !== 'TYPE' && c.tag !== '_TYPE')
}

function clearPrimary(owner: GNode) {
  for (const o of children(owner, 'OBJE')) o.children = o.children.filter((c) => c.tag !== '_PRIM')
}

/** Ajoute un média (structure GEDCOM 5.5.1 : OBJE > FILE > FORM / TITL). */
export function addMedia(owner: GNode, input: MediaInput): GNode {
  const l = owner.level + 1
  const file = makeNode(l + 1, 'FILE', input.file)
  if (input.form) file.children.push(makeNode(l + 2, 'FORM', input.form))
  if (input.title?.trim()) file.children.push(makeNode(l + 2, 'TITL', input.title.trim()))
  const obje = makeNode(l, 'OBJE', '', [file])
  writeMediaType(obje, input.type)
  if (input.primary) {
    clearPrimary(owner)
    obje.children.push(makeNode(l + 1, '_PRIM', 'Y'))
  }
  appendChild(owner, obje, ['CHAN'])
  return obje
}

/** Modifie le titre, le type et le statut « photo principale » d'un média existant. */
export function writeMedia(owner: GNode, obje: GNode, record: GNode | undefined, input: { title?: string; primary?: boolean; type?: string }) {
  const target = record ?? obje
  writeMediaType(target, input.type)
  const file = child(target, 'FILE')
  // Le titre peut être sous FILE (5.5.1) ou directement sous OBJE (5.5) : on garde l'emplacement existant
  if (file && !child(target, 'TITL')) setSub(file, 'TITL', input.title)
  else setSub(target, 'TITL', input.title)
  if (input.primary) clearPrimary(owner)
  obje.children = obje.children.filter((c) => c.tag !== '_PRIM')
  if (input.primary) obje.children.push(makeNode(obje.level + 1, '_PRIM', 'Y'))
}

export function removeMedia(owner: GNode, obje: GNode) {
  removeChild(owner, obje)
}

// ——— Sources ———

export interface SourceInput {
  title: string
  author?: string
  publication?: string
  text?: string
  note?: string
}

export function writeSource(db: Database, input: SourceInput, id?: string): string {
  let node = id ? db.roots.find((r) => r.tag === 'SOUR' && r.xref === id) : undefined
  if (!node) {
    node = makeNode(0, 'SOUR', '', [], nextId(db, 'S'))
    insertRoot(db, node)
  }
  setSub(node, 'TITL', input.title, ['AUTH', 'PUBL', 'TEXT', 'NOTE', 'REPO', 'CHAN'])
  setSub(node, 'AUTH', input.author, ['PUBL', 'TEXT', 'NOTE', 'REPO', 'CHAN'])
  setSub(node, 'PUBL', input.publication, ['TEXT', 'NOTE', 'REPO', 'CHAN'])
  setSub(node, 'TEXT', input.text, ['NOTE', 'REPO', 'CHAN'])
  writeNotes(node, input.note ? [input.note] : [])
  return node.xref!
}

/** Supprime la source et toutes ses citations. */
export function deleteSource(db: Database, id: string) {
  const strip = (n: GNode) => {
    n.children = n.children.filter((c) => !(c.tag === 'SOUR' && c.pointer === id))
    n.children.forEach(strip)
  }
  db.roots.forEach(strip)
  const node = db.roots.find((r) => r.tag === 'SOUR' && r.xref === id)
  if (node) removeRoot(db, node)
}

/** En-tête minimal pour un nouvel arbre ou pour l'export. */
export function freshHeader(): GNode {
  const now = new Date()
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
  return makeNode(0, 'HEAD', '', [
    makeNode(1, 'SOUR', 'GENEA', [makeNode(2, 'NAME', 'Généa'), makeNode(2, 'VERS', '1.0')]),
    makeNode(1, 'DATE', `${now.getDate()} ${months[now.getMonth()]} ${now.getFullYear()}`),
    makeNode(1, 'GEDC', '', [makeNode(2, 'VERS', '5.5.1'), makeNode(2, 'FORM', 'LINEAGE-LINKED')]),
    makeNode(1, 'CHAR', 'UTF-8'),
  ])
}

/** Prépare l'export : encodage déclaré UTF-8, date d'export à jour, TRLR présent. */
export function prepareExport(roots: GNode[]): GNode[] {
  const out = [...roots]
  let head = out.find((r) => r.tag === 'HEAD')
  if (!head) {
    head = freshHeader()
    out.unshift(head)
  } else {
    head = structuredClone(head)
    out[out.findIndex((r) => r.tag === 'HEAD')] = head
    const fresh = freshHeader()
    setSub(head, 'CHAR', 'UTF-8')
    setSub(head, 'DATE', child(fresh, 'DATE')!.value)
  }
  if (!out.some((r) => r.tag === 'TRLR')) out.push(makeNode(0, 'TRLR'))
  return out
}
