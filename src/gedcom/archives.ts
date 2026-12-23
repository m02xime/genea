// Où lire les registres en ligne : le site officiel des archives dont dépend chaque commune.
// Un lieu dont le département n'est pas sûr reste « à préciser » : aucune adresse n'est devinée.

import type { Act } from './research'
import { normalize, splitPlace } from './model'

/** Jour où les adresses et les fermetures ont été relevées. */
export const SITES_CHECKED = '23 décembre 2026'
/** Un acte devient en général consultable en ligne après ce délai. */
export const PUBLIC_AFTER = 75

export interface ArchiveSite {
  key: string
  title: string
  url?: string
  /** ce qu'il faut savoir avant d'y aller */
  note?: string
  /** registres coupés lors du relevé */
  closed?: boolean
}

/** code|article|nom|adresse */
const DEPARTMENTS = `
01|de l’|Ain|https://www.archives.ain.fr/
02|de l’|Aisne|https://archives.aisne.fr/
03|de l’|Allier|https://archives.allier.fr/
04|des |Alpes-de-Haute-Provence|https://www.archives04.fr/
05|des |Hautes-Alpes|https://archives.hautes-alpes.fr/
06|des |Alpes-Maritimes|https://archives06.fr/
07|de l’|Ardèche|https://archives.ardeche.fr/
08|des |Ardennes|https://archives.cd08.fr/
09|de l’|Ariège|https://archives.ariege.fr/
10|de l’|Aube|https://www.archives-aube.fr/
11|de l’|Aude|https://archivesdepartementales.aude.fr/
12|de l’|Aveyron|https://archives.aveyron.fr/
13|des |Bouches-du-Rhône|https://www.archives13.fr/
14|du |Calvados|https://archives.calvados.fr/
15|du |Cantal|https://archives.cantal.fr/
16|de la |Charente|https://lasource.archives.lacharente.fr/
17|de la |Charente-Maritime|https://archives.charente-maritime.fr/
18|du |Cher|https://www.archives18.fr/
19|de la |Corrèze|https://www.archives.correze.fr/
2A|de |Corse-du-Sud|https://archives.isula.corsica/
2B|de |Haute-Corse|https://archives.isula.corsica/
21|de la |Côte-d’Or|https://archives.cotedor.fr/v2/site/AD21/Accueil
22|des |Côtes-d’Armor|https://archives.cotesdarmor.fr/
23|de la |Creuse|https://archives.creuse.fr/
24|de la |Dordogne|https://archives.dordogne.fr/
25|du |Doubs|https://archives.doubs.fr/
26|de la |Drôme|https://archives.ladrome.fr/
27|de l’|Eure|https://archives.eure.fr/
28|d’|Eure-et-Loir|https://archives28.fr/
29|du |Finistère|https://archives.finistere.fr/
30|du |Gard|https://archives.gard.fr/accueil.html
31|de la |Haute-Garonne|https://archives.haute-garonne.fr/
32|du |Gers|https://www.archives32.fr/
33|de la |Gironde|https://archives.gironde.fr/
34|de l’|Hérault|https://archives-pierresvives.herault.fr/
35|d’|Ille-et-Vilaine|https://archives.ille-et-vilaine.fr/
36|de l’|Indre|https://www.archives36.fr/
37|d’|Indre-et-Loire|https://archives.touraine.fr/
38|de l’|Isère|https://archives.isere.fr/
39|du |Jura|https://archives39.fr/
40|des |Landes|https://archives.landes.fr/
41|de |Loir-et-Cher|https://www.archives41.fr/
42|de la |Loire|https://archives.loire.fr/
43|de la |Haute-Loire|https://www.archives43.fr/
44|de la |Loire-Atlantique|https://archives.loire-atlantique.fr/
45|du |Loiret|https://www.archives-loiret.fr/
46|du |Lot|https://archives.lot.fr/
47|de |Lot-et-Garonne|https://archivesdepartementales.lotetgaronne.fr/accueil
48|de la |Lozère|https://archives.lozere.fr/
49|de |Maine-et-Loire|https://archives.maine-et-loire.fr/
50|de la |Manche|https://www.archives-manche.fr/
51|de la |Marne|https://archives.marne.fr/
52|de la |Haute-Marne|https://archives.haute-marne.fr/
53|de la |Mayenne|https://archives.lamayenne.fr/
54|de |Meurthe-et-Moselle|https://archives.meurthe-et-moselle.fr/
55|de la |Meuse|https://archives.meuse.fr/
56|du |Morbihan|https://patrimoines-archives.morbihan.fr/
57|de la |Moselle|https://www.archives57.com/
58|de la |Nièvre|https://archives.nievre.fr/
59|du |Nord|https://archivesdepartementales.lenord.fr/
60|de l’|Oise|https://archives.oise.fr/
61|de l’|Orne|https://archives.orne.fr/
62|du |Pas-de-Calais|https://www.archivespasdecalais.fr/archives-numerisees
63|du |Puy-de-Dôme|https://www.archivesdepartementales.puy-de-dome.fr/
64|des |Pyrénées-Atlantiques|http://earchives.le64.fr/
65|des |Hautes-Pyrénées|https://archivesenligne65.fr/
66|des |Pyrénées-Orientales|https://www.ledepartement66.fr/lesarchivesenligne/
67|du |Bas-Rhin|https://archives67.alsace.eu/
68|du |Haut-Rhin|https://archives68.alsace.eu/
69|du |Rhône|https://archives.rhone.fr/
70|de la |Haute-Saône|https://archives.haute-saone.fr/
71|de |Saône-et-Loire|https://www.archives71.fr/
72|de la |Sarthe|https://archives.sarthe.fr/
73|de la |Savoie|https://archives.savoie.fr/
74|de la |Haute-Savoie|https://archives.hautesavoie.fr/
75|de |Paris|https://archives.paris.fr/
76|de la |Seine-Maritime|https://www.archivesdepartementales76.net/
77|de |Seine-et-Marne|https://archives.seine-et-marne.fr/fr
78|des |Yvelines|https://archives.yvelines.fr/
79|des |Deux-Sèvres|https://archives-deux-sevres-vienne.fr/
80|de la |Somme|https://archives.somme.fr/
81|du |Tarn|https://archives.tarn.fr/accueil
82|de |Tarn-et-Garonne|http://www.archives82.fr/
83|du |Var|https://archives.var.fr/
84|de |Vaucluse|https://memento.vaucluse.fr/
85|de la |Vendée|https://archives.vendee.fr/
86|de la |Vienne|https://archives-deux-sevres-vienne.fr/
87|de la |Haute-Vienne|https://archives.haute-vienne.fr/
88|des |Vosges|https://archives.vosges.fr/
89|de l’|Yonne|https://archives.yonne.fr/
90|du |Territoire de Belfort|https://archives.territoiredebelfort.fr/
91|de l’|Essonne|https://archives.essonne.fr/
92|des |Hauts-de-Seine|https://archives.hauts-de-seine.fr/
93|de la |Seine-Saint-Denis|https://archives.seinesaintdenis.fr/
94|du |Val-de-Marne|https://archives.valdemarne.fr/
95|du |Val-d’Oise|https://archives.valdoise.fr/
971|de la |Guadeloupe|https://www.archivesguadeloupe.fr/
972|de la |Martinique|https://www.patrimoines-martinique.org/
973|de la |Guyane|anom:GUYANE
974|de |La Réunion|anom:REUNION
976|de |Mayotte|anom:MAYOTTE`

