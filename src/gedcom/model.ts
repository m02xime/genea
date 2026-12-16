// Construction d'un modèle exploitable (individus, familles, sources, lieux) à partir des nœuds GEDCOM.

import { parseDate, yearLabel, type GDate } from './dates'
import { child, children, parseLines, val, type GNode } from './parse'

export type Sex = 'M' | 'F' | 'U'

export interface Citation {
  node?: GNode
  sourceId?: string
  title?: string
  page?: string
  text?: string
  quality?: string
}

export interface Media {
  file: string
  title?: string
  form?: string
  /** photo principale (_PRIM Y), utilisée comme portrait */
  primary?: boolean
  /** type de document : acte de naissance, recensement, photo… (FORM > MEDI) */
  type?: string
  /** nœud OBJE rattaché au propriétaire (individu, événement…) */
  node?: GNode
  /** enregistrement OBJE partagé (0 @O1@ OBJE) quand le média est cité par pointeur */
  record?: GNode
}

export interface GEvent {
  node: GNode
  /** documents rattachés à l'événement (acte, photo…) */
  media: Media[]
  tag: string
  label: string
  type?: string
  date?: GDate
  place?: string
  coords?: LatLon
  value?: string
  age?: string
  cause?: string
  address?: string
  notes: string[]
  citations: Citation[]
}

/** Rattachement d'une personne à une famille de parents (FAMC). */
export interface ParentLink {
  family: string
  /** nature du lien quand elle n'est pas « de naissance » : adopted, foster, step, sealing… (PEDI, _FREL/_MREL) */
  kind?: string
}

/** Relation hors filiation déclarée par ASSO : parrain, témoin, voisin… */
export interface Association {
  personId: string
  /** rôle de personId vis-à-vis de la personne de la fiche, en clair (« parrain », « témoin ») */
  role: string
  /** événement concerné (« Baptême 1850 »), si l'ASSO y est rattachée */
  context?: string
}

export interface Person {
  id: string
  given: string
  surname: string
  nickname?: string
  title?: string
  sex: Sex
  altNames: string[]
  events: GEvent[]
  birth?: GEvent
  death?: GEvent
  occupations: string[]
  famc: string[]
  fams: string[]
  /** nature de chaque famille de parents (naissance, adoption, famille d'accueil…) */
  parentLinks: ParentLink[]
  /** relations hors filiation (parrain, témoin…), déclarées sur cette personne ou sur l'autre */
  associations: Association[]
  notes: string[]
  citations: Citation[]
  media: Media[]
  birthYear?: number
  deathYear?: number
  searchKey: string
  sortKey: string
  node: GNode
}

export interface Family {
  id: string
  husb?: string
  wife?: string
  children: string[]
  events: GEvent[]
  marriage?: GEvent
  notes: string[]
  citations: Citation[]
  node: GNode
}

export interface Source {
  id: string
  title: string
  author?: string
  publication?: string
  text?: string
  notes: string[]
  node: GNode
}

export type LatLon = [number, number]

export interface PlaceRef {
  personId: string
  event: GEvent
}

export interface Database {
  /** arbre GEDCOM d'origine : source de vérité, modifiée par l'éditeur */
  roots: GNode[]
  header: Record<string, string | undefined>
  persons: Map<string, Person>
  families: Map<string, Family>
  sources: Map<string, Source>
  /** individus triés par nom puis prénom */
  personList: Person[]
  surnames: Map<string, Person[]>
  places: Map<string, PlaceRef[]>
  /** coordonnées fournies par le fichier (PLAC > MAP > LATI/LONG) */
  placeCoords: Map<string, LatLon>
  citedBy: Map<string, Set<string>>
}

