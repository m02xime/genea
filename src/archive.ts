// Import d'une archive .zip contenant un fichier GEDCOM et ses médias.

import { unzipSync } from 'fflate'

const MIME: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp',
  svg: 'image/svg+xml', avif: 'image/avif', tif: 'image/tiff', tiff: 'image/tiff', pdf: 'application/pdf',
}

export const isZip = (buffer: ArrayBuffer) => {
  const b = new Uint8Array(buffer, 0, Math.min(4, buffer.byteLength))
  return b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04
}

export interface Archive {
  gedName: string
  ged: ArrayBuffer
  media: { path: string; blob: Blob }[]
}

export function readArchive(buffer: ArrayBuffer): Archive {
  const entries = unzipSync(new Uint8Array(buffer), {
    filter: (f) => !f.name.endsWith('/') && !f.name.startsWith('__MACOSX/') && !/(^|\/)\./.test(f.name),
  })
  const names = Object.keys(entries)
  const gedName = names.find((n) => /\.(ged|gedcom)$/i.test(n))
  if (!gedName) throw new Error('Aucun fichier .ged dans cette archive.')
  const g = entries[gedName]
  const media = names
    .filter((n) => n !== gedName)
    .map((path) => {
      const ext = path.split('.').pop()?.toLowerCase() ?? ''
      return { path, blob: new Blob([entries[path]], { type: MIME[ext] ?? 'application/octet-stream' }) }
    })
  return { gedName: gedName.split('/').pop()!, ged: g.buffer.slice(g.byteOffset, g.byteOffset + g.byteLength) as ArrayBuffer, media }
}
