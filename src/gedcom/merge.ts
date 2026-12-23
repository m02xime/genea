// Fusion de deux fiches qui désignent la même personne. Rien n'est perdu en silence : une date ou un lieu
// écarté est gardé en note, et les sources, médias, liens et événements des deux fiches sont réunis.

import { removeChild, removeRoot } from './edit'
import { EVENT_LABELS, fullName, parentsOf, type Database, type Person } from './model'
import { child, children, makeNode, relevel, serialize, val, type GNode } from './parse'
import { parseDate } from './dates'

export type MergeField = 'name' | 'sex' | 'birth' | 'death'
export type MergeChoices = Record<MergeField, 'keep' | 'drop'>

const BIRTH = ['BIRT']
const DEATH = ['DEAT']
/** Une seule valeur possible par personne ou par famille. */
const SINGLE = new Set(['SEX', 'BIRT', 'DEAT', 'CHAN', 'CREA', 'RIN', 'AFN', 'RFN', 'RESN'])

const same = (a: GNode, b: GNode) => serialize(relevel(structuredClone(a), 0)).join('\n') === serialize(relevel(structuredClone(b), 0)).join('\n')
const addUnique = (to: GNode, n: GNode) => {
  if (!to.children.some((c) => same(c, n))) to.children.push(relevel(structuredClone(n), to.level + 1))
}

/** Réunit deux versions d'un même événement dans `main` ; ce qui diffère dans `other` devient une note. */
function mergeEvent(main: GNode, other: GNode, single = ['DATE', 'PLAC']) {
  const lost: string[] = []
  for (const c of other.children) {
    const mine = child(main, c.tag)
    if (c.tag === 'DATE' || c.tag === 'PLAC') {
      if (!mine?.value.trim()) {
        if (mine) removeChild(main, mine)
        // DATE et PLAC en tête, comme dans un fichier ordinaire
        main.children.splice(c.tag === 'DATE' ? 0 : main.children.filter((x) => x.tag === 'DATE').length, 0, relevel(structuredClone(c), main.level + 1))
      } else if (single.includes(c.tag) && mine.value.trim() !== c.value.trim()) lost.push(c.tag === 'DATE' ? (parseDate(c.value)?.text ?? c.value) : c.value.replace(/,\s*$/, ''))
    } else addUnique(main, c)
  }
  if (lost.length) addUnique(main, makeNode(main.level + 1, 'NOTE', `Autre version avant la fusion de deux fiches : ${lost.join(', ')}`))
}

/** Remplace partout un identifiant par un autre. */
function repoint(nodes: GNode[], from: string, to: string) {
  for (const n of nodes) {
    if (n.pointer === from) {
      n.pointer = to
      n.value = to
    }
    repoint(n.children, from, to)
  }
}

const dedupePointers = (n: GNode, tags: string[]) => {
  const seen = new Set<string>()
  n.children = n.children.filter((c) => {
    if (!tags.includes(c.tag) || !c.pointer) return true
    const k = `${c.tag}${c.pointer}`
    return !seen.has(k) && !!seen.add(k)
  })
}

const ptr = (f: GNode, tag: string) => child(f, tag)?.pointer

/** Réunit la famille `b` dans la famille `a` (même couple). */
function mergeFamilies(db: Database, a: GNode, b: GNode) {
  for (const c of b.children) {
    const mine = child(a, c.tag)
    if (c.tag === 'HUSB' || c.tag === 'WIFE') {
      if (!mine) a.children.push(relevel(structuredClone(c), 1))
    } else if (c.tag === 'CHIL') {
      if (!children(a, 'CHIL').some((x) => x.pointer === c.pointer)) a.children.push(relevel(structuredClone(c), 1))
    } else if (c.tag === 'MARR' && mine) mergeEvent(mine, c)
    else if (!SINGLE.has(c.tag) || !mine) addUnique(a, c)
  }
  removeRoot(db, b)
  repoint(db.roots, b.xref!, a.xref!)
  for (const r of db.roots) if (r.tag === 'INDI') dedupePointers(r, ['FAMS', 'FAMC'])
}

/** Raison qui interdit la fusion, ou undefined. */
export function mergeObstacle(db: Database, a: Person, b: Person): string | undefined {
  if (a.id === b.id) return 'C’est la même fiche.'
  const isAncestor = (old: Person, young: Person) => {
    const seen = new Set<string>()
    const stack = [young]
    while (stack.length) {
      const p = stack.pop()!
      if (seen.has(p.id)) continue
      seen.add(p.id)
      const { father, mother } = parentsOf(db, p)
      for (const x of [father, mother]) {
        if (x === old) return true
        if (x) stack.push(x)
      }
    }
    return false
  }
  if (isAncestor(a, b) || isAncestor(b, a)) return 'L’une de ces personnes est l’ancêtre de l’autre.'
  if (a.fams.some((f) => b.fams.includes(f))) return 'Ces deux personnes forment un couple.'
  return undefined
}

