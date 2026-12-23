// Professions : regroupement des orthographes, classement par secteur, parcours d'une personne,
// métiers transmis de parent à enfant.

import { ageAt, normalize, parentsOf, type Database, type GEvent, type Person } from './model'

export interface Sector {
  id: string
  name: string
  icon: string
  /** débuts de mots (sans accents, en minuscules) qui rattachent un métier au secteur */
  words: string[]
}

// L'ordre compte : le premier secteur qui reconnaît un mot l'emporte
// (« maréchal-ferrant » est un artisan avant d'être un militaire, « employé au chemin de fer » relève du transport).
export const SECTORS: Sector[] = [
  {
    id: 'agriculture',
    name: 'Agriculture et élevage',
    icon: '🌾',
    words: ['cultivat', 'laboureur', 'agricult', 'fermier', 'fermiere', 'metayer', 'journalier', 'journaliere', 'vigneron', 'berger', 'bergere', 'bouvier', 'vacher', 'jardinier', 'maraicher', 'eleveur', 'bucheron', 'moissonneur', 'faucheur', 'horticult', 'pepinieriste', 'viticult', 'exploitant agricole', 'pasteur de', 'garcon de ferme', 'domestique de ferme', 'domestique agricole', 'colon'],
  },
  {
    id: 'artisanat',
    name: 'Artisanat et métiers de bouche',
    icon: '🔨',
    words: ['marechal ferrant', 'marechal-ferrant', 'forgeron', 'serrurier', 'menuisier', 'ebeniste', 'charron', 'tonnelier', 'sabotier', 'cordonnier', 'bourrelier', 'sellier', 'tisserand', 'tisseur', 'tailleur d habits', 'tailleur', 'couturier', 'couturiere', 'modiste', 'lingere', 'brodeuse', 'dentelliere', 'fileuse', 'chapelier', 'horloger', 'orfevre', 'bijoutier', 'vannier', 'potier', 'tourneur sur bois', 'boulanger', 'boucher', 'charcutier', 'patissier', 'meunier', 'brasseur', 'distillat', 'confiseur', 'imprimeur', 'typographe', 'relieur', 'tanneur', 'corroyeur', 'cloutier', 'coutelier', 'armurier', 'artisan', 'repasseuse', 'perruquier', 'coiffeur', 'coiffeuse', 'photographe', 'boisselier', 'gantier', 'gantiere', 'passementier', 'passementiere', 'rubanier', 'rubaniere', 'megissier', 'chamoiseur', 'bonnetier', 'bonnetiere', 'plumassier', 'plumassiere', 'cordier', 'cirier', 'luthier', 'sculpteur', 'graveur', 'doreur', 'peignier', 'pelletier', 'fourreur', 'giletiere', 'culottiere', 'corsetiere', 'blanchisseuse', 'savetier', 'taillandier', 'ferblantier', 'etameur', 'remouleur', 'canut', 'soyeux', 'ourdisseuse', 'devideuse', 'moulinier'],
  },
  {
    id: 'batiment',
    name: 'Bâtiment et travaux',
    icon: '🧱',
    words: ['macon', 'charpentier', 'couvreur', 'platrier', 'peintre en batiment', 'peintre', 'vitrier', 'terrassier', 'carrier', 'tailleur de pierre', 'paveur', 'cantonnier', 'plombier', 'zingueur', 'carreleur', 'entrepreneur', 'tuilier', 'briquetier', 'chaufournier', 'electricien', 'puisatier', 'conducteur de travaux'],
  },
  {
    id: 'industrie',
    name: 'Industrie et mines',
    icon: '⚙️',
    words: ['ouvrier', 'ouvriere', 'mineur', 'manoeuvre', 'filateur', 'fileur', 'metallurg', 'ajusteur', 'tourneur', 'chaudronnier', 'mecanicien', 'fondeur', 'verrier', 'soudeur', 'monteur', 'frappeur', 'lamineur', 'mouleur', 'outilleur', 'fraiseur', 'usine', 'manufactur', 'industriel', 'contremaitre', 'chef d atelier', 'docker'],
  },
  {
    id: 'transport',
    name: 'Transport',
    icon: '🚂',
    words: ['chemin de fer', 'cheminot', 'sncf', 'voiturier', 'charretier', 'roulier', 'cocher', 'postillon', 'marinier', 'batelier', 'passeur', 'marin', 'matelot', 'navigateur', 'capitaine au long cours', 'pilote', 'chauffeur', 'conducteur', 'camionneur', 'routier', 'aiguilleur', 'garde barriere', 'chef de gare', 'facteur', 'postier', 'messager', 'livreur', 'transport'],
  },
  {
    id: 'commerce',
    name: 'Commerce',
    icon: '🏪',
    words: ['marchand', 'negociant', 'commercant', 'commerce', 'epicier', 'aubergiste', 'cabaretier', 'cafetier', 'hotelier', 'restaurateur', 'debitant', 'colporteur', 'representant', 'vendeur', 'vendeuse', 'boutiquier', 'mercier', 'quincaillier', 'drapier', 'libraire', 'buraliste', 'courtier', 'grossiste', 'detaillant', 'forain', 'magasin', 'caissier', 'caissiere'],
  },
  {
    id: 'armee',
    name: 'Armée et sécurité',
    icon: '⚔️',
    words: ['soldat', 'militaire', 'officier', 'capitaine', 'lieutenant', 'colonel', 'commandant', 'general', 'sergent', 'caporal', 'adjudant', 'marechal des logis', 'brigadier', 'gendarme', 'policier', 'gardien de la paix', 'garde champetre', 'garde forestier', 'garde', 'douanier', 'pompier', 'sapeur', 'cavalier', 'fusilier', 'dragon', 'grenadier', 'artilleur', 'legionnaire', 'marechal'],
  },
  {
    id: 'religion',
    name: 'Religion',
    icon: '⛪',
    words: ['pretre', 'cure', 'vicaire', 'abbe', 'chanoine', 'eveque', 'religieu', 'soeur', 'moine', 'nonne', 'pasteur', 'rabbin', 'diacre', 'sacristain', 'bedeau', 'congregan'],
  },
  {
    id: 'sante',
    name: 'Santé',
    icon: '⚕️',
    words: ['medecin', 'docteur', 'chirurgien', 'infirmier', 'infirmiere', 'sage femme', 'sage-femme', 'pharmacien', 'apothicaire', 'dentiste', 'aide soignant', 'kinesitherap', 'veterinaire', 'officier de sante', 'herboriste', 'opticien'],
  },
  {
    id: 'enseignement',
    name: 'Enseignement et lettres',
    icon: '📚',
    words: ['instituteur', 'institutrice', 'professeur', 'enseignant', 'maitre d ecole', 'maitresse d ecole', 'regent', 'precepteur', 'educat', 'ecrivain', 'journaliste', 'bibliothecaire', 'archiviste', 'chercheur', 'artiste', 'musicien', 'peintre artiste', 'sculpteur', 'comedien'],
  },
  {
    id: 'liberal',
    name: 'Professions libérales, cadres et administration',
    icon: '💼',
    words: ['notaire', 'avocat', 'huissier', 'greffier', 'avoue', 'juge', 'magistrat', 'ingenieur', 'architecte', 'geometre', 'comptable', 'expert', 'cadre', 'directeur', 'directrice', 'gerant', 'banquier', 'agent d assurance', 'assureur', 'fonctionnaire', 'administrat', 'maire', 'percepteur', 'receveur', 'contrôleur', 'controleur', 'inspecteur', 'commis', 'clerc', 'secretaire', 'redacteur', 'chef de bureau', 'employe de bureau', 'employe des postes', 'notable'],
  },
  {
    id: 'services',
    name: 'Services et domesticité',
    icon: '🧹',
    words: ['domestique', 'servante', 'serviteur', 'valet', 'femme de chambre', 'cuisinier', 'cuisiniere', 'blanchisseu', 'lavandiere', 'concierge', 'gardien', 'gardienne', 'nourrice', 'gouvernante', 'employe', 'employee', 'garcon', 'serveur', 'serveuse', 'portier', 'femme de menage', 'aide', 'agent'],
  },
  {
    id: 'foyer',
    name: 'Foyer, rentiers et sans profession',
    icon: '🏠',
    words: ['menagere', 'sans profession', 'sans', 'au foyer', 'mere au foyer', 'femme au foyer', 'rentier', 'rentiere', 'proprietaire', 'retraite', 'pensionne', 'etudiant', 'etudiante', 'ecolier', 'eleve', 'chomeur', 'invalide', 'pupille'],
  },
]