export const EVENT_LABELS: Record<string, string> = {
  BIRT: 'Naissance', CHR: 'Baptême', BAPM: 'Baptême', DEAT: 'Décès', BURI: 'Inhumation', CREM: 'Crémation',
  MARR: 'Mariage', MARC: 'Contrat de mariage', MARB: 'Publication des bans', MARL: 'Licence de mariage',
  MARS: 'Accord de mariage', ENGA: 'Fiançailles', DIV: 'Divorce', DIVF: 'Demande de divorce', ANUL: 'Annulation',
  OCCU: 'Profession', RESI: 'Résidence', EDUC: 'Études', RELI: 'Religion', TITL: 'Titre', NATI: 'Nationalité',
  CENS: 'Recensement', GRAD: 'Diplôme', RETI: 'Retraite', WILL: 'Testament', PROB: 'Succession', ADOP: 'Adoption',
  CONF: 'Confirmation', FCOM: 'Première communion', BARM: 'Bar mitzvah', BASM: 'Bat mitzvah', BLES: 'Bénédiction',
  ORDN: 'Ordination', EMIG: 'Émigration', IMMI: 'Immigration', NATU: 'Naturalisation', CAST: 'Caste',
  DSCR: 'Description', PROP: 'Propriété', SSN: 'N° de sécurité sociale', IDNO: 'Identifiant', NCHI: 'Nombre d’enfants',
  NMR: 'Nombre de mariages', FACT: 'Fait', EVEN: 'Événement', _MILT: 'Service militaire', _MIL: 'Service militaire',
  _MILI: 'Service militaire', _DEG: 'Diplôme', _ELEC: 'Élection', _MDCL: 'Médical', _HEIG: 'Taille', _WEIG: 'Poids',
  CHRA: 'Baptême d’adulte', BAPL: 'Baptême (LDS)', CONL: 'Confirmation (LDS)', ENDL: 'Dotation (LDS)',
  INIL: 'Initiation (LDS)', SLGC: 'Scellement aux parents (LDS)', SLGS: 'Scellement au conjoint (LDS)',
  _DIV: 'Divorce', _SEPR: 'Séparation', _SEP: 'Séparation', _UNION: 'Union', _BIRF: 'Naissance', _FUN: 'Obsèques',
  _DCAUSE: 'Cause du décès', _NAMS: 'Homonyme', _EMPLOY: 'Emploi', _EXCM: 'Excommunication',
}

/** Rôles ASSO (RELA en 5.5.1, ROLE en 7.0) et liens de filiation (PEDI, _FREL/_MREL), en français. */
const ROLE_FR: Record<string, string> = {
  GODP: 'parrain ou marraine', GODFATHER: 'parrain', GODMOTHER: 'marraine', GODPARENT: 'parrain ou marraine',
  PARRAIN: 'parrain', MARRAINE: 'marraine', WITN: 'témoin', WITNESS: 'témoin', TEMOIN: 'témoin', 'TÉMOIN': 'témoin',
  FRIEND: 'ami', NGHBR: 'voisin', NEIGHBOR: 'voisin', CLERGY: 'ecclésiastique', OFFICIATOR: 'officiant', PRIEST: 'prêtre',
  NURSE: 'nourrice', MULTIPLE: 'naissance multiple (jumeau…)', FATH: 'père', MOTH: 'mère', PARENT: 'parent',
  HUSB: 'époux', WIFE: 'épouse', SPOU: 'conjoint', CHIL: 'enfant', INFORMANT: 'déclarant', INFORMANT_: 'déclarant',
  EMPLOYER: 'employeur', EMPLOYEE: 'employé', GUARDIAN: 'tuteur', TUTOR: 'tuteur', OTHER: 'autre relation',
  ADOPTED: 'adoption', FOSTER: 'famille d’accueil', STEP: 'beau-parent', SEALING: 'scellement (LDS)', BIRTH: 'naissance',
  NATURAL: 'naissance', BIOLOGICAL: 'naissance', PRIVATE: 'privé', UNKNOWN: 'lien inconnu', GUARDIANSHIP: 'tutelle',
}
export function roleLabel(raw: string): string {
  const key = raw.trim().toUpperCase().replace(/\s+/g, '_')
  return ROLE_FR[key] ?? raw.trim().toLowerCase()
}
/** PEDI « birth » (ou absent) et _FREL/_MREL « Natural » valent filiation de naissance. */
const isBirthLink = (kind?: string) => !kind || /^(birth|natural|biological|naissance)$/i.test(kind)

const IGNORED_INDI = new Set([
  'NAME', 'SEX', 'FAMC', 'FAMS', 'NOTE', 'SNOTE', 'SOUR', 'OBJE', 'CHAN', 'RIN', 'REFN', '_UID', 'UID', 'RFN', 'AFN', 'SUBM',
  'ASSO', 'ALIA', 'ANCI', 'DESI', 'RESN', 'EXID', 'NO', '_UPD', 'CREA', '_CREA',
])

