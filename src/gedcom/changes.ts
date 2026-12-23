// Différences entre deux versions d'un arbre, fiche par fiche, et leur report sur une troisième :
// c'est ce qu'un contributeur propose, et ce que le propriétaire relit puis accepte.

import { parseDate } from './dates'
import { EVENT_LABELS, fullName, splitPlace, type Database } from './model'
import { asPointer, isV7, parseLines, serialize, type GNode } from './parse'
import { unescapeAt } from './text'

export interface Change {
  /** identifiant de l'enregistrement (« @I12@ ») */
  key: string
  /** texte GEDCOM de l'enregistrement ; null s'il n'existe pas (ajout), ou plus (suppression) */
  before: string | null
  after: string | null
}

// L'en-tête décrit le fichier, pas la famille : il n'est jamais proposé
const OUTSIDE = new Set(['HEAD', 'TRLR', 'SUBM', 'SUBN'])

const textOf = (n: GNode) => serialize(n, [], true).join('\n')
const parseOne = (text: string): GNode => parseLines(text)[0]

function records(roots: GNode[]): Map<string, GNode> {
  const out = new Map<string, GNode>()
  for (const r of roots) if (r.xref && !OUTSIDE.has(r.tag)) out.set(r.xref, r)
  return out
}

export function diffRoots(before: GNode[], after: GNode[]): Change[] {
  const a = records(before), b = records(after)
  const out: Change[] = []
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(key), y = b.get(key)
    const from = x ? textOf(x) : null, to = y ? textOf(y) : null
    if (from !== to) out.push({ key, before: from, after: to })
  }
  return out
}

/** Ne garde que des changements bien formés : la proposition vient d'un autre compte. */
export function readChanges(raw: unknown): Change[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const ok = (key: string, t: unknown): t is string | null => {
    if (t === null) return true
    if (typeof t !== 'string') return false
    const nodes = parseLines(t)
    return nodes.length === 1 && nodes[0].xref === key && !OUTSIDE.has(nodes[0].tag)
  }
  return raw.filter((c): c is Change => {
    if (!c || typeof c.key !== 'string' || !asPointer(c.key) || seen.has(c.key)) return false
    seen.add(c.key)
    return ok(c.key, c.before) && ok(c.key, c.after)
  })
}

/** Lignes de premier niveau propres à l'une des deux versions, dans l'ordre (les doublons comptent). */
function childDiff(before: GNode | undefined, after: GNode | undefined): { gone: GNode[]; added: GNode[] } {
  const count = new Map<string, number>()
  for (const c of before?.children ?? []) count.set(textOf(c), (count.get(textOf(c)) ?? 0) + 1)
  const added = (after?.children ?? []).filter((c) => {
    const n = count.get(textOf(c)) ?? 0
    if (n) count.set(textOf(c), n - 1)
    return !n
  })
  const gone = (before?.children ?? []).filter((c) => {
    const n = count.get(textOf(c)) ?? 0
    if (n) count.set(textOf(c), n - 1)
    return n > 0
  })
  return { gone, added }
}

// Plusieurs lignes de même balise vont ensemble (enfants d'un couple, notes…) : l'une ne remplace pas l'autre
const LISTS = new Set(['CHIL', 'FAMS', 'FAMC', 'ASSO', 'NOTE', 'SNOTE', 'SOUR', 'OBJE'])

/** Reporte sur `current` ce qui a changé de `before` à `after`. `clash` : les mêmes lignes ont aussi été changées de l'autre côté. */
function mergeRecord(before: GNode, current: GNode, after: GNode): { node: GNode; clash: boolean } {
  const { gone, added } = childDiff(before, after)
  const theirs = childDiff(before, current).added
  const kids = [...current.children]
  const drop = (n: GNode) => {
    const i = kids.findIndex((k) => textOf(k) === textOf(n))
    if (i >= 0) kids.splice(i, 1)
    return i
  }
  let clash = before.value !== current.value && after.value !== before.value && after.value !== current.value
  for (const g of gone) {
    const at = drop(g)
    const next = added.findIndex((a) => a.tag === g.tag)
    if (at < 0) {
      // Déjà changée de l'autre côté : la version proposée prend sa place, à moins qu'elle ne dise la même chose
      const alone = !LISTS.has(g.tag) && before.children.filter((k) => k.tag === g.tag).length === 1
      const other = alone ? theirs.findIndex((t) => t.tag === g.tag) : -1
      if (other < 0) {
        if (next >= 0) clash = true
        continue
      }
      const [t] = theirs.splice(other, 1)
      if (next >= 0 && textOf(added[next]) === textOf(t)) {
        added.splice(next, 1)
        continue
      }
      clash = true
      const i = drop(t)
      if (next >= 0) kids.splice(Math.max(i, 0), 0, ...added.splice(next, 1))
    } else if (next >= 0) kids.splice(at, 0, ...added.splice(next, 1))
  }
  for (const a of added) {
    if (theirs.some((t) => textOf(t) === textOf(a))) continue
    const same = kids.map((k) => k.tag).lastIndexOf(a.tag)
    if (same >= 0) kids.splice(same + 1, 0, a)
    else kids.push(a)
  }
  return { node: { ...current, value: after.value !== before.value ? after.value : current.value, children: kids }, clash }
}

