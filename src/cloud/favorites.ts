// Favoris dans le compte : les mêmes sur tous les appareils où l'on est connecté.
// Rangés dans le profil Supabase (user_metadata.favorites), par arbre en ligne : ils restent
// personnels, même pour un arbre partagé avec d'autres comptes. La version la plus récente l'emporte.

import { supabase } from './supabase'

export interface FavoritesEntry {
  ids: string[]
  /** date de la dernière modification (ms) */
  at: number
}
type Remote = Record<string, FavoritesEntry>

async function currentUser() {
  if (!supabase) return null
  const { data } = await supabase.auth.getUser()
  return data.user
}

const remoteOf = (meta: Record<string, unknown> | undefined): Remote => {
  const v = meta?.favorites
  return v && typeof v === 'object' ? (v as Remote) : {}
}

/** Favoris d'un arbre en ligne tels qu'enregistrés dans le compte. */
export async function pullFavorites(cloudTreeId: string): Promise<FavoritesEntry | undefined> {
  const user = await currentUser()
  const e = remoteOf(user?.user_metadata)[cloudTreeId]
  return e && Array.isArray(e.ids) && typeof e.at === 'number' ? e : undefined
}

/** Enregistre les favoris d'un arbre dans le compte, sans toucher à ceux des autres arbres. */
export async function pushFavorites(cloudTreeId: string, entry: FavoritesEntry) {
  const user = await currentUser()
  if (!user || !supabase) return
  const all = { ...remoteOf(user.user_metadata) }
  // Même vide, l'entrée est gardée et datée : les autres appareils retirent alors aussi leurs favoris
  all[cloudTreeId] = entry
  const { error } = await supabase.auth.updateUser({ data: { favorites: all } })
  if (error) throw error
}
