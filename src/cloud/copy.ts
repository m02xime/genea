// Copie d'un arbre pour les personnes au droit restreint : sans les vivants, avec la liste des seuls documents encore cités.

import { mediaFiles, parseGedcom } from '../gedcom/model'
import { serializeAll } from '../gedcom/parse'
import { withoutLiving } from '../gedcom/privacy'
import { isRemote } from '../media'
import { getTree, getTreeState, mediaKeyOf, putTreeCopy } from './trees'

/** Prépare et dépose la copie masquée de cette version de l'arbre. Faux si l'arbre a changé entre-temps. */
export async function sendCopy(treeId: string, version: number, text: string): Promise<boolean> {
  const db = parseGedcom(text)
  const { roots } = withoutLiving(db)
  const files = mediaFiles(roots).filter((f) => !isRemote(f)).map(mediaKeyOf)
  return putTreeCopy(treeId, version, serializeAll(roots), db.persons.size, files)
}

/** Refait la copie masquée d'un arbre du compte si des personnes au droit restreint l'attendent. */
export async function refreshCopy(treeId: string) {
  if (!(await getTreeState(treeId))?.copy_stale) return
  const t = await getTree(treeId)
  await sendCopy(t.id, t.version, t.gedcom)
}