const dropPointers = (n: GNode, dead: (id: string) => boolean) => {
  n.children = n.children.filter((c) => !(c.pointer && dead(c.pointer)))
  n.children.forEach((c) => dropPointers(c, dead))
}

/** Reporte des changements sur un arbre, même s'il a évolué depuis. Renvoie de nouvelles racines et les fiches changées des deux côtés. */
export function applyChanges(roots: GNode[], changes: Change[]): { roots: GNode[]; clashes: Set<string> } {
  const known = records(roots)
  const clashes = new Set<string>()
  const replace = new Map<string, GNode | null>()
  for (const c of changes) {
    const now = known.get(c.key)
    const nowText = now ? textOf(now) : null
    if (nowText === c.after) continue
    if (nowText !== c.before) {
      if (now && c.before !== null && c.after !== null) {
        const m = mergeRecord(parseOne(c.before), now, parseOne(c.after))
        if (m.clash) clashes.add(c.key)
        replace.set(c.key, m.node)
        continue
      }
      // Fiche supprimée d'un côté et changée de l'autre ; déjà absente, elle n'est plus à supprimer
      clashes.add(c.key)
    }
    replace.set(c.key, c.after === null ? null : parseOne(c.after))
  }
  if (!replace.size) return { roots, clashes }

  const out: GNode[] = []
  for (const r of roots) {
    const next = r.xref && !OUTSIDE.has(r.tag) ? replace.get(r.xref) : undefined
    if (next === undefined) out.push(r)
    else if (next) out.push(next)
  }
  const added = [...replace].filter(([key, n]) => n && !known.has(key)).map(([, n]) => n!)
  const end = out.findIndex((r) => r.tag === 'TRLR')
  out.splice(end < 0 ? out.length : end, 0, ...added)

  // Pas de lien vers une fiche qui n'est pas (ou plus) là : acceptation partielle, suppression d'un côté
  const ids = new Set(out.map((r) => r.xref))
  const removed = new Set([...replace].filter(([, n]) => !n).map(([key]) => key))
  const result = out.map((r) => {
    const touched = !!r.xref && replace.has(r.xref)
    if (!touched && !removed.size) return r
    const copy = structuredClone(r)
    dropPointers(copy, (id) => removed.has(id) || (touched && !ids.has(id)))
    return copy
  })
  return { roots: result, clashes }
}

function pointersOf(nodes: GNode[], out = new Set<string>()): Set<string> {
  for (const n of nodes) {
    if (n.pointer) out.add(n.pointer)
    pointersOf(n.children, out)
  }
  return out
}

/** Réunit les fiches qui ne vont pas l'une sans l'autre (un enfant ajouté et sa famille) : chaque groupe s'accepte ou se refuse d'un bloc. */
export function groupChanges(changes: Change[]): Change[][] {
  const parent = new Map(changes.map((c) => [c.key, c.key]))
  const top = (k: string): string => (parent.get(k) === k ? k : top(parent.get(k)!))
  for (const c of changes) {
    const { gone, added } = childDiff(c.before === null ? undefined : parseOne(c.before), c.after === null ? undefined : parseOne(c.after))
    for (const p of pointersOf([...gone, ...added])) if (parent.has(p)) parent.set(top(p), top(c.key))
  }
  const groups = new Map<string, Change[]>()
  for (const c of changes) groups.set(top(c.key), [...(groups.get(top(c.key)) ?? []), c])
  return [...groups.values()]
}

// ——— Lecture en clair ———

