import { useEffect, useState } from 'react'
import { askConfirm } from '../components/dialogs'
import { frenchError } from './errors'
import { createLink, getLink, linkUrl, removeLink } from './link'

/** Lien public de l'arbre, dans la fenêtre de partage du propriétaire. */
export function PublicLink({ treeId, name }: { treeId: string; name: string }) {
  /** null : pas de lien · undefined : base pas encore mise à jour · 'attente' : pas encore lu */
  const [token, setToken] = useState<string | null | undefined>('attente')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string>()

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError(undefined)
    try {
      await fn()
    } catch (e) {
      setError(frenchError(e))
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    run(async () => setToken(await getLink(treeId)))
  }, [treeId])

  const create = () => run(async () => setToken(await createLink(treeId)))
  const remove = () =>
    run(async () => {
      const text = 'L’adresse ne donnera plus accès à l’arbre. Ce qui a déjà été vu ou copié ne peut pas être repris.'
      if (!(await askConfirm('Supprimer le lien public ?', { text, confirm: 'Supprimer', danger: true }))) return
      await removeLink(treeId)
      setToken(null)
      setCopied(false)
    })
  const copy = (url: string) =>
    navigator.clipboard.writeText(url).then(
      () => setCopied(true),
      () => setError('Copie impossible : sélectionnez l’adresse.'),
    )

  return (
    <fieldset className="share-roles share-link" disabled={busy}>
      <legend>Lien public</legend>
      {token === 'attente' ? (
        !error && <p className="muted small">Chargement…</p>
      ) : token === undefined ? (
        <p className="muted small">Le lien public demande de réexécuter le fichier supabase/schema.sql dans Supabase (voir DEPLOIEMENT.md).</p>
      ) : (
        <>
          <p className="muted small">
            {token ? 'Toute personne qui a cette adresse' : 'Avec un lien, toute personne qui a l’adresse'} voit « {name} » sans compte et sans rien pouvoir changer. Les personnes vivantes deviennent
            « Personne vivante » ; leurs photos, le journal de recherche et les énigmes ne sont pas transmis. Relisez quand même les notes et les autres photos : elles peuvent montrer ou citer des vivants.
          </p>
          {token ? (
            <>
              <input readOnly value={linkUrl(token)} aria-label="Adresse du lien public" onFocus={(e) => e.target.select()} />
              <div className="share-link-actions">
                <button type="button" className="btn small primary" onClick={() => copy(linkUrl(token))}>
                  {copied ? '✓ Copié' : 'Copier le lien'}
                </button>
                <button type="button" className="linklike small" onClick={remove}>
                  Supprimer le lien
                </button>
              </div>
            </>
          ) : (
            <button type="button" className="btn small" onClick={create}>
              {busy ? 'Un instant…' : 'Créer un lien public'}
            </button>
          )}
        </>
      )}
      {error && <p className="error small">{error}</p>}
    </fieldset>
  )
}
