// Journal de recherche : les registres déjà lus, y compris quand on n'y a rien trouvé.
// Il est rangé dans l'arbre lui-même (enregistrements « _RECH », ignorés par les autres logiciels) :
// il suit ainsi l'annulation, la synchronisation et l'export. Une mise à jour depuis un fichier le conserve.

import { insertRoot, removeRoot, setSub } from './edit'
import { splitPlace, normalize, type Database } from './model'
import { child, children, isV7, makeNode, val, type GNode } from './parse'
import { escapeAt, textOf } from './text'

export const JOURNAL_TAG = '_RECH'

export const ACT_KINDS = {
  naissance: 'Naissance / baptême',
  mariage: 'Mariage',
  deces: 'Décès / inhumation',
  recensement: 'Recensement',
  notaire: 'Notaire',
  autre: 'Autre',
} as const
export type ActKind = keyof typeof ACT_KINDS

export const RESULTS = {
  rien: 'Rien trouvé',
  trouve: 'Trouvé',
  afinir: 'À finir',
  absent: 'Registre absent ou illisible',
} as const
export type Result = keyof typeof RESULTS

export interface Reading {
  id?: string
  kind: ActKind
  place: string
  from?: number
  to?: number
  /** cote et vues parcourues */
  ref: string
  /** dépôt d'archives ou site */
  repository: string
  link: string
  result: Result
  /** personnes cherchées ; aucune : la lecture vaut pour toute la famille */
  persons: string[]
  note: string
  /** jour de la lecture (AAAA-MM-JJ) */
  day: string
}

const num = (v?: string) => (v && /^\d{1,4}$/.test(v) ? Number(v) : undefined)

export function readJournal(db: Database): Reading[] {
  const v7 = isV7(db.roots)
  const text = (n: GNode, tag: string) => {
    const c = child(n, tag)
    return c ? textOf(c, v7) : ''
  }
  return db.roots
    .filter((r) => r.tag === JOURNAL_TAG && r.xref)
    .map((r) => ({
      id: r.xref,
      kind: (val(r, '_KIND') ?? '') in ACT_KINDS ? (val(r, '_KIND') as ActKind) : 'autre',
      place: text(r, 'PLAC'),
      from: num(val(r, '_FROM')),
      to: num(val(r, '_TO')),
      ref: text(r, '_COTE'),
      repository: text(r, '_DEPOT'),
      link: text(r, '_LIEN'),
      result: (val(r, '_RESULT') ?? '') in RESULTS ? (val(r, '_RESULT') as Result) : 'afinir',
      persons: children(r, '_INDI').map((c) => c.pointer!).filter(Boolean),
      note: text(r, '_NOTE'),
      day: val(r, '_DAY') ?? '',
    }))
    .sort((a, b) => b.day.localeCompare(a.day))
}

export function writeReading(db: Database, r: Reading) {
  const esc = (s: string) => escapeAt(s.trim())
  let node = r.id ? db.roots.find((x) => x.xref === r.id) : undefined
  if (!node) {
    const max = Math.max(0, ...db.roots.map((x) => Number(/^@RECH(\d+)@$/.exec(x.xref ?? '')?.[1] ?? 0)))
    node = makeNode(0, JOURNAL_TAG, '', [], `@RECH${max + 1}@`)
    insertRoot(db, node)
  }
  setSub(node, '_KIND', r.kind)
  setSub(node, 'PLAC', esc(r.place))
  setSub(node, '_FROM', r.from?.toString())
  setSub(node, '_TO', r.to?.toString())
  setSub(node, '_COTE', esc(r.ref))
  setSub(node, '_DEPOT', esc(r.repository))
  setSub(node, '_LIEN', esc(r.link))
  setSub(node, '_RESULT', r.result)
  setSub(node, '_NOTE', esc(r.note))
  setSub(node, '_DAY', r.day)
  node.children = node.children.filter((c) => c.tag !== '_INDI')
  for (const id of r.persons) node.children.push(makeNode(1, '_INDI', id))
}

export function deleteReading(db: Database, id: string) {
  const node = db.roots.find((r) => r.tag === JOURNAL_TAG && r.xref === id)
  if (node) removeRoot(db, node)
}

/** Notes de travail du chercheur : ni données de l'arbre, ni à donner avec lui. */
export const PRIVATE_TAGS = [JOURNAL_TAG, '_ENIG']

/** Reprend le journal et les énigmes de `from` dans `to` (mise à jour de l'arbre depuis un nouveau fichier, qui ne les contient pas). */
export function keepJournal(from: GNode[], to: Database) {
  const known = new Set(to.roots.map((r) => r.xref))
  for (const r of from) if (PRIVATE_TAGS.includes(r.tag) && !known.has(r.xref)) insertRoot(to, r)
}

export const samePlace = (a: string, b: string) => {
  const x = splitPlace(a), y = splitPlace(b)
  // Même commune ; le département départage les homonymes quand il est connu des deux côtés
  return normalize(x.name) === normalize(y.name) && (!x.context || !y.context || normalize(x.context) === normalize(y.context))
}