/** Texte GEDCOM : « @@ » est l'échappement d'un « @ » littéral. */
const unescapeAt = (s: string) => s.replace(/@@/g, '@')

export function normalize(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/œ/g, 'oe').replace(/æ/g, 'ae').toLowerCase()
}

export interface PlaceParts {
  name: string
  context?: string
  full: string
}

/** « Lyon, 69123, Rhône, Auvergne-Rhône-Alpes, France » → { name: Lyon, context: Rhône } */
export function splitPlace(place: string): PlaceParts {
  const parts = place.split(',').map((p) => p.trim()).filter((p) => p && !/^\d+[A-Z]?\d*$/.test(p))
  return { name: parts[0] ?? place, context: parts[1], full: parts.join(', ') }
}

/** « N45.7578 », « W1.5 » ou « 45.7578 » → nombre signé */
function parseCoord(v?: string): number | undefined {
  if (!v) return undefined
  const m = /^\s*([NSEWO])?\s*(-?\d+(?:[.,]\d+)?)/i.exec(v)
  if (!m) return undefined
  const n = Number(m[2].replace(',', '.'))
  return m[1] && /[SWO]/i.test(m[1]) ? -n : n
}

/** Type de document : FORM > MEDI (5.5.1), FORM > TYPE (5.5) ou TYPE directement sous OBJE. */
function mediaType(obje: GNode): string | undefined {
  const file = child(obje, 'FILE')
  const form = child(file, 'FORM') ?? child(obje, 'FORM')
  return val(form, 'MEDI') ?? val(form, 'TYPE') ?? val(obje, 'TYPE') ?? val(obje, '_TYPE')
}

function parseName(node: GNode) {
  const raw = node.value.trim()
  const m = /^(.*?)\/(.*?)\/(.*)$/.exec(raw)
  let given = m ? `${m[1]} ${m[3]}`.trim() : raw
  let surname = m ? m[2].trim() : ''
  given = val(node, 'GIVN') ?? given
  surname = val(node, 'SURN') ?? surname
  return { given: given.replace(/\s+/g, ' '), surname: surname.replace(/\s+/g, ' '), nickname: val(node, 'NICK'), prefix: val(node, 'NPFX') }
}

export function parseGedcom(text: string): Database {
  return buildDatabase(parseLines(text))
}

