// Brouillon d'un contributeur : l'arbre en ligne, plus ses modifications qui attendent d'être envoyées ou validées.

import { applyChanges, diffRoots, type Change } from '../gedcom/changes'
import { parseLines, serializeAll } from '../gedcom/parse'
import type { ProposalState } from './proposals'

/** Dernière proposition envoyée, telle que cet appareil la connaît. */
export interface Sent extends Pick<ProposalState, 'id' | 'revision' | 'status' | 'message' | 'answer'> {
  /** empreinte du brouillon au moment de l'envoi */
  hash?: string
  /** réponse lue (ou sans rapport avec cet appareil) */
  seen?: boolean
}

/**
 * Reporte le brouillon sur la version en ligne actuelle.
 * @param base version en ligne dont partait le brouillon
 * @param accepted changements entrés dans l'arbre depuis : ils ne sont plus à proposer
 * @param elsewhere proposition envoyée depuis un autre appareil, à reprendre dans le brouillon
 */
export function rebaseDraft(base: string, work: string, online: string, accepted: Change[] = [], elsewhere: Change[] = []): string {
  const taken = new Map(accepted.map((c) => [c.key, c.after]))
  const mine = diffRoots(parseLines(base), parseLines(work))
    .map((c) => (taken.has(c.key) ? { ...c, before: taken.get(c.key)! } : c))
    .filter((c) => c.before !== c.after)
  let roots = parseLines(online)
  if (elsewhere.length) roots = applyChanges(roots, elsewhere).roots
  return serializeAll(applyChanges(roots, mine).roots)
}
