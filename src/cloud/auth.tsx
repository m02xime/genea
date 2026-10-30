// Compte utilisateur : connexion par lien magique envoyé par e-mail.

import type { Session, User } from '@supabase/supabase-js'
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { supabase } from './supabase'

interface Auth {
  user: User | null
  /** true tant que la session n'est pas encore connue (au démarrage, au retour du lien) */
  loading: boolean
  sendMagicLink: (email: string) => Promise<void>
  signOut: () => Promise<void>
}

const AuthContext = createContext<Auth>({ user: null, loading: false, sendMagicLink: async () => {}, signOut: async () => {} })
export const useAuth = () => useContext(AuthContext)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(!!supabase)

  useEffect(() => {
    if (!supabase) return
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session)
      setLoading(false)
    })
    const { data } = supabase.auth.onAuthStateChange((_event, s) => {
      setSession(s)
      setLoading(false)
      // Retour du lien magique : on retire « ?code=… » de l'adresse une fois la session ouverte
      if (s && new URL(window.location.href).searchParams.has('code')) {
        const url = new URL(window.location.href)
        url.searchParams.delete('code')
        window.history.replaceState(null, '', url.pathname + url.search + url.hash)
      }
    })
    return () => data.subscription.unsubscribe()
  }, [])

  const auth: Auth = {
    user: session?.user ?? null,
    loading,
    sendMagicLink: async (email) => {
      if (!supabase) throw new Error('Mode en ligne non configuré')
      const { error } = await supabase.auth.signInWithOtp({
        email: email.trim(),
        options: { emailRedirectTo: window.location.origin + window.location.pathname },
      })
      if (error) throw new Error(translateAuthError(error.message))
    },
    signOut: async () => {
      await supabase?.auth.signOut()
    },
  }
  return <AuthContext.Provider value={auth}>{children}</AuthContext.Provider>
}

function translateAuthError(message: string): string {
  if (/rate limit|too many/i.test(message)) return 'Trop de demandes : patientez quelques minutes avant de redemander un lien.'
  if (/invalid.*email/i.test(message)) return 'Adresse e-mail invalide.'
  return message
}
