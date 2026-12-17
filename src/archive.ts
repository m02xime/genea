// Import d'une archive contenant un fichier GEDCOM et ses médias : .zip, ou GEDZIP (.gdz) de GEDCOM 7.

import { unzipSync } from 'fflate'
import { mimeOfExt } from './gedcom/text'

/** Extensions des fichiers d'arbre (GEDCOM seul, ou archive avec ses médias) : fichier déposé sur l'application, nom de l'arbre. */
export const TREE_FILE = /\.(ged|gedcom|zip|gdz)$/i
// Les sélecteurs de fichier n'ont volontairement pas d'attribut `accept` : l'explorateur de fichiers du système
// (surtout sur téléphone) grise les extensions qu'il ne connaît pas, comme .gdz ou .ged, et empêche de les choisir.
// Le type du fichier est reconnu à son contenu (isZip), pas à son nom.

export const NO_PERSON = 'Aucun individu trouvé : est-ce bien un fichier GEDCOM (.ged) ou une archive .zip / .gdz ?'

export const isZip = (buffer: ArrayBuffer) => {
  const b = new Uint8Array(buffer, 0, Math.min(4, buffer.byteLength))
  return b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04
}

export interface Archive {
  /** nom à donner à l'arbre : celui du .ged, ou celui de l'archive quand le .ged porte un nom générique */
  gedName: string
  ged: ArrayBuffer
  media: { path: string; blob: Blob }[]
}

/** @param archiveName nom du fichier d'archive : un GEDZIP contient toujours « gedcom.ged », qui ne dit rien de l'arbre */
export function readArchive(buffer: ArrayBuffer, archiveName?: string): Archive {
  let entries: ReturnType<typeof unzipSync>
  try {
    entries = unzipSync(new Uint8Array(buffer), {
      filter: (f) => !f.name.endsWith('/') && !f.name.startsWith('__MACOSX/') && !/(^|\/)\./.test(f.name),
    })
  } catch {
    throw new Error('Archive illisible : le fichier .zip / .gdz est endommagé ou incomplet.')
  }
  const names = Object.keys(entries)
  const geds = names.filter((n) => /\.(ged|gedcom)$/i.test(n))
  // GEDZIP : « gedcom.ged » à la racine ; sinon le fichier GEDCOM le moins enfoui dans l'archive
  const gedName = geds.find((n) => n.toLowerCase() === 'gedcom.ged') ?? geds.sort((a, b) => a.split('/').length - b.split('/').length)[0]
  if (!gedName) throw new Error('Aucun fichier .ged dans cette archive.')
  const g = entries[gedName]
  const media = names
    .filter((n) => n !== gedName)
    .map((path) => {
      const ext = path.split('.').pop()?.toLowerCase() ?? ''
      return { path, blob: new Blob([entries[path]], { type: mimeOfExt(ext) }) }
    })
  const base = gedName.split('/').pop()!
  return {
    gedName: archiveName && /^gedcom\.ged$/i.test(base) ? archiveName : base,
    ged: g.buffer.slice(g.byteOffset, g.byteOffset + g.byteLength) as ArrayBuffer,
    media,
  }
}
