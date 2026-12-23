// Opérations d'édition sur l'arbre GEDCOM (les nœuds sont modifiés en place,
// le modèle est ensuite reconstruit par buildDatabase).

import { dateToV7 } from './dates'
import { citationTextNodes, joinTexts, MEDI_FR, noteNodes, noteText, splitPlace, type Crop, type Database, type Media, type Sex } from './model'
import { asPointer, child, children, isV7, makeNode, relevel, val, type GNode } from './parse'
import { escapeAt, mimeOfExt, unescapeAt } from './text'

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
    existing.pointer = asPointer(v)
    return
  }
  const node = makeNode(parent.level + 1, tag, v)
  const i = parent.children.findIndex((c) => before.includes(c.tag))
  if (i >= 0) parent.children.splice(i, 0, node)
  else parent.children.push(node)
}

export function nextId(db: Database, prefix: 'I' | 'F' | 'S' | 'N' | 'O'): string {
  return freshXref(db, prefix)
}

// Plusieurs contributeurs préparent leurs fiches en même temps : numéros tirés au hasard, au-delà de ceux qui se suivent
const SCATTER = 1e8
let scattered = false
export const scatterIds = (on: boolean) => void (scattered = on)

/** Premier identifiant libre après les autres (« @I13@ »). */
export function freshXref(db: Database, prefix: string): string {
  const used = new Set(db.roots.map((r) => r.xref))
  if (scattered) {
    for (;;) {
      const id = `@${prefix}${SCATTER + Math.floor(Math.random() * 8 * SCATTER)}@`
      if (!used.has(id)) return id
    }
  }
  let n = 0
  const re = new RegExp(`^@${prefix}(\\d+)@$`)
  for (const id of used) {
    const m = id && re.exec(id)
    if (m && Number(m[1]) < SCATTER) n = Math.max(n, Number(m[1]))
  }
  while (used.has(`@${prefix}${++n}@`));
  return `@${prefix}${n}@`
}

// ——— Notes et citations ———

/**
 * Enregistre la liste des notes. Une note inchangée garde son nœud d'origine — note partagée (SNOTE ou pointeur),
 * texte HTML, traductions — ; seules les notes modifiées ou nouvelles sont réécrites, en texte simple.
 */
export function writeNotes(db: Database, parent: GNode, notes: string[]) {
  const wanted = notes.map((t) => t.trim()).filter(Boolean)
  const record = (id: string) => db.roots.find((r) => r.xref === id && (r.tag === 'NOTE' || r.tag === 'SNOTE'))
  // Les notes sans texte lisible (pointeur vers une note absente…) ne sont pas affichées : elles ne sont pas touchées
  const shown = noteNodes(parent)
    .map((node) => ({ node, text: noteText(node, record, db.v7) }))
    .filter((e) => e.text)
  if (shown.length === wanted.length && shown.every((e, i) => e.text === wanted[i])) return

  const pool = [...shown]
  const next = wanted.map((text) => {
    const i = pool.findIndex((e) => e.text === text)
    return i >= 0 ? pool.splice(i, 1)[0].node : makeNode(parent.level + 1, 'NOTE', escapeAt(text))
  })
  // Les notes reprennent la place de la première d'entre elles (à défaut : avant les sources et les médias)
  const old = new Set(shown.map((e) => e.node))
  let at = shown.length ? parent.children.indexOf(shown[0].node) : parent.children.findIndex((c) => ['SOUR', 'OBJE', 'CHAN'].includes(c.tag))
  parent.children = parent.children.filter((c) => !old.has(c))
  if (at < 0) at = parent.children.length
  parent.children.splice(at, 0, ...next)
}

export interface CitationInput {
  /** citation existante : mise à jour sur place, ses autres sous-balises (documents joints, notes, date de l'acte…) sont conservées */
  node?: GNode
  /** source citée ; vide pour une citation sans enregistrement de source (texte libre, SOUR @VOID@) */
  sourceId: string
  /** intitulé affiché d'une citation sans enregistrement de source */
  label?: string
  page?: string
  text?: string
  quality?: string
}