const ANOM = 'http://anom.archivesnationales.culture.gouv.fr/caomec2/recherche.php?territoire='
const OVERSEAS_NOTE = 'Les registres sont sur le site des Archives nationales d’outre-mer.'

const NOTES: Record<string, Pick<ArchiveSite, 'note' | 'closed'>> = {
  24: { closed: true, note: 'Site fermé après des cyberattaques, sans date de retour.' },
  62: { closed: true, note: 'Registres numérisés coupés depuis octobre 2026, sans date de retour.' },
  66: { closed: true, note: 'Archives en ligne en maintenance, retour annoncé pour janvier 2027.' },
  75: { note: 'Les registres d’avant 1860 ont brûlé en 1871 ; une partie a été reconstituée.' },
  971: { note: 'Les Archives nationales d’outre-mer en ont aussi une copie en ligne.' },
  972: { note: 'Les Archives nationales d’outre-mer en ont aussi une copie en ligne.' },
}

const SITES = new Map<string, ArchiveSite>()
/** mot simplifié (« seinemaritime ») → code du département */
const BY_NAME = new Map<string, string>()
const plain = (s: string) => normalize(s).replace(/[^a-z]/g, '')

for (const line of DEPARTMENTS.trim().split('\n')) {
  const [code, article, name, url] = line.split('|')
  const overseas = url.startsWith('anom:')
  SITES.set(code, {
    key: code,
    title: code === '75' ? 'Archives de Paris' : `Archives départementales ${article}${name} (${code})`,
    url: overseas ? ANOM + url.slice(5) : url,
    ...(overseas && { note: OVERSEAS_NOTE }),
    ...NOTES[code],
  })
  BY_NAME.set(plain(name), code)
}
/** Anciens noms ; ceux qui couvrent plusieurs départements d'aujourd'hui (Seine-et-Oise, Seine) n'y sont pas. */
const FORMER: Record<string, string> = {
  'Basses-Alpes': '04', 'Charente-Inférieure': '17', 'Côtes-du-Nord': '22', 'Loire-Inférieure': '44', 'Basses-Pyrénées': '64',
  'Seine-Inférieure': '76', Meurthe: '54', Réunion: '974', 'Île de La Réunion': '974', 'Île Bourbon': '974', 'Guyane française': '973',
  // Un seul site pour toute l'île
  Corse: '2A',
}
for (const [name, code] of Object.entries(FORMER)) BY_NAME.set(plain(name), code)

