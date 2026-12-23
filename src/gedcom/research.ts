// Ce qui manque à chacun, et les actes à chercher pour avancer.

import type { ActKind, Reading } from './journal'
import { samePlace } from './journal'
import { ageAt, parentsOf, unionsOf, type Database, type Family, type GEvent, type Person } from './model'
import { birthPeriod, deathPeriod, isExact, lifeStatus, marriagePeriod, usefulPeriod, yearBounds, type Bounds, type Clue, type Period } from './period'
import { sosaNumbers, sosaRoot } from './sosa'

// ——— Lacunes ———

export type GapState = 'complet' | 'imprecis' | 'manquant' | 'ignore' | 'sans'

export const GAP_COLUMNS = {
  naissance: 'Naissance',
  mariage: 'Mariage',
  deces: 'Décès',
  lieux: 'Lieux',
  metier: 'Métier',
  pere: 'Père',
  mere: 'Mère',
  acte: 'Actes',
} as const
export type GapColumn = keyof typeof GAP_COLUMNS
export const GAP_KEYS = Object.keys(GAP_COLUMNS) as GapColumn[]

export interface Gap {
  state: GapState
  /** précision affichée en infobulle ou sous l'état */
  detail?: string
  period?: Period
}

export type GapRow = { person: Person; sosa?: bigint } & Record<GapColumn, Gap>

export const gapKey = (personId: string, col: GapColumn) => `${personId}:${col}`

/** Un acte est joint à l'événement : source citée ou document. */
export const hasProof = (e: GEvent | undefined) => !!e && (e.citations.length > 0 || e.media.length > 0)

const share = (n: number, total: number): GapState => (!total ? 'sans' : n === total ? 'complet' : n ? 'imprecis' : 'manquant')
const RANK: Record<GapState, number> = { manquant: 0, imprecis: 1, complet: 2, ignore: 3, sans: 4 }

function dateGap(e: GEvent | undefined, period: () => Period | undefined): Gap {
  if (isExact(e?.date)) return { state: 'complet', detail: e!.date!.text }
  return { state: e?.date ? 'imprecis' : 'manquant', detail: e?.date?.text ?? (e ? 'date inconnue' : undefined), period: usefulPeriod(e, period()) }
}

export function gapsOf(db: Database, p: Person, ignored: Set<string>): Omit<GapRow, 'sosa'> {
  const life = lifeStatus(db, p)
  const now = new Date().getFullYear()
  const age = p.death ? ageAt(p, p.death.date) : life === 'vivant' && p.birthYear ? now - p.birthYear : undefined
  const young = age !== undefined && age < 15
  const unions = unionsOf(db, p)
  const couples = unions.filter((u) => u.spouse || u.children.length || u.family.marriage)
  const { father, mother } = parentsOf(db, p)

  const weddings = couples.map((u) => dateGap(u.family.marriage, () => marriagePeriod(db, u.family)))
  const vital = [p.birth, p.death, ...couples.map((u) => u.family.marriage)].filter((e): e is GEvent => !!e)
  const places = vital.filter((e) => e.place).length
  const proofs = vital.filter(hasProof).length

  const row: Omit<GapRow, 'sosa'> = {
    person: p,
    naissance: dateGap(p.birth, () => birthPeriod(db, p)),
    mariage: weddings.length ? weddings.sort((a, b) => RANK[a.state] - RANK[b.state])[0] : { state: 'sans', detail: young ? 'moins de 15 ans' : 'aucune union connue' },
    deces: p.death || life !== 'vivant' ? dateGap(p.death, () => deathPeriod(db, p)) : { state: 'sans', detail: 'sans doute vivant' + (p.sex === 'F' ? 'e' : '') },
    lieux: { state: share(places, vital.length), detail: vital.length ? `${places} lieu${places > 1 ? 'x' : ''} pour ${vital.length} événement${vital.length > 1 ? 's' : ''}` : undefined },
    metier: p.occupations.length ? { state: 'complet', detail: p.occupations.join(', ') } : young ? { state: 'sans', detail: 'moins de 15 ans' } : { state: 'manquant' },
    pere: { state: father ? 'complet' : 'manquant' },
    mere: { state: mother ? 'complet' : 'manquant' },
    acte: { state: share(proofs, vital.length), detail: vital.length ? `${proofs} événement${proofs > 1 ? 's' : ''} sur ${vital.length} avec une source ou un document` : undefined },
  }
  for (const k of GAP_KEYS) if (ignored.has(gapKey(p.id, k)) && row[k].state !== 'complet') row[k] = { state: 'ignore', detail: row[k].detail }
  return row
}

