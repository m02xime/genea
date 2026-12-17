// Textes GEDCOM : échappement du « @ », textes HTML (GEDCOM 7 : MIME text/html), chemins de fichiers, âges.

import { val, type GNode } from './parse'

/**
 * « @@ » représente un « @ » littéral : partout dans la valeur jusqu'en 5.5.1,
 * seulement en début de ligne en GEDCOM 7 (où un « @@ » au milieu du texte est à garder tel quel).
 */
export const unescapeAt = (s: string, v7: boolean) => (v7 ? s.replace(/^@@/gm, '@') : s.replace(/@@/g, '@'))

/** Un texte saisi qui commence par « @ » serait relu comme un pointeur : il est doublé (valable dans toutes les versions). */
export const escapeAt = (s: string) => s.replace(/^@/gm, '@@')

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', laquo: '«', raquo: '»', hellip: '…', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', eacute: 'é', egrave: 'è', ecirc: 'ê', agrave: 'à', acirc: 'â', ccedil: 'ç', ocirc: 'ô', ucirc: 'û', ugrave: 'ù', icirc: 'î', iuml: 'ï', euml: 'ë', oelig: 'œ', deg: '°' }

/** Texte HTML (notes et transcriptions GEDCOM 7) ramené à du texte simple : paragraphes, retours à la ligne, listes. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/\s*\n\s*/g, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n• ')
    .replace(/<\/(p|div|h[1-6]|tr|ul|ol|table|blockquote)\s*>/gi, '\n\n')
    .replace(/<\/(td|th)\s*>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, code: string) => {
      if (code[0] !== '#') return ENTITIES[code.toLowerCase()] ?? all
      const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1))
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all
    })
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

const isHtml = (n: GNode) => /^text\/html\b/i.test(val(n, 'MIME') ?? '')

/** Texte lisible d'une balise de texte (NOTE, SNOTE, TEXT) : « @@ » rétabli, HTML converti quand MIME le déclare. */
export function textOf(n: GNode, v7: boolean): string {
  const raw = unescapeAt(n.value, v7).trim()
  return isHtml(n) ? htmlToText(raw) : raw
}

/**
 * Valeur d'un FILE → chemin de fichier ou adresse web.
 * En GEDCOM 7 c'est une référence d'URL : chemin relatif encodé (« media/Jean%20Dupont.jpg ») ou « file:///C:/… ».
 * Les adresses web (https…) et les chemins des versions précédentes sont gardés tels quels.
 */
export function filePath(value: string, v7: boolean): string {
  let v = value.trim()
  const local = /^file:(\/\/[^/]*)?/i.exec(v)
  if (local) v = v.slice(local[0].length).replace(/^\/+([a-z]:)/i, '$1')
  else if (!v7 || /^[a-z][a-z0-9+.-]*:/i.test(v)) return v
  try {
    return decodeURIComponent(v)
  } catch {
    return v
  }
}

const AGE_WORDS: Record<string, string> = { CHILD: 'enfant', INFANT: 'nourrisson', STILLBORN: 'mort-né' }
const AGE_UNITS: Record<string, [string, string]> = { y: ['an', 'ans'], m: ['mois', 'mois'], w: ['semaine', 'semaines'], d: ['jour', 'jours'] }

/** « > 69y 9m » → « plus de 69 ans 9 mois » ; une valeur non reconnue est rendue telle quelle. */
export function formatAge(raw: string): string {
  const s = raw.trim()
  const word = AGE_WORDS[s.toUpperCase()]
  if (word) return word
  const m = /^([<>])?\s*((?:\d+\s*[ymwd]\s*)+)$/i.exec(s)
  if (!m) return s
  const parts = [...m[2].matchAll(/(\d+)\s*([ymwd])/gi)].map(([, n, u]) => `${Number(n)} ${AGE_UNITS[u.toLowerCase()][Number(n) > 1 ? 1 : 0]}`)
  return [m[1] === '<' ? 'moins de' : m[1] === '>' ? 'plus de' : '', ...parts].filter(Boolean).join(' ')
}

const MIME: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp',
  svg: 'image/svg+xml', avif: 'image/avif', tif: 'image/tiff', tiff: 'image/tiff', pdf: 'application/pdf',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', txt: 'text/plain',
}

/** Type MIME d'après l'extension (FORM en GEDCOM 7, type des fichiers d'une archive). */
export const mimeOfExt = (ext: string) => MIME[ext.toLowerCase()] ?? 'application/octet-stream'
