// Décodage d'un fichier GEDCOM brut : détecte l'encodage (BOM, en-tête CHAR)
// et gère UTF-8, UTF-16, ANSI (Windows-1252), Macintosh (Mac Roman) et ANSEL.

const ANSEL_SPECIAL: Record<number, string> = {
  0xa1: 'Ł', 0xa2: 'Ø', 0xa3: 'Đ', 0xa4: 'Þ', 0xa5: 'Æ', 0xa6: 'Œ', 0xa7: 'ʹ', 0xa8: '·',
  0xa9: '♭', 0xaa: '®', 0xab: '±', 0xac: 'Ơ', 0xad: 'Ư', 0xae: 'ʼ', 0xb0: 'ʻ', 0xb1: 'ł',
  0xb2: 'ø', 0xb3: 'đ', 0xb4: 'þ', 0xb5: 'æ', 0xb6: 'œ', 0xb7: 'ʺ', 0xb8: 'ı', 0xb9: '£',
  0xba: 'ð', 0xbc: 'ơ', 0xbd: 'ư', 0xc0: '°', 0xc1: 'ℓ', 0xc2: '℗', 0xc3: '©', 0xc4: '♯',
  0xc5: '¿', 0xc6: '¡', 0xc7: 'ß', 0xc8: '€',
}

// En ANSEL, les diacritiques précèdent la lettre de base
const ANSEL_COMBINING: Record<number, string> = {
  0xe0: '̉', 0xe1: '̀', 0xe2: '́', 0xe3: '̂', 0xe4: '̃', 0xe5: '̄',
  0xe6: '̆', 0xe7: '̇', 0xe8: '̈', 0xe9: '̌', 0xea: '̊', 0xeb: '︠',
  0xec: '︡', 0xed: '̕', 0xee: '̋', 0xef: '̐', 0xf0: '̧', 0xf1: '̨',
  0xf2: '̣', 0xf3: '̤', 0xf4: '̥', 0xf5: '̳', 0xf6: '̲', 0xf7: '̦',
  0xf8: '̜', 0xf9: '̮', 0xfa: '︢', 0xfb: '︣', 0xfe: '̓',
}

function decodeAnsel(bytes: Uint8Array): string {
  let out = ''
  let pending = ''
  for (const b of bytes) {
    if (ANSEL_COMBINING[b]) {
      pending += ANSEL_COMBINING[b]
      continue
    }
    const ch = b < 0x80 ? String.fromCharCode(b) : ANSEL_SPECIAL[b] ?? '�'
    out += ch + pending
    pending = ''
  }
  return out.normalize('NFC')
}

function tryUtf8(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}

export interface Decoded {
  text: string
  encoding: string
}

export function decodeGedcom(buffer: ArrayBuffer): Decoded {
  const bytes = new Uint8Array(buffer)
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { text: new TextDecoder('utf-8').decode(bytes.subarray(3)), encoding: 'UTF-8' }
  }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { text: new TextDecoder('utf-16le').decode(bytes.subarray(2)), encoding: 'UTF-16' }
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { text: new TextDecoder('utf-16be').decode(bytes.subarray(2)), encoding: 'UTF-16' }
  }

  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 8000))
  const declared = /\n\s*1\s+CHAR\s+(\S+)/i.exec(head)?.[1]?.toUpperCase() ?? ''
  const hasHighBytes = bytes.some((b) => b >= 0x80)
  const utf8 = tryUtf8(bytes)

  if (declared === 'ANSEL' && !(utf8 !== null && hasHighBytes)) {
    return { text: decodeAnsel(bytes), encoding: 'ANSEL' }
  }
  // Beaucoup de logiciels déclarent ANSI alors que le fichier est en UTF-8 (et inversement) :
  // on tente toujours l'UTF-8 strict avant de retomber sur Windows-1252.
  if (utf8 !== null) return { text: utf8, encoding: 'UTF-8' }
  // Anciens logiciels Mac (CHAR MACINTOSH) : jeu de caractères Mac Roman
  if (/^MAC/.test(declared)) return { text: new TextDecoder('macintosh').decode(bytes), encoding: 'Macintosh' }
  return { text: new TextDecoder('windows-1252').decode(bytes), encoding: 'Windows-1252' }
}