// ——— Actes à chercher ———

export interface Act {
  /** stable d'un calcul à l'autre */
  key: string
  kind: ActKind
  /** personne dont on veut les parents, ou à qui l'acte se rapporte */
  person: Person
  family?: Family
  /** les deux époux pour un mariage */
  about: Person[]
  when: Bounds
  /** date écrite dans l'arbre, à défaut la période est déduite */
  known?: string
  clues: Clue[]
  place?: string
  /** pourquoi ce lieu, quand il est seulement suggéré */
  placeWhy?: string
  /** lectures du journal qui concernent cet acte */
  readings: Reading[]
  /** années encore à lire dans ce lieu, quand une lecture n'a couvert qu'une partie de la période */
  left?: Bounds
  /** registre lu en entier sans succès : l'acte n'est plus proposé en premier */
  closed: boolean
}

/** Où commencer quand le lieu n'est pas connu : la commune d'un proche, avec la raison. */
function placeHint(db: Database, p: Person, kind: ActKind): { place: string; why: string } | undefined {
  const unions = unionsOf(db, p)
  const kids = unions.flatMap((u) => u.children).filter((c) => c.birth?.place)
  const wedding = unions.find((u) => u.family.marriage?.place)?.family.marriage?.place
  const home = p.events.find((e) => ['RESI', 'CENS', 'OCCU'].includes(e.tag) && e.place)
  const { father, mother } = parentsOf(db, p)
  const sibling = parentsOf(db, p).family?.children.map((c) => db.persons.get(c)).find((c) => c && c !== p && c.birth?.place)
  const wife = unions.find((u) => u.spouse?.sex === 'F' && u.spouse.birth?.place)?.spouse
  const options: Record<string, [string | undefined, string][]> = {
    naissance: [
      [sibling?.birth?.place, 'un frère ou une sœur y est né'],
      [wedding, 'lieu de son mariage'],
      [kids[0]?.birth?.place, 'un enfant y est né'],
      [father?.birth?.place, 'lieu de naissance du père'],
      [mother?.birth?.place, 'lieu de naissance de la mère'],
    ],
    mariage: [
      [wife?.birth?.place, 'lieu de naissance de l’épouse (on se marie souvent dans sa commune)'],
      [kids[0]?.birth?.place, 'le premier enfant connu y est né'],
      [p.birth?.place, 'lieu de naissance d’un époux'],
    ],
    deces: [
      [home?.place, 'dernière résidence connue'],
      [kids[kids.length - 1]?.birth?.place, 'un enfant y est né'],
      [wedding, 'lieu de son mariage'],
      [p.birth?.place, 'lieu de sa naissance'],
    ],
  }
  const found = (options[kind] ?? []).find(([place]) => place)
  return found && { place: found[0]!, why: found[1] }
}

/** Applique les lectures du journal : ce qui a été lu sans succès, ce qui reste à lire. */
function applyJournal(act: Act, journal: Reading[]): Act {
  if (!act.place) return act
  const mine = journal.filter(
    (r) => r.kind === act.kind && samePlace(r.place, act.place!) && (!r.persons.length || r.persons.some((id) => act.about.some((p) => p.id === id))),
  )
  if (!mine.length) return act
  const { min, max } = act.when
  // Seule une lecture datée ferme une recherche
  const read = mine.filter((r) => (r.result === 'rien' || r.result === 'absent') && r.from !== undefined)
  if (min === undefined || max === undefined || max - min > 200) return { ...act, readings: mine }
  const left: number[] = []
  for (let y = min; y <= max; y++) if (!read.some((r) => y >= r.from! && y <= (r.to ?? r.from!))) left.push(y)
  if (!left.length) return { ...act, readings: mine, closed: true }
  return { ...act, readings: mine, left: left.length < max - min + 1 ? { min: left[0], max: left[left.length - 1] } : undefined }
}