const COUNTRIES: [string[], ArchiveSite][] = [
  [['Algérie'], { key: 'DZ', title: 'Algérie', url: `${ANOM}ALGERIE`, note: `${OVERSEAS_NOTE} Ils couvrent l’état civil européen, à partir de 1830.` }],
  [['Belgique'], { key: 'BE', title: 'Belgique : Archives de l’État', url: 'https://genealogie.arch.be/', note: 'Site gratuit, qui demande de créer un compte.' }],
  [['Italie'], { key: 'IT', title: 'Italie : Archives d’État', url: 'https://antenati.cultura.gov.it/', note: 'Site gratuit. Toutes les provinces n’y sont pas.' }],
  [['Luxembourg'], { key: 'LU', title: 'Luxembourg : registres paroissiaux', url: 'https://data.matricula-online.eu/de/LU/luxemburg/', note: 'L’état civil n’est pas sur ce site.' }],
  [['Nouvelle-Calédonie'], { key: 'NC', title: 'Nouvelle-Calédonie', url: `${ANOM}NOUVELLE-CALEDONIE`, note: OVERSEAS_NOTE }],
  [['Saint-Pierre-et-Miquelon'], { key: 'PM', title: 'Saint-Pierre-et-Miquelon', url: `${ANOM}SAINT-PIERRE-ET-MIQUELON`, note: OVERSEAS_NOTE }],
]
const ABROAD = new Set(
  ['Allemagne', 'Angleterre', 'Argentine', 'Arménie', 'Australie', 'Autriche', 'Brésil', 'Cameroun', 'Canada', 'Chili', 'Chine', 'Danemark', 'Écosse', 'Égypte', 'Espagne', 'États-Unis',
    'Grèce', 'Hongrie', 'Inde', 'Irlande', 'Israël', 'Liban', 'Madagascar', 'Maroc', 'Mexique', 'Monaco', 'Norvège', 'Pays-Bas', 'Pologne', 'Portugal', 'République tchèque', 'Roumanie', 'Royaume-Uni',
    'Russie', 'Sénégal', 'Suède', 'Suisse', 'Syrie', 'Tchéquie', 'Tunisie', 'Turquie', 'Ukraine', 'USA', 'Vietnam'].map(plain),
)
const BY_COUNTRY = new Map(COUNTRIES.flatMap(([names, site]) => names.map((n) => [plain(n), site] as const)))

export const TOWN_HALLS: ArchiveSite = { key: 'mairies', title: 'À demander à la mairie', note: `Des actes de moins de ${PUBLIC_AFTER} ans, en général absents des sites d’archives.` }
export const UNPLACED: ArchiveSite = { key: 'preciser', title: 'Département à préciser', note: 'Le lieu ne dit pas de quel département il dépend, ou son pays n’a pas de site connu ici. Complétez-le (« Rouen, Seine-Maritime ») pour le ranger.' }
export const NOWHERE: ArchiveSite = { key: 'nulle-part', title: 'Lieu inconnu', note: 'Rien ne dit encore dans quelle commune chercher ces actes.' }

const known = new Map<string, ArchiveSite>()