/** Fusionne la fiche `dropId` dans la fiche `keepId`. */
export function mergePersons(db: Database, keepId: string, dropId: string, choices: MergeChoices) {
  const pk = db.persons.get(keepId), pd = db.persons.get(dropId)
  if (!pk || !pd) throw new Error('Fiche introuvable')
  const obstacle = mergeObstacle(db, pk, pd)
  if (obstacle) throw new Error(`Fusion impossible : ${obstacle}`)
  const keep = pk.node, drop = pd.node

  // Noms : celui choisi en tête, l'autre reste comme autre nom
  const names = [...children(choices.name === 'keep' ? keep : drop, 'NAME'), ...children(choices.name === 'keep' ? drop : keep, 'NAME')].map((n) => relevel(structuredClone(n), 1))
  const flat = (n: GNode) => n.value.replace(/\s+/g, ' ').trim().toLowerCase()
  keep.children = [...names.filter((n, i) => names.findIndex((x) => flat(x) === flat(n)) === i), ...keep.children.filter((c) => c.tag !== 'NAME')]

  if ((choices.sex === 'drop' || !val(keep, 'SEX')) && child(drop, 'SEX')) {
    keep.children = keep.children.filter((c) => c.tag !== 'SEX')
    keep.children.splice(names.length, 0, relevel(structuredClone(child(drop, 'SEX')!), 1))
  }

  for (const [tags, field] of [[BIRTH, 'birth'], [DEATH, 'death']] as const) {
    const mine = keep.children.find((c) => tags.includes(c.tag)), theirs = drop.children.find((c) => tags.includes(c.tag))
    if (!theirs) continue
    const other = relevel(structuredClone(theirs), 1)
    if (!mine) keep.children.push(other)
    else if (choices[field] === 'keep') mergeEvent(mine, other)
    else {
      keep.children.splice(keep.children.indexOf(mine), 1, other)
      mergeEvent(other, mine)
    }
  }
  // Tout le reste : événements, liens, notes, sources, médias, sans répéter ce qui est identique
  for (const c of drop.children) {
    if (c.tag === 'NAME' || c.tag === 'SEX' || c.tag === 'BIRT' || c.tag === 'DEAT') continue
    if (SINGLE.has(c.tag) && child(keep, c.tag)) continue
    addUnique(keep, c)
  }

  removeRoot(db, drop)
  repoint(db.roots, dropId, keepId)
  dedupePointers(keep, ['FAMS', 'FAMC'])
  for (const r of db.roots) if (r.tag === 'FAM') dedupePointers(r, ['HUSB', 'WIFE', 'CHIL'])

  // Le même couple a maintenant deux familles : elles n'en font plus qu'une
  const fam = (id?: string) => db.roots.find((r) => r.tag === 'FAM' && r.xref === id)
  for (const tag of ['FAMS', 'FAMC']) {
    for (let again = true; again; ) {
      again = false
      const fams = children(keep, tag).filter((c) => tag === 'FAMS' || /^(birth)?$/i.test(val(c, 'PEDI') ?? '')).map((c) => fam(c.pointer)).filter((f): f is GNode => !!f)
      for (let i = 0; i < fams.length && !again; i++)
        for (let j = i + 1; j < fams.length && !again; j++) {
          const roles = ['HUSB', 'WIFE'].map((t) => [ptr(fams[i], t), ptr(fams[j], t)])
          const equal = roles.filter(([x, y]) => x && x === y).length
          const clash = roles.some(([x, y]) => x && y && x !== y)
          // Parents : un parent commun suffit si l'autre n'est connu que d'un côté ; couple : les deux doivent être les mêmes
          if (tag === 'FAMS' ? equal === 2 : equal >= 1 && !clash) {
            mergeFamilies(db, fams[i], fams[j])
            again = true
          }
        }
    }
  }
  return keepId
}

/** Résumé lisible d'un champ pour comparer les deux fiches. */
export function mergeValue(p: Person, field: MergeField): string {
  if (field === 'name') return fullName(p)
  if (field === 'sex') return p.sex === 'M' ? 'Homme' : p.sex === 'F' ? 'Femme' : ''
  const tag = field === 'birth' ? 'BIRT' : 'DEAT'
  const e = p.events.find((x) => x.tag === tag)
  if (!e) return ''
  return [e.date?.text, e.place?.split(',')[0]].filter(Boolean).join(', ') || EVENT_LABELS[tag]
}
