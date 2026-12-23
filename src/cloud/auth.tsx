// Compte utilisateur : connexion par e-mail, avec un lien magique ou un code (longueur réglée dans Supabase, 8 chiffres ici).
// Le lien ne fonctionne que dans le navigateur où il a été demandé (sécurité PKCE) ;
// le code, lui, se saisit où l'on veut : il permet de lire l'e-mail sur un autre appareil.

import { frenchError } from './errors'
import type { Session, User } from '@supabase/supabase-js'
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { setPref } from '../storage'
import { supabase } from './supabase'

interface Auth {
  user: User | null
  /** true tant que la session n'est pas encore connue (au démarrage, au retour du lien) */
  loading: boolean
  /** problème rencontré au retour d'un lien de connexion (lien expiré, ouvert sur un autre appareil…) */
  linkError: string | null
  clearLinkError: () => void
  sendMagicLink: (email: string) => Promise<void>
  verifyCode: (email: string, code: string) => Promise<void>
  signOut: () => Promise<void>
}

const noop = async () => {}
const AuthContext = createContext<Auth>({
  user: null,
  loading: false,
  linkError: null,
  clearLinkError: () => {},
  sendMagicLink: noop,
  verifyCode: noop,
  signOut: noop,
})
export const useAuth = () => useContext(AuthContext)

const OTHER_DEVICE =
  'Ce lien de connexion a été demandé depuis un autre appareil ou navigateur. Saisissez plutôt le code reçu dans l’e-mail sur l’appareil où vous avez fait la demande, ou refaites la demande ici.'

/** Paramètres laissés dans l'adresse par le retour d'un lien de connexion (avant que la bibliothèque ne les traite). */
function readReturn() {
  const url = new URL(window.location.href)
  // Les erreurs arrivent dans la requête (PKCE) ou, selon les cas, dans le fragment « #error=… »
  const hash = new URLSearchParams(window.location.hash.replace(/^#\/?/, ''))
  const get = (k: string) => url.searchParams.get(k) ?? hash.get(k)
  return { code: url.searchParams.get('code'), errorCode: get('error_code'), error: get('error'), description: get('error_description') }
}

/** Retire de l'adresse les paramètres du lien, pour ne pas les retraiter ni les partager par erreur. */
function cleanUrl() {
  const url = new URL(window.location.href)
  for (const k of ['code', 'error', 'error_code', 'error_description']) url.searchParams.delete(k)
  const hash = /(^#\/?)?(error|access_token)=/.test(window.location.hash) ? '' : window.location.hash
  window.history.replaceState(null, '', url.pathname + url.search + hash)
}

function linkErrorMessage(r: ReturnType<typeof readReturn>): string | null {
  if (r.errorCode === 'otp_expired' || /expired/i.test(r.description ?? '')) return 'Ce lien de connexion a expiré ou a déjà servi. Demandez-en un nouveau.'
  if (r.error || r.errorCode) return `La connexion a échoué : ${r.description ?? r.error ?? r.errorCode}.`
  return null
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(!!supabase)
  const [linkError, setLinkError] = useState<string | null>(null)

  useEffect(() => {
    if (!supabase) return
    const ret = readReturn()
    const early = linkErrorMessage(ret)
    if (early) {
      setLinkError(early)
      cleanUrl()
    }
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session)
      setLoading(false)
      if (ret.code) {
        // Code présent mais pas de session : le secret PKCE est absent, le lien vient d'une demande faite ailleurs
        if (!data.session && !early) setLinkError(OTHER_DEVICE)
        cleanUrl()
      }
    })
    const { data } = supabase.auth.onAuthStateChange((_event, s) => {
      setSession(s)
      setLoading(false)
      if (s) {
        setLinkError(null)
        setPref('login-pending', null)
        if (new URL(window.location.href).searchParams.has('code')) cleanUrl()
      }
    })
    return () => data.subscription.unsubscribe()
  }, [])

  const clearLinkError = useCallback(() => setLinkError(null), [])
  const auth: Auth = {
    user: session?.user ?? null,
    loading,
    linkError,
    clearLinkError,
    sendMagicLink: async (email) => {
      if (!supabase) throw new Error('Mode en ligne non configuré')
      const { error } = await supabase.auth.signInWithOtp({
        email: email.trim(),
        options: { emailRedirectTo: window.location.origin + window.location.pathname },
      })
      if (error) throw new Error(translateAuthError(error.message))
    },
    verifyCode: async (email, code) => {
      if (!supabase) throw new Error('Mode en ligne non configuré')
      const { error } = await supabase.auth.verifyOtp({ email: email.trim(), token: code.replace(/\s/g, ''), type: 'email' })
      if (error) throw new Error(translateAuthError(error.message))
    },
    signOut: async () => {
      // Cet appareil seulement : par défaut, Supabase ferme la session de tous les appareils du compte
      await supabase?.auth.signOut({ scope: 'local' })
    },
  }
  return <AuthContext.Provider value={auth}>{children}</AuthContext.Provider>
}

function translateAuthError(message: string): string {
  if (/rate limit|too many/i.test(message)) return 'Trop de demandes : patientez quelques minutes avant de réessayer.'
  if (/invalid.*email/i.test(message)) return 'Adresse e-mail invalide.'
  if (/expired|invalid.*(otp|token)|token.*(invalid|expired)/i.test(message)) return 'Code incorrect ou expiré. Vérifiez-le, ou demandez un nouvel e-mail.'
  return frenchError(message)
}