export const OTHER_SECTOR: Sector = { id: 'autre', name: 'Autres métiers', icon: '❔', words: [] }

/** Clé de regroupement : « Cultivateur », « cultivateur. » et « CULTIVATEUR » sont le même métier. */
export const occupationKey = (label: string) =>
  normalize(label)
    .replace(/[’'`-]/g, ' ')
    .replace(/[.,;:!?()"]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const MATCHERS = SECTORS.map((s) => ({ sector: s, re: new RegExp(`(^| )(${s.words.map((w) => escape(w.replace(/-/g, ' '))).join('|')})`) }))

export function sectorOf(label: string): Sector {
  const k = occupationKey(label)
  return MATCHERS.find((m) => m.re.test(k))?.sector ?? OTHER_SECTOR
}

export interface OccupationRecord {
  person: Person
  /** événement OCCU d'où vient la mention (date, lieu, sources) */
  event: GEvent
  year?: number
  age?: number
}

export interface Occupation {
  key: string
  /** orthographe la plus fréquente */
  label: string
  sector: Sector
  records: OccupationRecord[]
  persons: Person[]
  minYear?: number
  maxYear?: number
}

/** Tous les métiers de l'arbre, avec les personnes et les mentions datées. */
export function occupationIndex(db: Database): Map<string, Occupation> {
  const byKey = new Map<string, { spellings: Map<string, number>; records: OccupationRecord[] }>()
  for (const p of db.persons.values()) {
    for (const e of p.events) {
      if (e.tag !== 'OCCU' || !e.value?.trim()) continue
      const key = occupationKey(e.value)
      if (!key) continue
      const entry = byKey.get(key) ?? { spellings: new Map<string, number>(), records: [] as OccupationRecord[] }
      entry.spellings.set(e.value.trim(), (entry.spellings.get(e.value.trim()) ?? 0) + 1)
      entry.records.push({ person: p, event: e, year: e.date?.year, age: ageAt(p, e.date) })
      byKey.set(key, entry)
    }
  }
  const out = new Map<string, Occupation>()
  for (const [key, { spellings, records }] of byKey) {
    const label = [...spellings.entries()].sort((a, b) => b[1] - a[1])[0][0]
    records.sort((a, b) => (a.event.date?.sort || 9e9) - (b.event.date?.sort || 9e9) || (a.person.birthYear ?? 9999) - (b.person.birthYear ?? 9999))
    const persons = [...new Map(records.map((r) => [r.person.id, r.person])).values()]
    const years = records.map((r) => r.year).filter((y): y is number => y !== undefined)
    out.set(key, {
      key,
      label,
      sector: sectorOf(label),
      records,
      persons,
      minYear: years.length ? Math.min(...years) : undefined,
      maxYear: years.length ? Math.max(...years) : undefined,
    })
  }
  return out
}

/** Parcours professionnel d'une personne, dans l'ordre chronologique. */
export function careerOf(p: Person) {
  return p.events
    .filter((e) => e.tag === 'OCCU' && e.value?.trim())
    .map((e) => ({ event: e, label: e.value!.trim(), key: occupationKey(e.value!), sector: sectorOf(e.value!), age: ageAt(p, e.date) }))
    .sort((a, b) => (a.event.date?.sort || 9e9) - (b.event.date?.sort || 9e9))
}

const RELATIONS: [string, string][] = [
  ['son père', 'sa mère'],
  ['son grand-père', 'sa grand-mère'],
  ['son arrière-grand-père', 'son arrière-grand-mère'],
]

/**
 * Ascendant le plus proche (jusqu'aux arrière-grands-parents) qui exerçait déjà ce métier :
 * transmission familiale. relation : « son père », « sa grand-mère »…
 */
export function sameAsAncestor(db: Database, p: Person, key: string): { person: Person; relation: string } | undefined {
  let generation: Person[] = [p]
  for (let depth = 0; depth < RELATIONS.length; depth++) {
    const next: Person[] = []
    for (const q of generation) {
      const { father, mother } = parentsOf(db, q)
      for (const a of [father, mother]) if (a) next.push(a)
    }
    const hit = next.find((a) => a.occupations.some((o) => occupationKey(o) === key))
    if (hit) return { person: hit, relation: RELATIONS[depth][hit.sex === 'F' ? 1 : 0] }
    generation = next
  }
  return undefined
}

/** Personnes qui exercent le même métier qu'un de leurs ascendants proches. */
export function transmissions(db: Database, occ: Occupation) {
  const out: { ancestor: Person; relation: string; child: Person }[] = []
  for (const child of occ.persons) {
    const found = sameAsAncestor(db, child, occ.key)
    if (found) out.push({ ancestor: found.person, relation: found.relation, child })
  }
  return out
}
