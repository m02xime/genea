// Messages d'erreur de Supabase (base, stockage, connexion) traduits en français clair.

export function frenchError(raw: unknown): string {
  const message = raw instanceof Error ? raw.message : typeof raw === 'object' && raw && 'message' in raw ? String((raw as { message: unknown }).message) : String(raw)
  const m = message.toLowerCase()
  if (/row-level security|violates row level|permission denied|not authorized|unauthorized|403/.test(m))
    return 'Accès refusé par le serveur : votre compte n’a pas le droit de faire cette opération sur cet arbre.'
  if (/jwt expired|invalid jwt|refresh token|session.*(expired|missing)|auth session missing/.test(m))
    return 'Votre session a expiré : reconnectez-vous puis réessayez.'
  if (/failed to fetch|networkerror|network request failed|load failed|fetch failed|err_internet/.test(m))
    return 'Connexion impossible au serveur : vérifiez votre accès à Internet puis réessayez.'
  if (/timeout|timed out|statement timeout|canceling statement/.test(m)) return 'Le serveur a mis trop de temps à répondre : réessayez dans un instant.'
  if (/payload too large|exceeded the maximum allowed size|entity too large|413/.test(m)) return 'Fichier trop volumineux pour être enregistré en ligne.'
  if (/duplicate key|already exists|23505/.test(m)) return 'Cet élément existe déjà en ligne.'
  if (/no rows|0 rows|pgrst116|not found|404/.test(m)) return 'Élément introuvable en ligne : il a peut-être été supprimé.'
  if (/bucket not found/.test(m)) return 'Espace de stockage des médias introuvable sur le serveur (voir DEPLOIEMENT.md).'
  if (/rate limit|too many requests|429/.test(m)) return 'Trop de demandes : patientez quelques minutes avant de réessayer.'
  if (/quota|storage limit|insufficient storage/.test(m)) return 'Espace de stockage en ligne plein.'
  if (/(internal server error|500|502|503|504|bad gateway|service unavailable)/.test(m)) return 'Le serveur rencontre un problème : réessayez plus tard.'
  // Message déjà en français (les nôtres) : on le garde tel quel
  if (/[àâçéèêëîïôûùüÿœ’]/i.test(message)) return message
  return `Erreur du serveur : ${message}`
}
