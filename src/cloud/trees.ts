// Accès aux arbres et médias en ligne (table « trees » et bucket « media », voir supabase/schema.sql).

import { supabase } from './supabase'

export interface TreeSummary {
  id: string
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
    super('Cet arbre a été modifié depuis un autre appareil.')
  }
}

function client() {
  if (!supabase) throw new Error('Mode en ligne non configuré')
  return supabase
}

const fail = (error: { message: string } | null) => {
  if (error) throw new Error(error.message)
}

export async function listTrees(): Promise<TreeSummary[]> {
  const { data, error } = await client().from('trees').select('id, name, person_count, version, updated_at').order('updated_at', { ascending: false })
  fail(error)
  return data ?? []
}

export async function getTree(id: string): Promise<TreeRecord> {
  const { data, error } = await client().from('trees').select('id, name, person_count, version, updated_at, gedcom').eq('id', id).single()
  fail(error)
  return data as TreeRecord
}

export async function getTreeVersion(id: string): Promise<number | undefined> {
  const { data, error } = await client().from('trees').select('version').eq('id', id).maybeSingle()
  fail(error)
  return data?.version
}

export async function createTree(name: string, gedcom: string, personCount: number): Promise<TreeSummary> {
  const { data, error } = await client()
    .from('trees')
    .insert({ name, gedcom, person_count: personCount })
    .select('id, name, person_count, version, updated_at')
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
  if (!data?.length) throw new ConflictError()
  return data[0].version
}

export async function renameTree(id: string, name: string) {
  const { error } = await client().from('trees').update({ name }).eq('id', id)
  fail(error)
}

export async function deleteTree(userId: string, id: string) {
  // Les fichiers médias de l'arbre sont supprimés avec lui
  const folder = `${userId}/${id}/medias`
  const { data: files } = await client().storage.from('media').list(folder, { limit: 1000 })
  if (files?.length) await client().storage.from('media').remove(files.map((f) => `${folder}/${f.name}`))
  const { error } = await client().from('trees').delete().eq('id', id)
  fail(error)
}

// ——— Médias ———

/** Chemin dans le bucket : <utilisateur>/<arbre>/<chemin GEDCOM, ex. medias/photo.jpg> */
const objectPath = (userId: string, treeId: string, file: string) =>
  `${userId}/${treeId}/${file.replace(/\\/g, '/').replace(/^([a-z]:)?\/+/i, '')}`

export async function uploadMedia(userId: string, treeId: string, file: string, blob: Blob) {
  const { error } = await client()
    .storage.from('media')
    .upload(objectPath(userId, treeId, file), blob, { upsert: true, contentType: blob.type || undefined })
  fail(error)
}

export async function downloadMedia(userId: string, treeId: string, file: string): Promise<Blob | undefined> {
  const { data, error } = await client().storage.from('media').download(objectPath(userId, treeId, file))
  if (error) return undefined
  return data ?? undefined
}

/** Fichiers déjà présents en ligne pour un arbre (pour n'envoyer que les manquants). */
export async function listRemoteMedia(userId: string, treeId: string): Promise<Set<string>> {
  const folder = `${userId}/${treeId}/medias`
  const { data } = await client().storage.from('media').list(folder, { limit: 1000 })
  return new Set((data ?? []).map((f) => `medias/${f.name}`))
}
