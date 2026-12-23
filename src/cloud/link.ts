// Lien public d'un arbre : lecture seule et sans compte de la copie sans les personnes vivantes (voir « Lien public » dans supabase/schema.sql).

import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { sendCopy } from './copy'
import { client, fail, getTree, isMissing, mediaKeyOf } from './trees'

export interface LinkedTree {
  id: string
  owner: string
  name: string
  person_count: number
  version: number
  gedcom: string
}

const TOKEN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Le jeton suit le « # » : le navigateur ne l'envoie pas au serveur du site. */
export const linkUrl = (token: string) => `${window.location.origin}${window.location.pathname}#/lien/${token}`

// ——— Propriétaire ———

/** Jeton du lien de l'arbre ; null : pas de lien ; undefined : la base ne connaît pas encore les liens. */
export async function getLink(treeId: string): Promise<string | null | undefined> {
  const { data, error } = await client().from('tree_links').select('token').eq('tree_id', treeId).maybeSingle()
  if (isMissing(error)) return undefined
  fail(error)
  return data?.token ?? null
}

/** Crée le lien, après avoir refait la copie qu'il donnera à lire. */
export async function createLink(treeId: string): Promise<string> {
  const t = await getTree(treeId)
  if (!(await sendCopy(t.id, t.version, t.gedcom))) throw new Error('L’arbre vient d’être modifié : réessayez.')
  const { data, error } = await client().from('tree_links').insert({ tree_id: treeId }).select('token').single()
  // Créé entre-temps depuis un autre appareil
  const known = error?.code === '23505' ? await getLink(treeId) : undefined
  if (known) return known
  fail(error)
  return data!.token
}

export async function removeLink(treeId: string) {
  const { error } = await client().from('tree_links').delete().eq('tree_id', treeId)
  fail(error)
}

// ——— Visiteur ———

const visitors = new Map<string, SupabaseClient>()

/** Client sans session, qui présente le jeton à chaque demande : la base n'ouvre les photos qu'à qui l'a. */
function visitor(token: string): SupabaseClient {
  let c = visitors.get(token)
  if (!c) {
    c = createClient(import.meta.env.VITE_SUPABASE_URL!, import.meta.env.VITE_SUPABASE_ANON_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: `lien-${token}` },
      global: { headers: { 'x-genea-link': token } },
    })
    visitors.set(token, c)
  }
  return c
}

/** Arbre ouvert par ce lien ; null si le lien n'existe pas ou plus. */
export async function openLink(token: string): Promise<LinkedTree | null> {
  client()
  if (!TOKEN.test(token)) return null
  const { data, error } = await visitor(token).rpc('open_link', { k: token })
  if (isMissing(error)) return null
  fail(error)
  if (data && !data.gedcom) throw new Error('Cet arbre est en préparation : réessayez un peu plus tard.')
  return data
}

export async function linkMedia(token: string, owner: string, treeId: string, file: string): Promise<Blob | undefined> {
  const { data } = await visitor(token).storage.from('media').download(`${owner}/${treeId}/${mediaKeyOf(file)}`)
  return data ?? undefined
}
