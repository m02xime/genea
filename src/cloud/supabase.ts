// Client Supabase. Sans configuration (.env.local absent), l'application fonctionne en mode local uniquement.

import { createClient, type SupabaseClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const supabase: SupabaseClient | null =
  url && key
    ? createClient(url, key, {
        auth: {
          // PKCE : le retour du lien magique arrive en « ?code=… », sans perturber le routage par « #/… »
          flowType: 'pkce',
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
        },
      })
    : null

export const cloudEnabled = supabase !== null
