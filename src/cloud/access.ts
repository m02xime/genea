// Droits sur un arbre en ligne. La base les fait respecter (voir supabase/schema.sql) ; ici, ils règlent l'affichage.

export type Role = 'owner' | 'editor' | 'contributor' | 'reader' | 'restricted'
export type GuestRole = Exclude<Role, 'owner'>

export const GUEST_ROLES: Record<GuestRole, { label: string; help: string }> = {
  editor: { label: 'Peut modifier', help: 'Tout voir, corriger et compléter l’arbre et ses documents.' },
  contributor: { label: 'Peut proposer', help: 'Tout voir, et préparer des modifications : elles n’entrent dans l’arbre qu’une fois validées par le propriétaire ou une personne qui peut modifier.' },
  reader: { label: 'Lecture seule', help: 'Tout voir, y compris le journal de recherche, sans rien changer.' },
  restricted: { label: 'Restreint', help: 'Lecture seule, sans les personnes vivantes : elles deviennent « Personne vivante », et le journal, les énigmes et leurs documents ne sont pas transmis.' },
}

/** Ce qu'on a le droit de faire d'un arbre lié ; sans indication (lien d'avant les droits), tout est permis. */
export interface Access {
  role?: Role
  canExport?: boolean
}
export const isReadOnly = (a: Access | null | undefined) => a?.role === 'reader' || a?.role === 'restricted'
/** Écrit directement dans l'arbre en ligne (un contributeur, lui, propose). */
export const canWrite = (a: Access | null | undefined) => !a?.role || a.role === 'owner' || a.role === 'editor'
export const isContributor = (a: Access | null | undefined) => a?.role === 'contributor'
export const mayExport = (a: Access | null | undefined) => canWrite(a) || a?.canExport !== false
