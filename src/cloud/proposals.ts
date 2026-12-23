// Propositions des contributeurs (table « tree_proposals », voir supabase/schema.sql).

import { readChanges, type Change } from '../gedcom/changes'
import { client, downloadMedia, fail, isMissing, mediaKeyOf, uploadMedia } from './trees'

export interface ProposalState {
  id: string
  /** change à chaque nouvel envoi */
  revision: number
  status: 'pending' | 'accepted' | 'refused'
  message: string
  answer: string
  /** fiches retenues par la personne qui a validé */
  accepted: string[]
  created_at: string
}
export interface Proposal extends ProposalState {
  author: string
  author_email: string | null
  changes: Change[]
}

const STATE = 'id, revision, status, message, answer, accepted, created_at'

/** Dernière proposition du compte connecté sur cet arbre. */
export async function myProposal(treeId: string, userId: string): Promise<ProposalState | undefined> {
  const { data, error } = await client().from('tree_proposals').select(STATE).eq('tree_id', treeId).eq('author', userId).order('created_at', { ascending: false }).limit(1)
  fail(error)
  return (data as ProposalState[] | null)?.[0]
}

export async function proposalChanges(id: string): Promise<Change[]> {
  const { data, error } = await client().from('tree_proposals').select('changes').eq('id', id).maybeSingle()
  fail(error)
  return readChanges(data?.changes)
}

/** Propositions à relire, de la plus ancienne à la plus récente. */
export async function pendingProposals(treeId: string): Promise<Proposal[]> {
  const { data, error } = await client().from('tree_proposals').select(`${STATE}, author, author_email, changes`).eq('tree_id', treeId).eq('status', 'pending').order('created_at')
  fail(error)
  return ((data ?? []) as Proposal[]).map((p) => ({ ...p, changes: readChanges(p.changes) }))
}

export async function sendProposal(treeId: string, changes: Change[], message: string): Promise<{ id: string; revision: number }> {
  const { data, error } = await client().rpc('send_proposal', { t: treeId, body: changes, note: message })
  fail(error)
  return data
}

export async function withdrawProposal(treeId: string) {
  const { error } = await client().rpc('withdraw_proposal', { t: treeId })
  fail(error)
}

/** Enregistre l'arbre avec les changements retenus. Renvoie sa nouvelle version ; null si l'arbre ou la proposition a changé entre-temps. */
export async function acceptProposal(p: Proposal, version: number, gedcom: string, persons: number, keys: string[], answer: string): Promise<number | null> {
  const { data, error } = await client().rpc('accept_proposal', { p: p.id, r: p.revision, v: version, body: gedcom, persons, keys, note: answer })
  fail(error)
  return data
}

export async function refuseProposal(p: Proposal, answer: string): Promise<boolean> {
  const { data, error } = await client().rpc('refuse_proposal', { p: p.id, r: p.revision, note: answer })
  fail(error)
  return !!data
}

/** Faux tant que supabase/schema.sql n'a pas été réexécuté pour le rôle « contributeur ». */
export async function proposalsReady(treeId: string): Promise<boolean> {
  const { error } = await client().from('tree_proposals').select('id').eq('tree_id', treeId).limit(1)
  return !isMissing(error)
}

// ——— Documents proposés : rangés à part jusqu'à l'acceptation ———

const aside = (author: string, file: string) => `propositions/${author}/${mediaKeyOf(file)}`

export const uploadProposed = (ownerId: string, treeId: string, author: string, file: string, blob: Blob) => uploadMedia(ownerId, treeId, aside(author, file), blob)
export const downloadProposed = (ownerId: string, treeId: string, author: string, file: string) => downloadMedia(ownerId, treeId, aside(author, file))
