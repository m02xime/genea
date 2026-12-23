// Accès aux arbres et médias en ligne (table « trees » et bucket « media », voir supabase/schema.sql).

import type { GuestRole, Role } from './access'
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
  /** droit du compte connecté sur cet arbre */
  role: Role
  can_export: boolean
  /** des personnes au droit restreint attendent une copie masquée à jour */
  copy_stale: boolean
  /** propositions de contributeurs à relire (absent si la base ne les connaît pas encore) */
  proposals?: number
}

export interface TreeRecord extends TreeSummary {
  gedcom: string
}

export class ConflictError extends Error {
  constructor() {
    super('Cet arbre a été modifié ailleurs (autre appareil ou personne avec qui il est partagé).')
  }
}

export function client() {
  if (!supabase) throw new Error('Mode en ligne non configuré')
  return supabase
}

const SUMMARY = 'id, owner, owner_email, name, person_count, version, updated_at'

export const fail = (error: { message: string } | null) => {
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

/** La base en ligne n'a pas encore les droits par personne (supabase/schema.sql pas réexécuté) : tout invité peut modifier, comme avant. */
const isOldBase = (error: { code?: string } | null) => ['PGRST202', 'PGRST204', '42703', '42883'].includes(error?.code ?? '')

/** Table absente : base pas encore mise à jour. */
export const isMissing = (error: { code?: string } | null) => isOldBase(error) || ['PGRST205', '42P01'].includes(error?.code ?? '')

async function withRole<T extends { owner: string }>(row: T): Promise<T & Pick<TreeSummary, 'role' | 'can_export' | 'copy_stale'>> {
  const { data } = await client().auth.getSession()
  return { ...row, role: row.owner === data.session?.user.id ? 'owner' : 'editor', can_export: true, copy_stale: false }
}

export async function listTrees(): Promise<TreeSummary[]> {
  const list = await client().rpc('tree_list')
  if (!isOldBase(list.error)) {
    fail(list.error)
    return list.data ?? []
  }
  const { data, error } = await client().from('trees').select(SUMMARY).order('updated_at', { ascending: false })
  fail(error)
  return Promise.all((data ?? []).map(withRole))
}

/** Arbre et son texte ; pour un droit restreint, la copie sans les personnes vivantes. */
export async function getTree(id: string): Promise<TreeRecord> {
  const opened = await client().rpc('open_tree', { t: id })
  if (!isOldBase(opened.error)) {
    fail(opened.error)
    if (!opened.data) {
      await requireSession()
      throw new Error('Cet arbre n’est plus partagé avec vous, ou a été supprimé.')
    }
    if (!opened.data.gedcom) throw new Error('La copie de cet arbre est en préparation : elle arrivera à la prochaine ouverture de l’arbre par son propriétaire.')
    return opened.data as TreeRecord
  }
  const { data, error } = await client().from('trees').select(`${SUMMARY}, gedcom`).eq('id', id).single()
  fail(error)
  return withRole(data as unknown as TreeRecord)
}

/** Version en ligne et droit actuel, sans le texte. undefined : arbre supprimé, ou plus partagé. */
export async function getTreeState(id: string): Promise<TreeSummary | undefined> {
  const list = await client().rpc('tree_list', { t: id })
  if (!isOldBase(list.error)) {
    fail(list.error)
    if (!list.data?.length) await requireSession()
    return list.data?.[0]
  }
  const { data, error } = await client().from('trees').select(SUMMARY).eq('id', id).maybeSingle()
  fail(error)
  if (!data) await requireSession()
  return data ? withRole(data as unknown as TreeSummary) : undefined
}

export async function putTreeCopy(id: string, version: number, gedcom: string, persons: number, files: string[]): Promise<boolean> {
  const { data, error } = await client().rpc('put_tree_copy', { t: id, v: version, body: gedcom, persons, documents: files })
  fail(error)
  return !!data
}

export async function createTree(name: string, gedcom: string, personCount: number): Promise<TreeSummary> {
  const { data, error } = await client()
    .from('trees')
    .insert({ name, gedcom, person_count: personCount })
    .select(SUMMARY)
    .single()
  fail(error)
  return withRole(data as unknown as TreeSummary)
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
  const aside = `${ownerId}/${id}/propositions`
  const { data: authors } = await client().storage.from('media').list(aside, { limit: 1000 })
  for (const a of authors ?? []) {
    const { data: sent } = await client().storage.from('media').list(`${aside}/${a.name}/medias`, { limit: 1000 })
    if (sent?.length) await client().storage.from('media').remove(sent.map((f) => `${aside}/${a.name}/medias/${f.name}`))
  }
  const { error } = await client().from('trees').delete().eq('id', id)
  fail(error)
}

// ——— Partage ———

export interface Member {
  email: string
  added_at: string
  role: GuestRole
  can_export: boolean
  /** dernière ouverture de l'arbre */
  seen_at: string | null
}

/** `oldBase` : la base ne connaît pas encore les droits, seul « peut modifier » existe. */
export async function listMembers(treeId: string): Promise<{ members: Member[]; oldBase: boolean }> {
  const full = await client().from('tree_members').select('email, added_at, role, can_export, seen_at').eq('tree_id', treeId).order('added_at')
  if (!isOldBase(full.error)) {
    fail(full.error)
    return { members: (full.data ?? []) as Member[], oldBase: false }
  }
  const { data, error } = await client().from('tree_members').select('email, added_at').eq('tree_id', treeId).order('added_at')
  fail(error)
  return { members: (data ?? []).map((m) => ({ ...m, role: 'editor', can_export: true, seen_at: null })), oldBase: true }
}

const OLD_RIGHTS = 'Ce droit demande la mise à jour de la base en ligne (voir DEPLOIEMENT.md).'

/** Donne accès à l'arbre au compte de cette adresse, existant ou futur. Réservé au propriétaire. */
export async function addMember(treeId: string, email: string, role: GuestRole, canExport: boolean) {
  const row = { tree_id: treeId, email: email.trim().toLowerCase() }
  let { error } = await client().from('tree_members').insert({ ...row, role, can_export: canExport })
  // Sur une base sans les droits, toute invitation donne le droit de modifier : jamais à la place d'un autre
  if (isOldBase(error)) {
    if (role !== 'editor') throw new Error(OLD_RIGHTS)
    ;({ error } = await client().from('tree_members').insert(row))
  }
  if (error?.code === '23514') throw new Error(OLD_RIGHTS)
  if (error?.code === '23505') throw new Error('Cette personne a déjà accès à l’arbre.')
  fail(error)
}

/** Change le droit d'une personne déjà invitée. Réservé au propriétaire. */
export async function changeMember(treeId: string, email: string, change: { role?: GuestRole; can_export?: boolean }) {
  const { error } = await client().from('tree_members').update(change).eq('tree_id', treeId).eq('email', email)
  if (error?.code === '23514') throw new Error(OLD_RIGHTS)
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
export const mediaKeyOf = (file: string) => file.replace(/\\/g, '/').replace(/^([a-z]:)?\/+/i, '')
const objectPath = (ownerId: string, treeId: string, file: string) => `${ownerId}/${treeId}/${mediaKeyOf(file)}`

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