/** Construit le modèle à partir des nœuds (appelé à nouveau après chaque modification). */
export function buildDatabase(roots: GNode[]): Database {
  const noteRecords = new Map<string, string>()
  const sources = new Map<string, Source>()
  const objects = new Map<string, Media>()

  for (const r of roots) {
    if (!r.xref) continue
    if (r.tag === 'NOTE' || r.tag === 'SNOTE') noteRecords.set(r.xref, r.value)
    else if (r.tag === 'OBJE') {
      const file = child(r, 'FILE')
      if (file) objects.set(r.xref, { file: file.value.trim(), title: val(r, 'TITL') ?? val(file, 'TITL'), form: val(file, 'FORM') ?? val(r, 'FORM'), type: mediaType(r), primary: /^y/i.test(val(r, '_PRIM') ?? ''), record: r })
    }
  }
  // NOTE en ligne ou pointeur vers une note partagée ; SNOTE : pointeur vers une note partagée (GEDCOM 7)
  const resolveNotes = (n: GNode) =>
    n.children
      .filter((x) => x.tag === 'NOTE' || x.tag === 'SNOTE')
      .map((x) => unescapeAt((x.pointer ? noteRecords.get(x.pointer) ?? '' : x.value).trim()))
      .filter(Boolean)

  for (const r of roots) {
    if (r.tag !== 'SOUR' || !r.xref) continue
    sources.set(r.xref, {
      id: r.xref,
      title: val(r, 'TITL') ?? val(r, 'ABBR') ?? r.xref,
      author: val(r, 'AUTH'),
      publication: val(r, 'PUBL'),
      text: val(r, 'TEXT'),
      notes: resolveNotes(r),
      node: r,
    })
  }

  const citedBy = new Map<string, Set<string>>()
  const citations = (n: GNode, owner: string): Citation[] =>
    children(n, 'SOUR').map((s) => {
      if (s.pointer) {
        if (!citedBy.has(s.pointer)) citedBy.set(s.pointer, new Set())
        citedBy.get(s.pointer)!.add(owner)
        const data = child(s, 'DATA')
        return {
          node: s,
          sourceId: s.pointer,
          title: sources.get(s.pointer)?.title,
          page: val(s, 'PAGE'),
          text: val(data, 'TEXT') ?? val(s, 'TEXT'),
          quality: val(s, 'QUAY'),
        }
      }
      return { node: s, title: s.value.trim() || undefined, page: val(s, 'PAGE'), text: val(s, 'TEXT') }
    })

  const media = (n: GNode): Media[] =>
    children(n, 'OBJE')
      .map((o): Media | undefined => {
        const prim = val(o, '_PRIM')
        if (o.pointer) {
          const rec = objects.get(o.pointer)
          return rec && { ...rec, node: o, primary: prim ? /^y/i.test(prim) : rec.primary }
        }
        const file = child(o, 'FILE')
        return file
          ? { file: file.value.trim(), title: val(o, 'TITL') ?? val(file, 'TITL'), form: val(file, 'FORM') ?? val(o, 'FORM'), type: mediaType(o), primary: /^y/i.test(prim ?? ''), node: o }
          : undefined
      })
      .filter((m): m is Media => !!m && !!m.file)

  /** Date d'un événement, avec sa formulation libre éventuelle (GEDCOM 7 : DATE > PHRASE). */
  const eventDate = (d: GNode | undefined): GDate | undefined => {
    const phrase = val(d, 'PHRASE')
    const date = parseDate(d?.value)
    if (!phrase) return date
    return date ? { ...date, text: `${date.text} (${phrase})` } : { raw: phrase, text: phrase, sort: 0, approx: true }
  }

  const parseEvent = (n: GNode, owner: string): GEvent => {
    const type = val(n, 'TYPE')
    let label = EVENT_LABELS[n.tag] ?? n.tag.replace(/^_/, '').toLowerCase().replace(/^./, (c) => c.toUpperCase())
    if ((n.tag === 'EVEN' || n.tag === 'FACT') && type) label = type.charAt(0).toUpperCase() + type.slice(1)
    const addr = child(n, 'ADDR')
    const map = child(child(n, 'PLAC'), 'MAP')
    const lat = parseCoord(val(map, 'LATI')), lon = parseCoord(val(map, 'LONG'))
    return {
      node: n,
      tag: n.tag,
      label,
      type,
      date: eventDate(child(n, 'DATE')),
      place: val(n, 'PLAC'),
      coords: lat !== undefined && lon !== undefined && (lat || lon) ? [lat, lon] : undefined,
      value: n.value.trim() && n.value.trim() !== 'Y' ? n.value.trim() : undefined,
      age: val(n, 'AGE'),
      cause: val(n, 'CAUS'),
      address: addr ? [addr.value, ...addr.children.map((c) => c.value)].filter(Boolean).join(', ') : undefined,
      notes: resolveNotes(n),
      citations: citations(n, owner),
      media: media(n),
    }
  }

  const isEventNode = (n: GNode) =>
    EVENT_LABELS[n.tag] !== undefined || (n.tag.startsWith('_') && n.children.some((c) => c.tag === 'DATE' || c.tag === 'PLAC'))

  const persons = new Map<string, Person>()
  const families = new Map<string, Family>()

  for (const r of roots) {
    if (r.tag === 'INDI' && r.xref) {
      const names = children(r, 'NAME')
      const main = names[0] ? parseName(names[0]) : { given: '', surname: '', nickname: undefined, prefix: undefined }
      const events = r.children.filter((c) => !IGNORED_INDI.has(c.tag) && isEventNode(c)).map((c) => parseEvent(c, r.xref!))
      const birth = events.find((e) => e.tag === 'BIRT') ?? events.find((e) => e.tag === 'CHR' || e.tag === 'BAPM')
      const death = events.find((e) => e.tag === 'DEAT') ?? events.find((e) => e.tag === 'BURI' || e.tag === 'CREM')
      const sexVal = val(r, 'SEX')?.toUpperCase()
      const p: Person = {
        id: r.xref,
        given: main.given,
        surname: main.surname,
        nickname: main.nickname,
        title: main.prefix ?? events.find((e) => e.tag === 'TITL')?.value,
        sex: sexVal === 'M' || sexVal === 'F' ? sexVal : 'U',
        altNames: names.slice(1).map((n) => n.value.replace(/\//g, '').trim()),
        events,
        birth,
        death,
        occupations: [...new Set(events.filter((e) => e.tag === 'OCCU' && e.value).map((e) => e.value!))],
        famc: children(r, 'FAMC').map((c) => c.pointer!).filter(Boolean),
        fams: children(r, 'FAMS').map((c) => c.pointer!).filter(Boolean),
        parentLinks: children(r, 'FAMC')
          .filter((c) => c.pointer)
          .map((c) => ({ family: c.pointer!, kind: val(c, 'PEDI') })),
        associations: [],
        notes: resolveNotes(r),
        citations: citations(r, r.xref),
        media: media(r),
        birthYear: birth?.date?.year,
        deathYear: death?.date?.year,
        searchKey: '',
        sortKey: '',
        node: r,
      }
      p.searchKey = normalize([p.given, p.surname, p.nickname, ...p.altNames, p.birthYear, p.deathYear, ...p.occupations].filter(Boolean).join(' '))
      p.sortKey = normalize(`${p.surname || '~'} ${p.given}`)
      persons.set(p.id, p)
    } else if (r.tag === 'FAM' && r.xref) {
      const events = r.children.filter(isEventNode).map((c) => parseEvent(c, r.xref!))
      families.set(r.xref, {
        id: r.xref,
        husb: child(r, 'HUSB')?.pointer,
        wife: child(r, 'WIFE')?.pointer,
        children: children(r, 'CHIL').map((c) => c.pointer!).filter(Boolean),
        events,
        marriage: events.find((e) => e.tag === 'MARR'),
        notes: resolveNotes(r),
        citations: citations(r, r.xref),
        node: r,
      })
    }
  }

  // Liens réciproques : certains exports ne renseignent que FAM→CHIL ou que INDI→FAMC
  for (const f of families.values()) {
    for (const cid of f.children) {
      const c = persons.get(cid)
      if (c && !c.famc.includes(f.id)) c.famc.push(f.id)
    }
    for (const sid of [f.husb, f.wife]) {
      const s = sid ? persons.get(sid) : undefined
      if (s && !s.fams.includes(f.id)) s.fams.push(f.id)
    }
  }
  for (const p of persons.values()) {
    for (const fid of p.famc) {
      const f = families.get(fid)
      if (f && !f.children.includes(p.id)) f.children.push(p.id)
      if (!p.parentLinks.some((l) => l.family === fid)) p.parentLinks.push({ family: fid })
    }
    // Conjoint cité par INDI→FAMS mais absent de la famille (HUSB/WIFE manquant) : on le place dans la case libre
    for (const fid of p.fams) {
      const f = families.get(fid)
      if (!f || f.husb === p.id || f.wife === p.id) continue
      const husbFree = !f.husb || !persons.has(f.husb), wifeFree = !f.wife || !persons.has(f.wife)
      if (husbFree && (p.sex !== 'F' || !wifeFree)) f.husb = p.id
      else if (wifeFree) f.wife = p.id
    }
  }

  // Nature du lien parent-enfant notée côté famille (Family Tree Maker, Ancestry : CHIL > _FREL / _MREL)
  for (const f of families.values()) {
    for (const ch of children(f.node, 'CHIL')) {
      const kinds = [val(ch, '_FREL'), val(ch, '_MREL')].filter((k) => k && !isBirthLink(k))
      const link = ch.pointer ? persons.get(ch.pointer)?.parentLinks.find((l) => l.family === f.id) : undefined
      if (link && !link.kind && kinds.length) link.kind = kinds[0]
    }
  }

  // Relations ASSO : sur la personne (« X est son parrain ») et, en retour, sur la personne citée (« parrain de Y »)
  const associate = (p: Person, asso: GNode, context?: string) => {
    const other = asso.pointer ? persons.get(asso.pointer) : undefined
    if (!other || other.id === p.id) return
    let role = roleLabel(val(asso, 'RELA') ?? val(asso, 'ROLE') ?? val(asso, 'TYPE') ?? 'relation')
    // Rôle neutre précisé par le sexe de la personne citée
    if (role === 'parrain ou marraine' && other.sex !== 'U') role = other.sex === 'M' ? 'parrain' : 'marraine'
    p.associations.push({ personId: other.id, role, context })
    // Vue depuis la personne citée : elle est le parrain de p → p est son filleul ; sinon « témoin pour »
    const reverse = /^(parrain|marraine)/.test(role) ? (p.sex === 'M' ? 'filleul' : p.sex === 'F' ? 'filleule' : 'filleul ou filleule') : `${role} pour`
    if (!other.associations.some((a) => a.personId === p.id && a.role === reverse && a.context === context))
      other.associations.push({ personId: p.id, role: reverse, context })
  }
  const eventContext = (e: GEvent) => [e.label, yearLabel(e.date)].filter(Boolean).join(' ')
  for (const p of persons.values()) {
    children(p.node, 'ASSO').forEach((a) => associate(p, a))
    // GEDCOM 7 (et certains logiciels) : ASSO dans un événement, avec son rôle (témoin du baptême…)
    for (const e of p.events) children(e.node, 'ASSO').forEach((a) => associate(p, a, eventContext(e)))
  }
  // Témoins d'un mariage (ASSO sous l'événement du couple) : rattachés aux deux conjoints
  for (const f of families.values()) {
    for (const e of f.events) {
      for (const a of children(e.node, 'ASSO')) {
        for (const sid of [f.husb, f.wife]) {
          const sp = sid ? persons.get(sid) : undefined
          if (sp) associate(sp, a, eventContext(e))
        }
      }
    }
  }
  // Enfants triés par date de naissance
  for (const f of families.values()) {
    f.children.sort((a, b) => (persons.get(a)?.birth?.date?.sort || 9e9) - (persons.get(b)?.birth?.date?.sort || 9e9))
  }

  const personList = [...persons.values()].sort((a, b) => a.sortKey.localeCompare(b.sortKey) || (a.birthYear ?? 9999) - (b.birthYear ?? 9999))

  const surnames = new Map<string, Person[]>()
  for (const p of personList) {
    const key = p.surname.toUpperCase() || '(sans nom)'
    if (!surnames.has(key)) surnames.set(key, [])
    surnames.get(key)!.push(p)
  }

  const places = new Map<string, PlaceRef[]>()
  const placeCoords = new Map<string, LatLon>()
  const addPlace = (personId: string, e: GEvent) => {
    if (!e.place) return
    const key = splitPlace(e.place).full
    if (e.coords && !placeCoords.has(key)) placeCoords.set(key, e.coords)
    if (!places.has(key)) places.set(key, [])
    places.get(key)!.push({ personId, event: e })
  }
  for (const p of persons.values()) p.events.forEach((e) => addPlace(p.id, e))
  for (const f of families.values()) {
    const owner = f.husb ?? f.wife
    if (owner) f.events.forEach((e) => addPlace(owner, e))
  }

  const head = roots.find((r) => r.tag === 'HEAD')
  const headSour = child(head, 'SOUR')
  const header = {
    source: val(headSour, 'NAME') ?? headSour?.value.trim(),
    version: val(headSour, 'VERS'),
    date: val(head, 'DATE'),
    gedcom: val(child(head, 'GEDC'), 'VERS'),
    charset: val(head, 'CHAR'),
    file: val(head, 'FILE'),
    placeForm: val(child(head, 'PLAC'), 'FORM'),
  }

  return { roots, header, persons, families, sources, personList, surnames, places, placeCoords, citedBy }
}

// ——— Aides de navigation ———

/** Famille de parents principale : celle de naissance quand la personne en a plusieurs (adoption, famille d'accueil…). */
export function parentsOf(db: Database, p: Person) {
  const birthLink = p.parentLinks.find((l) => isBirthLink(l.kind) && db.families.has(l.family))
  const f = (birthLink ? db.families.get(birthLink.family) : undefined) ?? p.famc.map((id) => db.families.get(id)).find(Boolean)
  return {
    family: f,
    father: f?.husb ? db.persons.get(f.husb) : undefined,
    mother: f?.wife ? db.persons.get(f.wife) : undefined,
  }
}

/**
 * Frères et sœurs : d'abord ceux des mêmes parents (ordre de la famille), puis les demi-frères et demi-sœurs,
 * enfants d'une autre union du père ou de la mère (triés par naissance).
 */
/** Autres familles de parents (adoptive, d'accueil, par remariage…), avec la nature du lien en clair. */
export function otherParentsOf(db: Database, p: Person) {
  const main = parentsOf(db, p).family
  return p.parentLinks
    .filter((l) => l.family !== main?.id && db.families.has(l.family))
    .map((l) => {
      const f = db.families.get(l.family)!
      return {
        family: f,
        kind: l.kind ? roleLabel(l.kind) : 'autre famille',
        father: f.husb ? db.persons.get(f.husb) : undefined,
        mother: f.wife ? db.persons.get(f.wife) : undefined,
      }
    })
}

export function siblingsOf(db: Database, p: Person): Person[] {
  const ids = new Set<string>()
  for (const fid of p.famc) db.families.get(fid)?.children.forEach((c) => c !== p.id && ids.add(c))
  const full = [...ids].map((id) => db.persons.get(id)!).filter(Boolean)

  const half: Person[] = []
  for (const fid of p.famc) {
    const f = db.families.get(fid)
    for (const parentId of [f?.husb, f?.wife]) {
      const parent = parentId ? db.persons.get(parentId) : undefined
      for (const other of parent?.fams ?? []) {
        if (p.famc.includes(other)) continue
        for (const c of db.families.get(other)?.children ?? []) {
          const s = db.persons.get(c)
          if (s && c !== p.id && !ids.has(c)) {
            ids.add(c)
            half.push(s)
          }
        }
      }
    }
  }
  half.sort((a, b) => (a.birth?.date?.sort || 9e9) - (b.birth?.date?.sort || 9e9))
  return [...full, ...half]
}

/** Demi-frère ou demi-sœur : parent commun (« father » ou « mother ») ; undefined si mêmes parents ou sans lien. */
export function halfSiblingVia(db: Database, p: Person, s: Person): 'father' | 'mother' | undefined {
  if (p.famc.some((f) => s.famc.includes(f))) return undefined
  const mine = parentsOf(db, p), theirs = parentsOf(db, s)
  if (mine.father && (mine.father === theirs.father || mine.father === theirs.mother)) return 'father'
  if (mine.mother && (mine.mother === theirs.mother || mine.mother === theirs.father)) return 'mother'
  return undefined
}

export function unionsOf(db: Database, p: Person) {
  return p.fams
    .map((fid) => db.families.get(fid))
    .filter((f): f is Family => !!f)
    .sort((a, b) => (a.marriage?.date?.sort || 9e9) - (b.marriage?.date?.sort || 9e9))
    .map((f) => {
      const spouseId = f.husb === p.id ? f.wife : f.husb
      return {
        family: f,
        spouse: spouseId ? db.persons.get(spouseId) : undefined,
        children: f.children.map((c) => db.persons.get(c)).filter((c): c is Person => !!c),
      }
    })
}

export interface InLaw {
  person: Person
  /** lien en clair : « belle-mère · mère de Marie » */
  hint: string
}

export interface InLawGroup {
  title: string
  items: InLaw[]
}

const bySex = (p: Person, m: string, f: string, u: string) => (p.sex === 'M' ? m : p.sex === 'F' ? f : u)
const firstName = (p: Person) => p.given.split(/\s+/)[0] || fullName(p)

/**
 * Belle-famille d'une personne, déduite des familles (un GEDCOM ne l'enregistre jamais directement) :
 * beaux-parents, conjoints des parents (remariage), beaux-frères et belles-sœurs, gendres et belles-filles.
 * Une personne n'apparaît qu'une fois, et jamais si elle est déjà un proche direct (parent, frère ou sœur, conjoint, enfant).
 */
export function inLawsOf(db: Database, p: Person): InLawGroup[] {
  const { father, mother } = parentsOf(db, p)
  const siblings = siblingsOf(db, p)
  const unions = unionsOf(db, p)
  const spouses = unions.map((u) => u.spouse).filter((s): s is Person => !!s)
  const kids = unions.flatMap((u) => u.children)

  const seen = new Set<string>([p.id, ...[father, mother, ...siblings, ...spouses, ...kids].filter((x): x is Person => !!x).map((x) => x.id)])
  const group = (title: string, list: [Person | undefined, string][]): InLawGroup => {
    const items: InLaw[] = []
    for (const [person, hint] of list) {
      if (!person || seen.has(person.id)) continue
      seen.add(person.id)
      items.push({ person, hint })
    }
    return { title, items }
  }
  // Avec plusieurs conjoints, on précise de qui il s'agit
  const of = (s: Person) => (spouses.length > 1 ? ` · par ${firstName(s)}` : '')

  const parentsInLaw = group(
    'Beaux-parents',
    spouses.flatMap((s) => {
      const pp = parentsOf(db, s)
      return [
        [pp.father, `beau-père${of(s)}`],
        [pp.mother, `belle-mère${of(s)}`],
      ] as [Person | undefined, string][]
    }),
  )

  const stepParents = group(
    'Conjoints des parents',
    [father, mother]
      .filter((par): par is Person => !!par)
      .flatMap((par) =>
        unionsOf(db, par)
          .map((u) => u.spouse)
          .filter((s): s is Person => !!s && s.id !== father?.id && s.id !== mother?.id)
          .map((s) => [s, `${bySex(s, 'beau-père', 'belle-mère', 'beau-parent')} · ${bySex(s, 'époux', 'épouse', 'conjoint')} ${par === father ? 'du père' : 'de la mère'}`] as [Person, string]),
      ),
  )

  const siblingsInLaw = group('Beaux-frères et belles-sœurs', [
    ...spouses.flatMap((s) =>
      siblingsOf(db, s).map(
        (b) =>
          [
            b,
            `${bySex(b, 'beau-frère', 'belle-sœur', 'beau-frère ou belle-sœur')} · ${halfSiblingVia(db, s, b) ? 'demi-' : ''}${bySex(b, 'frère', 'sœur', 'frère ou sœur')} de ${firstName(s)}`,
          ] as [Person, string],
      ),
    ),
    ...siblings.flatMap((b) =>
      unionsOf(db, b)
        .map((u) => u.spouse)
        .filter((s): s is Person => !!s)
        .map((s) => [s, `${bySex(s, 'beau-frère', 'belle-sœur', 'beau-frère ou belle-sœur')} · ${bySex(s, 'époux', 'épouse', 'conjoint')} de ${firstName(b)}`] as [Person, string]),
    ),
  ])

  const childrenInLaw = group(
    'Gendres et belles-filles',
    kids.flatMap((c) =>
      unionsOf(db, c)
        .map((u) => u.spouse)
        .filter((s): s is Person => !!s)
        .map((s) => [s, `${bySex(s, 'gendre', 'belle-fille', 'conjoint d’un enfant')} · ${bySex(s, 'époux', 'épouse', 'conjoint')} de ${firstName(c)}`] as [Person, string]),
    ),
  )

  return [parentsInLaw, stepParents, siblingsInLaw, childrenInLaw].filter((g) => g.items.length)
}

export function fullName(p: Person): string {
  return [p.given, p.surname].filter(Boolean).join(' ') || '(sans nom)'
}

export function lifespan(p: Person): string {
  const b = p.birthYear, d = p.deathYear
  if (b === undefined && d === undefined) return ''
  const fmt = (y: number | undefined, e?: GEvent) => (y === undefined ? '?' : yearLabel(e?.date) ?? String(y))
  // Sans décès connu (personne vivante) : l'année de naissance seule, sans tiret
  if (d === undefined && !p.death) return fmt(b, p.birth)
  return `${fmt(b, p.birth)} – ${fmt(d, p.death)}`
}

export function ageAt(p: Person, date?: GDate): number | undefined {
  const b = p.birth?.date
  if (!b?.year || !date?.year) return undefined
  let age = date.year - b.year
  const bm = Math.floor((b.sort % 10000) / 100), bd = b.sort % 100
  const dm = Math.floor((date.sort % 10000) / 100), dd = date.sort % 100
  if (bm && dm && (dm < bm || (dm === bm && bd && dd && dd < bd))) age--
  return age >= 0 && age < 130 ? age : undefined
}