/** Page, fiabilité et transcription d'une citation ; le reste de la citation n'est pas modifié. */
function updateCitation(db: Database, s: GNode, c: CitationInput) {
  setSub(s, 'PAGE', c.page, ['DATA', 'EVEN', 'QUAY', 'NOTE', 'SNOTE', 'OBJE'])
  setSub(s, 'QUAY', c.quality, ['NOTE', 'SNOTE', 'OBJE'])
  const texts = citationTextNodes(s)
  const text = c.text?.trim() ?? ''
  // Transcription inchangée : laissée telle quelle (plusieurs extraits, texte HTML d'un fichier GEDCOM 7…)
  if (text === (joinTexts(texts, db.v7) ?? '')) return
  let data = child(s, 'DATA')
  s.children = s.children.filter((x) => !texts.includes(x))
  if (data) data.children = data.children.filter((x) => !texts.includes(x))
  if (text) {
    if (!data) {
      data = makeNode(s.level + 1, 'DATA')
      const i = s.children.findIndex((x) => ['EVEN', 'QUAY', 'NOTE', 'SNOTE', 'OBJE'].includes(x.tag))
      s.children.splice(i < 0 ? s.children.length : i, 0, data)
    }
    data.children.push(makeNode(data.level + 1, 'TEXT', escapeAt(text)))
  } else if (data && !data.children.length) removeChild(s, data)
}

/**
 * Enregistre les citations de sources. Les citations existantes (reconnues par leur nœud) sont mises à jour sur place :
 * une citation en texte libre ou sans enregistrement de source est conservée tant qu'elle n'est pas retirée de la liste.
 */
