// Droits sur un arbre en ligne. La base les fait respecter (voir supabase/schema.sql) ; ici, ils règlent l'affichage.

export type Role = 'owner' | 'editor' | 'reader' | 'restricted'
export type GuestRole = Exclude<Role, 'owner'>

export const GUEST_ROLES: Record<GuestRole, { label: string; help: string }> = {
  editor: { label: 'Peut modifier', help: 'Tout voir, corriger et compléter l’arbre et ses documents.' },
  reader: { label: 'Lecture seule', help: 'Tout voir, y compris le journal de recherche, sans rien changer.' },
  restricted: { label: 'Restreint', help: 'Lecture seule, sans les personnes vivantes : elles deviennent « Personne vivante », et le journal, les énigmes et leurs documents ne sont pas transmis.' },
}

/** Ce qu'on a le droit de faire d'un arbre lié ; sans indication (lien d'avant les droits), tout est permis. */
export interface Access {
  role?: Role
  canExport?: boolean
}
export const isReadOnly = (a: Access | null | undefined) => a?.role === 'reader' || a?.role === 'restricted'
export const mayExport = (a: Access | null | undefined) => !isReadOnly(a) || a?.canExport !== false
