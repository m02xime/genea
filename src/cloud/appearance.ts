// Apparence du compte : la même sur tous les appareils où l'on est connecté.
// - les réglages (mode, palette, fond, voile) vont dans le profil Supabase (user_metadata.appearance) ;
// - l'image personnelle va dans le stockage « media », sous <compte>/apparence/<id>.jpg
//   (dossier du compte : déjà autorisé par les règles du bucket, voir supabase/schema.sql).
// La version la plus récente (updatedAt) l'emporte.

import { customImage, storeImage, type Appearance } from '../theme'
import { supabase } from './supabase'

type Remote = Omit<Appearance, 'updatedAt'> & { updatedAt: number }

const imagePath = (uid: string, id: string) => `${uid}/apparence/${id}.jpg`

/** Envoie l'apparence (et l'image si elle est nouvelle) vers le compte. */
export async function pushAppearance(a: Appearance, previousImageId?: string) {
  if (!supabase) return
  const { data } = await supabase.auth.getUser()
  const uid = data.user?.id
  if (!uid) return
  if (a.imageId && a.imageId !== previousImageId) {
    const img = customImage()
    if (img) {
      const blob = await (await fetch(img)).blob()
      const { error } = await supabase.storage.from('media').upload(imagePath(uid, a.imageId), blob, { upsert: true, contentType: 'image/jpeg' })
      if (error) throw error
    }
  }
  const remote: Remote = { mode: a.mode, palette: a.palette, backdrop: a.backdrop, veil: a.veil, updatedAt: a.updatedAt, imageId: a.imageId }
  const { error } = await supabase.auth.updateUser({ data: { appearance: remote } })
  if (error) throw error
  // Les anciennes images du compte ne servent plus
  const { data: files } = await supabase.storage.from('media').list(`${uid}/apparence`, { limit: 100 })
  const old = (files ?? []).filter((f) => f.name !== `${a.imageId}.jpg`).map((f) => `${uid}/apparence/${f.name}`)
  if (old.length) await supabase.storage.from('media').remove(old)
}

/**
 * Récupère l'apparence du compte si elle est plus récente que celle de l'appareil
 * (image comprise). Renvoie undefined si l'appareil est déjà à jour.
 */
export async function pullAppearance(local: Appearance): Promise<{ remote?: Appearance; localIsNewer: boolean }> {
  if (!supabase) return { localIsNewer: false }
  const { data } = await supabase.auth.getUser()
  const user = data.user
  const remote = user?.user_metadata?.appearance as Remote | undefined
  if (!user) return { localIsNewer: false }
  if (!remote || !remote.updatedAt) return { localIsNewer: local.updatedAt > 0 }
  if (remote.updatedAt <= local.updatedAt) return { localIsNewer: remote.updatedAt < local.updatedAt }
  if (remote.imageId && remote.imageId !== local.imageId) {
    const { data: blob } = await supabase.storage.from('media').download(imagePath(user.id, remote.imageId))
    if (blob) {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const r = new FileReader()
        r.onload = () => resolve(String(r.result))
        r.onerror = () => reject(r.error)
        r.readAsDataURL(blob)
      })
      storeImage(dataUrl)
    }
  }
  return { remote: { ...remote }, localIsNewer: false }
}