export function writeCitations(db: Database, parent: GNode, list: CitationInput[]) {
  const kept = new Set(list.map((c) => c.node).filter((n): n is GNode => !!n))
  parent.children = parent.children.filter((c) => c.tag !== 'SOUR' || kept.has(c))
  for (const c of list) {
    const existing = c.node && parent.children.includes(c.node) ? c.node : undefined
    if (!existing && !c.sourceId) continue
    const s = existing ?? makeNode(parent.level + 1, 'SOUR', c.sourceId)
    if (c.sourceId && s.pointer !== c.sourceId) {
      s.value = c.sourceId
      s.pointer = c.sourceId
    }
    updateCitation(db, s, c)
    if (existing) continue
    // À la suite des citations déjà présentes, sinon avant les médias
    const last = parent.children.map((x) => x.tag).lastIndexOf('SOUR')
    if (last >= 0) parent.children.splice(last + 1, 0, s)
    else appendChild(parent, s, ['OBJE', 'CHAN'])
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

/**
 * Date d'un événement. En GEDCOM 7 les calendriers s'écrivent sans échappement (« FRENCH_R 3 GERM 11 »)
 * et une date en texte libre devient DATE (vide) > PHRASE, au lieu de la parenthèse des versions précédentes.
 */
function writeDate(db: Database, node: GNode, date: string | undefined) {
  const before = ['PLAC', 'AGE', 'CAUS', 'NOTE', 'SNOTE', 'SOUR', 'OBJE']
  const value = date?.trim() ?? ''
  const phrase = db.v7 ? /^\((.*)\)$/.exec(value)?.[1].trim() : undefined
  let d = child(node, 'DATE')
  if (!phrase) {
    // Une date réelle remplace une ancienne date en texte libre
    if (d && !d.value.trim() && value) d.children = d.children.filter((c) => c.tag !== 'PHRASE')
    setSub(node, 'DATE', db.v7 ? dateToV7(value) : value, before)
    return
  }
  if (!d) {
    d = makeNode(node.level + 1, 'DATE')
    const i = node.children.findIndex((c) => before.includes(c.tag))
    node.children.splice(i < 0 ? node.children.length : i, 0, d)
  }
  d.value = ''
  d.pointer = undefined
  setSub(d, 'PHRASE', phrase)
}

/** Remplit un nœud d'événement ; les sous-balises inconnues (coordonnées, adresse…) sont conservées. */
export function writeEvent(db: Database, node: GNode, input: EventInput) {
  node.tag = input.tag
  const hasDetails = !!(input.date || input.place || input.notes.length || input.citations.length)
  // Pour un événement sans détail, « Y » indique qu'il a bien eu lieu (ex. décès à date inconnue)
  node.value = input.value?.trim() || (['BIRT', 'DEAT', 'MARR', 'BURI', 'CHR', 'BAPM', 'DIV'].includes(input.tag) && !hasDetails ? 'Y' : '')
  setSub(node, 'TYPE', input.tag === 'EVEN' || input.tag === 'FACT' ? input.type : undefined)
  writeDate(db, node, input.date)
  const plac = child(node, 'PLAC')
  if (plac && input.place && plac.value.trim() !== input.place.trim()) {
    // Lieu modifié : les anciennes coordonnées ne sont plus valables
    plac.children = plac.children.filter((c) => c.tag !== 'MAP')
  }
  setSub(node, 'PLAC', input.place, ['AGE', 'CAUS', 'NOTE', 'SNOTE', 'SOUR', 'OBJE'])
  setSub(node, 'CAUS', input.cause, ['NOTE', 'SNOTE', 'SOUR', 'OBJE'])
  writeNotes(db, node, input.notes)
  writeCitations(db, node, input.citations)
}

export function addEvent(db: Database, owner: GNode, input: EventInput): GNode {
  const node = makeNode(owner.level + 1, input.tag)
  writeEvent(db, node, input)
  appendChild(owner, node, owner.tag === 'FAM' ? ['CHIL', 'NOTE', 'SNOTE', 'SOUR', 'OBJE', 'CHAN'] : ['FAMC', 'FAMS', 'NOTE', 'SNOTE', 'SOUR', 'OBJE', 'CHAN'])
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
  if (input.birthDate || input.birthPlace) addEvent(db, indi, { tag: 'BIRT', date: input.birthDate, place: input.birthPlace, notes: [], citations: [] })
  if (input.deathDate || input.deathPlace) addEvent(db, indi, { tag: 'DEAT', date: input.deathDate, place: input.deathPlace, notes: [], citations: [] })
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
  if (existing?.pointer && existing.pointer !== personId) throw new Error(role === 'HUSB' ? 'Cette famille a déjà un père / époux.' : 'Cette famille a déjà une mère / épouse.')
  if (existing && !existing.pointer) {
    // Place tenue par un conjoint sans fiche (HUSB @VOID@, GEDCOM 7) : la personne la prend
    existing.value = personId
    existing.pointer = personId
  } else if (!existing) {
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
/** Famille où la personne est enfant. Un lien vers une famille absente du fichier ne compte pas. */
export function parentFamily(db: Database, childId: string): GNode | undefined {
  for (const c of children(db.roots.find((r) => r.tag === 'INDI' && r.xref === childId), 'FAMC')) {
    const fam = db.roots.find((r) => r.tag === 'FAM' && r.xref === c.pointer)
    if (fam) return fam
  }
  return db.roots.find((r) => r.tag === 'FAM' && r.children.some((c) => c.tag === 'CHIL' && c.pointer === childId))
}

export function addParent(db: Database, childId: string, parentId: string, role?: 'HUSB' | 'WIFE') {
  const r = role ?? roleFor(sexOf(db, parentId))
  let fam = parentFamily(db, childId)
  if (fam && child(fam, r)?.pointer) {
    throw new Error(r === 'HUSB' ? 'Cette personne a déjà un père. Détachez-le d’abord.' : 'Cette personne a déjà une mère. Détachez-la d’abord.')
  }
  if (!fam) {
    fam = createFamily(db)
    linkChild(db, fam, childId)
  }
  linkSpouse(db, fam, parentId, r)
}

/** Place un lieu à la main : coordonnées écrites sous chaque événement qui le cite (PLAC > MAP), ou retirées. */
export function placeByHand(db: Database, key: string, at: [number, number] | undefined): number {
  let count = 0
  const letter = (v: number, plus: string, minus: string) => `${v < 0 ? minus : plus}${Math.abs(v).toFixed(5).replace(/\.?0+$/, '')}`
  for (const r of db.roots) {
    if (r.tag !== 'INDI' && r.tag !== 'FAM') continue
    for (const e of r.children) {
      const plac = child(e, 'PLAC')
      if (!plac || splitPlace(unescapeAt(plac.value, db.v7)).full !== key) continue
      plac.children = plac.children.filter((c) => c.tag !== 'MAP')
      if (at) plac.children.push(makeNode(plac.level + 1, 'MAP', '', [makeNode(plac.level + 2, 'LATI', letter(at[0], 'N', 'S')), makeNode(plac.level + 2, 'LONG', letter(at[1], 'E', 'W'))]))
      count++
    }
  }
  return count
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
  // Seuls les membres ayant une fiche comptent (un « CHIL @VOID@ » de GEDCOM 7 ne désigne personne dans l'arbre)
  const members = fam.children.filter((c) => ['HUSB', 'WIFE', 'CHIL'].includes(c.tag) && c.pointer)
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
  /** extension du fichier (jpg, pdf…) */
  form?: string
  /** type MIME, si le navigateur le connaît */
  mime?: string
  title?: string
  primary?: boolean
  /** type de document (acte de naissance, recensement, photo…) */
  type?: string
}

const mediaRecord = (db: Database, link: GNode) => (link.pointer ? db.roots.find((r) => r.tag === 'OBJE' && r.xref === link.pointer) : undefined)

/**
 * Type de document : OBJE > FILE > FORM > MEDI ; les anciennes variantes (TYPE) sont remplacées.
 * En GEDCOM 7, MEDI est une liste fermée : « Photo » s'écrit MEDI PHOTO, un type libre MEDI OTHER > PHRASE.
 */
function writeMediaType(db: Database, target: GNode, file: GNode | undefined, type: string | undefined) {
  const t = type?.trim() ?? ''
  if (!file) return setSub(target, 'TYPE', t)
  let form = child(file, 'FORM')
  if (!form && t) {
    const ext = file.value.trim().split(/[?#]/)[0].split('.').pop()?.toLowerCase() ?? ''
    form = makeNode(file.level + 1, 'FORM', db.v7 ? mimeOfExt(ext) : ext.length <= 4 ? ext : '')
    file.children.unshift(form)
  }
  if (form) {
    form.children = form.children.filter((c) => c.tag !== 'TYPE')
    const code = db.v7 && t ? Object.keys(MEDI_FR).find((k) => MEDI_FR[k].toLowerCase() === t.toLowerCase()) ?? 'OTHER' : undefined
    setSub(form, 'MEDI', code ?? t)
    const medi = child(form, 'MEDI')
    if (medi) setSub(medi, 'PHRASE', code && MEDI_FR[code].toLowerCase() !== t.toLowerCase() ? t : undefined)
  }
  target.children = target.children.filter((c) => c.tag !== 'TYPE' && c.tag !== '_TYPE')
}

/** Photo principale : _PRIM sur le lien ; « _PRIM N » ne sert qu'à contredire un _PRIM Y porté par l'enregistrement partagé. */
function setPrimary(db: Database, link: GNode, on: boolean) {
  link.children = link.children.filter((c) => c.tag !== '_PRIM')
  const inherited = /^y/i.test(val(mediaRecord(db, link), '_PRIM') ?? '')
  if (on !== inherited) link.children.push(makeNode(link.level + 1, '_PRIM', on ? 'Y' : 'N'))
}

function clearPrimary(db: Database, owner: GNode) {
  for (const o of children(owner, 'OBJE')) setPrimary(db, o, false)
}

/** Chemin local → référence d'URL (GEDCOM 7) : chaque segment est encodé ; une adresse web est gardée telle quelle. */
const fileReference = (path: string) => (/^[a-z][a-z0-9+.-]*:/i.test(path) ? path : path.split('/').map(encodeURIComponent).join('/'))

/**
 * Ajoute un média. Jusqu'en 5.5.1 : OBJE en ligne (OBJE > FILE > FORM / TITL).
 * En GEDCOM 7 : enregistrement OBJE partagé (FORM = type MIME), cité par pointeur.
 */
export function addMedia(db: Database, owner: GNode, input: MediaInput): GNode {
  const l = owner.level + 1
  const title = input.title?.trim()
  let link: GNode
  if (db.v7) {
    const file = makeNode(1, 'FILE', fileReference(input.file), [makeNode(2, 'FORM', input.mime || mimeOfExt(input.form ?? ''))])
    if (title) file.children.push(makeNode(2, 'TITL', title))
    const record = makeNode(0, 'OBJE', '', [file], nextId(db, 'O'))
    writeMediaType(db, record, file, input.type)
    insertRoot(db, record)
    link = makeNode(l, 'OBJE', record.xref!)
  } else {
    const file = makeNode(l + 1, 'FILE', input.file)
    if (input.form) file.children.push(makeNode(l + 2, 'FORM', input.form))
    if (title) file.children.push(makeNode(l + 2, 'TITL', title))
    link = makeNode(l, 'OBJE', '', [file])
    writeMediaType(db, link, file, input.type)
  }
  if (input.primary) {
    clearPrimary(db, owner)
    setPrimary(db, link, true)
  }
  appendChild(owner, link, ['CHAN'])
  return link
}

/** Modifie le titre, le type et le statut « photo principale » d'un média existant ; ce qui n'a pas changé n'est pas réécrit. */
export function writeMedia(db: Database, owner: GNode, media: Media, input: { title?: string; primary?: boolean; type?: string }) {
  const link = media.node
  if (!link) return
  const target = media.record ?? link
  const file = media.fileNode ?? child(target, 'FILE')
  if ((input.type?.trim() ?? '') !== (media.type ?? '')) writeMediaType(db, target, file, input.type)
  if ((input.title?.trim() ?? '') !== (media.title ?? '')) {
    const linkTitle = media.record ? child(link, 'TITL') : undefined
    // GEDCOM 7 : le titre porté par le lien l'emporte ; sinon il est sous FILE (5.5.1, 7.0) ou directement sous OBJE (5.5)
    if (linkTitle && linkTitle.value.trim() === media.title) setSub(link, 'TITL', input.title)
    else if (file && !child(target, 'TITL')) setSub(file, 'TITL', input.title)
    else setSub(target, 'TITL', input.title)
  }
  // Avant GEDCOM 7, chaque visage désigné porte sa propre description du document : elle suit
  if (!media.record && file) {
    const copies = (n: GNode): GNode[] => [...(n !== link && n.tag === 'OBJE' && child(n, FACE)?.value === 'NEW' && child(n, 'FILE')?.value === file.value ? [n] : []), ...n.children.flatMap(copies)]
    for (const copy of db.roots.filter((r) => r.tag === 'INDI').flatMap(copies)) {
      const f = child(copy, 'FILE')
      writeMediaType(db, copy, f, input.type)
      setSub(f && !child(copy, 'TITL') ? f : copy, 'TITL', input.title)
    }
  }
  if (!!input.primary !== !!media.primary) {
    if (input.primary) clearPrimary(db, owner)
    setPrimary(db, link, !!input.primary)
  }
}

/** Retire un média de son propriétaire ; l'enregistrement OBJE partagé est supprimé quand plus rien ne le cite. */
export function removeMedia(db: Database, owner: GNode, obje: GNode) {
  removeChild(owner, obje)
  const record = mediaRecord(db, obje)
  if (!record) return
  const cited = (n: GNode): boolean => (n.tag === 'OBJE' && n.pointer === record.xref) || n.children.some(cited)
  if (!db.roots.some(cited)) removeRoot(db, record)
}

// ——— Qui est sur la photo ———

/** « NEW » : le lien n'existe que pour ce visage ; « Y » : la photo était déjà sur la fiche. */
const FACE = '_FACE'

function writeCrop(db: Database, link: GNode, crop: Crop | undefined, made?: boolean) {
  const how = made ? 'NEW' : child(link, FACE)?.value || 'Y'
  link.children = link.children.filter((c) => !['CROP', '_CROP', FACE].includes(c.tag))
  if (!crop) return
  const l = link.level + 1
  const px = (tag: string, v = 0) => makeNode(l + 1, tag, String(Math.max(1, Math.round(v))))
  link.children.push(makeNode(l, db.v7 ? 'CROP' : '_CROP', '', [px('TOP', crop.top), px('LEFT', crop.left), px('HEIGHT', crop.height), px('WIDTH', crop.width)]), makeNode(l, FACE, how))
}

/** Un cadrage ne vaut que pour le premier fichier d'un OBJE. */
export const canFrame = (m: Media) => !!m.node && (!m.record || !m.fileNode || child(m.record, 'FILE') === m.fileNode)

/**
 * Désigne le visage d'une personne : la photo rejoint sa fiche, cadrée sur ce visage.
 * @param known document de cette photo déjà présent sur la fiche de la personne
 */
export function tagFace(db: Database, personId: string, photo: Media, crop: Crop, known?: Media) {
  if (known?.node) return writeCrop(db, known.node, crop)
  const indi = indiNode(db, personId)
  if (!indi || !photo.node) return
  let link: GNode
  if (photo.record?.xref) link = makeNode(1, 'OBJE', photo.record.xref)
  else {
    // Avant GEDCOM 7, le document est décrit dans le lien : la description est recopiée
    const file = photo.fileNode ?? child(photo.node, 'FILE')
    const kept = photo.node.children.filter((c) => c === file || (c.tag !== 'FILE' && ['TITL', 'FORM', 'TYPE', '_TYPE'].includes(c.tag)))
    link = makeNode(1, 'OBJE', '', kept.map((c) => relevel(structuredClone(c), 2)))
  }
  writeCrop(db, link, crop, true)
  appendChild(indi, link, ['CHAN'])
}

/** La personne n'est pas (ou plus) désignée sur la photo ; un document qui était déjà sur sa fiche y reste. */
export function untagFace(db: Database, personId: string, face: Media) {
  const indi = indiNode(db, personId)
  if (!indi || !face.node) return
  if (child(face.node, FACE)?.value === 'NEW') removeMedia(db, indi, face.node)
  else writeCrop(db, face.node, undefined)
}

// ——— Sources ———

export interface SourceInput {
  title: string
  author?: string
  publication?: string
  text?: string
  /** absent : les notes de la source ne sont pas modifiées */
  notes?: string[]
}

export function writeSource(db: Database, input: SourceInput, id?: string): string {
  let node = id ? db.roots.find((r) => r.tag === 'SOUR' && r.xref === id) : undefined
  if (!node) {
    node = makeNode(0, 'SOUR', '', [], nextId(db, 'S'))
    insertRoot(db, node)
  }
  const after = ['NOTE', 'SNOTE', 'REPO', 'OBJE', 'CHAN']
  // Une source sans TITL est affichée sous son titre abrégé (ABBR) : il n'est pas recopié en titre s'il n'a pas changé
  if (input.title.trim() !== (val(node, 'TITL') ?? val(node, 'ABBR') ?? node.xref)) setSub(node, 'TITL', input.title, ['AUTH', 'PUBL', 'TEXT', ...after])
  setSub(node, 'AUTH', input.author, ['PUBL', 'TEXT', ...after])
  setSub(node, 'PUBL', input.publication, ['TEXT', ...after])
  // Texte inchangé : laissé tel quel (plusieurs TEXT, texte HTML d'un fichier GEDCOM 7…)
  const texts = children(node, 'TEXT')
  const text = input.text?.trim() ?? ''
  if (text !== (joinTexts(texts, db.v7) ?? '')) {
    node.children = node.children.filter((c) => c.tag !== 'TEXT')
    setSub(node, 'TEXT', escapeAt(text), after)
  }
  if (input.notes) writeNotes(db, node, input.notes)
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

/** Prépare l'export : encodage déclaré UTF-8 (sauf en GEDCOM 7, toujours en UTF-8 et sans CHAR), date d'export à jour, TRLR présent. */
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
    if (!isV7(roots)) setSub(head, 'CHAR', 'UTF-8')
    setSub(head, 'DATE', child(fresh, 'DATE')!.value)
  }
  if (!out.some((r) => r.tag === 'TRLR')) out.push(makeNode(0, 'TRLR'))
  return out
}