function makeAct(db: Database, kind: ActKind, p: Person, e: GEvent | undefined, period: Period | undefined, journal: Reading[], family?: Family): Act {
  const own = yearBounds(e?.date)
  const hint = e?.place ? undefined : placeHint(db, p, kind)
  const about = family ? [family.husb, family.wife].map((id) => (id ? db.persons.get(id) : undefined)).filter((x): x is Person => !!x) : [p]
  return applyJournal(
    {
      key: `${kind}:${family?.id ?? p.id}`,
      kind, person: p, family, about,
      when: isExact(e?.date) ? own : period ?? own,
      known: e?.date?.text,
      clues: isExact(e?.date) ? [] : [period?.from, period?.to].filter((c): c is Clue => !!c),
      place: e?.place ?? hint?.place,
      placeWhy: hint?.why,
      readings: [],
      closed: false,
    },
    journal,
  )
}

/** Actes de la personne qui ne sont pas encore cités : naissance, mariages, décès. */
export function missingActs(db: Database, p: Person, ignored: Set<string>, journal: Reading[]): Act[] {
  if (!p.given && !p.surname) return []
  const out: Act[] = []
  const life = lifeStatus(db, p)
  const skip = (col: GapColumn) => ignored.has(gapKey(p.id, col)) || ignored.has(gapKey(p.id, 'acte'))
  if (!hasProof(p.birth) && !skip('naissance') && !(life === 'vivant' && p.birthYear && new Date().getFullYear() - p.birthYear < 15))
    out.push(makeAct(db, 'naissance', p, p.birth, birthPeriod(db, p), journal))
  if (!skip('mariage'))
    for (const u of unionsOf(db, p)) {
      // Une union sans mariage noté n'est réclamée que si les deux conjoints sont connus
      if (hasProof(u.family.marriage) || (!u.family.marriage && !u.spouse)) continue
      out.push(makeAct(db, 'mariage', p, u.family.marriage, marriagePeriod(db, u.family), journal, u.family))
    }
  if (!hasProof(p.death) && !skip('deces') && life !== 'vivant') out.push(makeAct(db, 'deces', p, p.death, deathPeriod(db, p), journal))
  return out
}

export interface Front {
  person: Person
  sosa: bigint
  missing: string
  /** du plus utile au moins utile */
  acts: Act[]
}

/** Ancêtres directs du Sosa 1 dont un parent manque, avec les actes qui peuvent nommer ce parent. */
export function researchFront(db: Database, ignored: Set<string>, journal: Reading[]): { open: Front[]; dropped: Front[] } {
  const root = sosaRoot(db)
  const open: Front[] = [], dropped: Front[] = []
  if (!root) return { open, dropped }
  for (const [id, sosa] of [...sosaNumbers(db, root)].sort((a, b) => (a[1] < b[1] ? -1 : 1))) {
    const p = db.persons.get(id)!
    const { father, mother } = parentsOf(db, p)
    if (father && mother) continue
    const off = [father ? [] : ['pere' as const], mother ? [] : ['mere' as const]].flat().every((c) => ignored.has(gapKey(id, c)))
    const front: Front = {
      person: p, sosa,
      missing: father ? 'mère' : mother ? 'père' : 'parents',
      acts: off ? [] : missingActs(db, p, ignored, journal).sort((a, b) => Number(a.closed) - Number(b.closed)),
    }
    ;(off ? dropped : open).push(front)
  }
  return { open, dropped }
}
