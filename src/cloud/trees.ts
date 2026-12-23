// Accès aux arbres et médias en ligne (table « trees » et bucket « media », voir supabase/schema.sql).

import { frenchError } from './errors'
import { supabase } from './supabase'

export interface TreeSummary {
  id: string
  /** compte propriétaire : les autres comptes y ont accès par partage */
  owner: string
  owner_email: string | null
  name: string
  person_count: number
  version: number
  updated_at: string
}

export interface TreeRecord extends TreeSummary {
  gedcom: string
}

export class ConflictError extends Error {
  constructor() {
    super('Cet arbre a été modifié ailleurs (autre appareil ou personne avec qui il est partagé).')
  }
}

function client() {
  if (!supabase) throw new Error('Mode en ligne non configuré')
  return supabase
}

const SUMMARY = 'id, owner, owner_email, name, person_count, version, updated_at'

const fail = (error: { message: string } | null) => {
  if (error) throw new Error(frenchError(error))
}

/**
 * Sans session (expirée, fermée depuis un autre appareil), le serveur ne renvoie aucune ligne au lieu d'une erreur :
 * à vérifier avant de conclure qu'un arbre a été supprimé ou modifié ailleurs.
 */
async function requireSession() {
  const { data, error } = await client().auth.getUser()
  if (error || !data.user) throw new Error('Session expirée : reconnectez-vous pour continuer la synchronisation.')
}

export async function listTrees(): Promise<TreeSummary[]> {
  const { data, error } = await client().from('trees').select(SUMMARY).order('updated_at', { ascending: false })
  fail(error)
  return data ?? []
}

export async function getTree(id: string): Promise<TreeRecord> {
  const { data, error } = await client().from('trees').select(`${SUMMARY}, gedcom`).eq('id', id).single()
  fail(error)
  return data as TreeRecord
}

export async function getTreeVersion(id: string): Promise<number | undefined> {
  const { data, error } = await client().from('trees').select('version').eq('id', id).maybeSingle()
  fail(error)
  if (!data) await requireSession()
  return data?.version
}

export async function createTree(name: string, gedcom: string, personCount: number): Promise<TreeSummary> {
  const { data, error } = await client()
    .from('trees')
    .insert({ name, gedcom, person_count: personCount })
    .select(SUMMARY)
    .single()
  fail(error)
  return data as TreeSummary
}

/**
 * Enregistre l'arbre si la version en ligne est toujours celle qu'on a chargée ;
 * sinon (modifié ailleurs entre-temps) lève ConflictError. Renvoie la nouvelle version.
 */
export async function saveTree(id: string, expectedVersion: number, gedcom: string, personCount: number): Promise<number> {
  const { data, error } = await client()
    .from('trees')
    .update({ gedcom, person_count: personCount, version: expectedVersion + 1, updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('version', expectedVersion)
    .select('version')
  fail(error)
  if (!data?.length) {
    await requireSession()
    throw new ConflictError()
  }
  return data[0].version
}

export async function renameTree(id: string, name: string) {
  const { error } = await client().from('trees').update({ name }).eq('id', id)
  fail(error)
}

/** Supprime un arbre de son propriétaire (les personnes avec qui il était partagé le perdent aussi). */
export async function deleteTree(ownerId: string, id: string) {
  // Les fichiers médias de l'arbre sont supprimés avec lui
  const folder = `${ownerId}/${id}/medias`
  const { data: files } = await client().storage.from('media').list(folder, { limit: 1000 })
  if (files?.length) await client().storage.from('media').remove(files.map((f) => `${folder}/${f.name}`))
  const { error } = await client().from('trees').delete().eq('id', id)
  fail(error)
}

// ——— Partage ———

export interface Member {
  email: string
  added_at: string
}

export async function listMembers(treeId: string): Promise<Member[]> {
  const { data, error } = await client().from('tree_members').select('email, added_at').eq('tree_id', treeId).order('added_at')
  fail(error)
  return data ?? []
}

/** Donne accès à l'arbre (lecture et modification) au compte de cette adresse, existant ou futur. Réservé au propriétaire. */
export async function addMember(treeId: string, email: string) {
  const { error } = await client().from('tree_members').insert({ tree_id: treeId, email: email.trim().toLowerCase() })
  if (error?.code === '23505') throw new Error('Cette personne a déjà accès à l’arbre.')
  fail(error)
}

/** Retire l'accès d'une personne (par le propriétaire), ou quitte un arbre partagé (sa propre adresse). */
export async function removeMember(treeId: string, email: string) {
  const { error } = await client().from('tree_members').delete().eq('tree_id', treeId).eq('email', email.trim().toLowerCase())
  fail(error)
}

// ——— Médias ———
// Les fichiers sont rangés chez le propriétaire de l'arbre : <propriétaire>/<arbre>/…, y compris ceux ajoutés par un membre.

/** Chemin dans le bucket : <propriétaire>/<arbre>/<chemin GEDCOM, ex. medias/photo.jpg> */
const objectPath = (ownerId: string, treeId: string, file: string) =>
  `${ownerId}/${treeId}/${file.replace(/\\/g, '/').replace(/^([a-z]:)?\/+/i, '')}`

export async function uploadMedia(ownerId: string, treeId: string, file: string, blob: Blob) {
  const { error } = await client()
    .storage.from('media')
    .upload(objectPath(ownerId, treeId, file), blob, { upsert: true, contentType: blob.type || undefined })
  fail(error)
}

export async function downloadMedia(ownerId: string, treeId: string, file: string): Promise<Blob | undefined> {
  const { data, error } = await client().storage.from('media').download(objectPath(ownerId, treeId, file))
  if (error) return undefined
  return data ?? undefined
}

/** Fichiers déjà présents en ligne pour un arbre (pour n'envoyer que les manquants). */
export async function listRemoteMedia(ownerId: string, treeId: string): Promise<Set<string>> {
  const folder = `${ownerId}/${treeId}/medias`
  const { data } = await client().storage.from('media').list(folder, { limit: 1000 })
  return new Set((data ?? []).map((f) => `medias/${f.name}`))
}