/** Site des archives dont dépend un lieu écrit comme dans l'arbre. */
export function siteOf(place: string | undefined): ArchiveSite {
  if (!place?.trim()) return NOWHERE
  let site = known.get(place)
  if (!site) known.set(place, (site = findSite(place)))
  return site
}

function findSite(place: string): ArchiveSite {
  const parts = place.split(',').map((x) => x.trim()).filter(Boolean)
  const last = plain(parts[parts.length - 1])
  // « Luxembourg » seul est aussi une ville du pays ; « Luxembourg, Belgique » est une province belge : le pays est en dernier
  const country = BY_COUNTRY.get(last)
  if (country) return country
  // Ailleurs, un code postal ou un canton (« Jura, Suisse ») ne désigne pas un département
  if (ABROAD.has(last)) return UNPLACED
  // « Rouen (76) », « Rouen (Seine-Maritime) »
  const inside = /\(([^)]+)\)/.exec(place)?.[1].trim()
  const byCode = (code: string | undefined) => (code ? SITES.get(code.toUpperCase()) : undefined)
  const bracket = inside && (byCode(inside) ?? byCode(BY_NAME.get(plain(inside))))
  if (bracket) return bracket
  // Le nom du département est plus sûr qu'un code ; la commune elle-même (« Lot », « Vienne ») n'est pas un département
  for (const x of parts.slice(1)) {
    const site = byCode(BY_NAME.get(plain(x)))
    if (site) return site
  }
  if (plain(parts[0]) === 'paris' && (parts.length === 1 || last === 'france' || /\b75\d{3}\b/.test(place))) return SITES.get('75')!
  // Sans pays, ou en France : code INSEE ou postal, numéro du département
  for (const x of parts.slice(1)) {
    const m = /^(?:(97[1-6])\d{2}|(2[AB])\d{3}|(\d{2})\d{3})$/i.exec(x)
    const code = m ? m[1] ?? m[2] ?? (m[3] === '20' ? '2A' : m[3]) : /^(\d{2}|2[AB]|97[1-6])$/i.test(x) ? x : undefined
    const site = byCode(code)
    if (site) return site
  }
  return UNPLACED
}

export interface SiteRow<T> {
  site: ArchiveSite
  count: number
  towns: { name: string; rows: T[] }[]
}

const yearOf = (a: Act) => a.when.min ?? a.when.max

/** Un acte est trop récent pour être en ligne si toute sa période l'est. */
const isRecent = (a: Act) => a.when.min !== undefined && a.when.min > new Date().getFullYear() - PUBLIC_AFTER

const RANK = (s: ArchiveSite) => (s === NOWHERE ? 4 : s === UNPLACED ? 3 : s === TOWN_HALLS ? 2 : s.closed ? 1 : 0)

/** Actes encore à chercher, par site puis par commune : les sites où il y a le plus à trouver d'abord. */
export function bySite<T extends { act: Act }>(rows: T[]): SiteRow<T>[] {
  const sites = new Map<ArchiveSite, Map<string, { name: string; rows: T[] }>>()
  for (const row of rows) {
    if (row.act.closed) continue
    const own = siteOf(row.act.place)
    const site = isRecent(row.act) && own !== NOWHERE && !BY_ABROAD.has(own) ? TOWN_HALLS : own
    let towns = sites.get(site)
    if (!towns) sites.set(site, (towns = new Map()))
    const name = row.act.place ? splitPlace(row.act.place).name.replace(/\s*\([^)]*\)$/, '') : ''
    const town = towns.get(normalize(name))
    if (town) town.rows.push(row)
    else towns.set(normalize(name), { name, rows: [row] })
  }
  const order = ['naissance', 'mariage', 'deces']
  return [...sites]
    .map(([site, towns]) => {
      const list = [...towns.values()].sort((a, b) => b.rows.length - a.rows.length || a.name.localeCompare(b.name, 'fr'))
      // Dans une commune, l'ordre des registres
      for (const t of list) t.rows.sort((a, b) => order.indexOf(a.act.kind) - order.indexOf(b.act.kind) || (yearOf(a.act) ?? 9999) - (yearOf(b.act) ?? 9999))
      return { site, towns: list, count: list.reduce((n, t) => n + t.rows.length, 0) }
    })
    .sort((a, b) => RANK(a.site) - RANK(b.site) || b.count - a.count)
}
const BY_ABROAD = new Set(COUNTRIES.map(([, site]) => site))