const TAGS: Record<string, string> = {
  NAME: 'Nom', SEX: 'Sexe', NOTE: 'Note', SNOTE: 'Note', SOUR: 'Source', OBJE: 'Document', FAMC: 'Enfant de', FAMS: 'En couple', HUSB: 'Époux',
  WIFE: 'Épouse', CHIL: 'Enfant', ASSO: 'Relation', DATE: 'date', PLAC: 'Lieu', FILE: 'fichier', TITL: 'Titre', AUTH: 'Auteur', PUBL: 'Publication',
  ABBR: 'Titre abrégé', TEXT: 'Texte', REPO: 'Dépôt', CALN: 'cote', PAGE: 'page', ROLE: 'rôle', RELA: 'relation', CAUS: 'cause', AGE: 'âge',
  TYPE: 'type', NICK: 'surnom', GIVN: 'prénom', SURN: 'nom', FORM: 'format', MAP: 'position', LATI: 'latitude', LONG: 'longitude', DATA: 'détail',
  PEDI: 'filiation', MEDI: 'genre', ADDR: 'adresse', PHRASE: 'précision', _QUEST: 'Question', _NOTE: 'Note', _COTE: 'Cote', _DEPOT: 'Dépôt', _LIEN: 'Lien',
  _INDI: 'Personne', _DAY: 'Lu le', _FROM: 'De', _TO: 'À', _KIND: 'Acte', _RESULT: 'Résultat', _STATE: 'État', _PRIM: 'principal',
}
const RECORDS: Record<string, string> = { FAM: 'Couple', SOUR: 'Source', OBJE: 'Document', NOTE: 'Note', SNOTE: 'Note', REPO: 'Dépôt', _RECH: 'Journal de recherche', _ENIG: 'Énigme' }

export interface RecordView {
  key: string
  kind: 'ajout' | 'suppression' | 'modification'
  title: string
  gone: string[]
  added: string[]
  /** documents ajoutés */
  files: string[]
}

/** Dit en clair ce qui change dans une fiche. `before` et `after` : l'arbre sans et avec les changements, pour nommer les personnes. */
export function describeChange(c: Change, before: Database, after: Database): RecordView {
  const v7 = isV7(after.roots)
  const byId = (id: string): string => {
    const p = after.persons.get(id) ?? before.persons.get(id)
    if (p) return fullName(p)
    const f = after.families.get(id) ?? before.families.get(id)
    if (f) return [f.husb, f.wife].map((x) => (x ? byId(x) : 'inconnu')).join(' et ')
    const s = after.sources.get(id) ?? before.sources.get(id)
    if (s) return s.title
    const r = after.roots.find((x) => x.xref === id) ?? before.roots.find((x) => x.xref === id)
    const text = r?.children.find((x) => ['TITL', '_QUEST', 'NAME', 'PLAC', 'FILE'].includes(x.tag))?.value || r?.value
    return text ? unescapeAt(text, v7) : id
  }
  const value = (n: GNode): string => {
    if (n.pointer) return byId(n.pointer)
    if (n.tag === 'NAME') return n.value.replace(/\//g, ' ').replace(/\s+/g, ' ').trim()
    if (n.tag === 'SEX') return { M: 'homme', F: 'femme' }[n.value.trim()] ?? 'inconnu'
    if (n.tag === 'DATE') return parseDate(n.value)?.text ?? n.value
    if (n.tag === 'PLAC') return splitPlace(n.value).name || n.value
    return n.value === 'Y' ? '' : unescapeAt(n.value, v7)
  }
  const inner = (n: GNode): string =>
    [
      n.tag === 'DATE' || n.tag === 'PLAC' ? value(n) : [EVENT_LABELS[n.tag]?.toLowerCase() ?? TAGS[n.tag] ?? n.tag, value(n)].filter(Boolean).join(' '),
      ...n.children.map(inner),
    ].join(', ')
  // Le prénom et le nom séparés ne sont dits que s'ils diffèrent du nom complet
  const repeats = (n: GNode, k: GNode) => n.tag === 'NAME' && (k.tag === 'GIVN' || k.tag === 'SURN') && !k.children.length && value(n).includes(k.value.trim())
  const line = (n: GNode) => `${EVENT_LABELS[n.tag] ?? TAGS[n.tag] ?? n.tag} : ${[value(n), ...n.children.filter((k) => !repeats(n, k)).map(inner)].filter(Boolean).join(' · ') || 'oui'}`

  const a = c.before === null ? undefined : parseOne(c.before)
  const b = c.after === null ? undefined : parseOne(c.after)
  const node = (b ?? a)!
  const { gone, added } = childDiff(a, b)
  const text = (n: GNode | undefined) => (n?.value.trim() ? [unescapeAt(n.value, v7)] : [])
  const main = a?.value === b?.value ? { gone: [], added: [] } : { gone: text(a), added: text(b) }
  const files: string[] = []
  const collect = (n: GNode) => {
    if (n.tag === 'FILE' && n.value.trim()) files.push(n.value.trim())
    n.children.forEach(collect)
  }
  added.forEach(collect)
  const name = byId(c.key)
  return {
    key: c.key,
    kind: !a ? 'ajout' : !b ? 'suppression' : 'modification',
    title: node.tag === 'INDI' ? name : [RECORDS[node.tag] ?? node.tag, name === c.key ? '' : name].filter(Boolean).join(' : '),
    gone: [...main.gone, ...gone.map(line)],
    added: [...main.added, ...added.map(line)],
    files,
  }
}
