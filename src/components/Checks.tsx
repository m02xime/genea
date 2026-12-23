import { useMemo, useState } from 'react'
import { checkTree, type CheckKind, type Issue } from '../gedcom/checks'
import { fullName, lifespan } from '../gedcom/model'
import { href } from '../router'
import { getPref, setPref } from '../storage'
import { SexDot, useDb } from './common'
import { MergeDialog } from './MergeDialog'

const KINDS: [CheckKind, string, string][] = [
  ['dates', 'Dates incohérentes', 'Un événement ne peut pas avoir eu lieu à cette date.'],
  ['ages', 'Âges surprenants', 'Possible, mais rare : à vérifier sur l’acte.'],
  ['doublons', 'Doublons probables', 'Peut-être la même personne saisie deux fois.'],
  ['liens', 'Liens à revoir', 'Personnes isolées ou mal reliées.'],
]
/** Ce qui est contrôlé, montré quand il n'y a rien à signaler. */
const CHECKED: [string, string][] = [
  ['Dates', 'naissance, mariage et décès dans le bon ordre, aucune date dans le futur'],
  ['Âges', 'pas plus de 110 ans au décès, un âge plausible pour les parents et les mariés'],
  ['Doublons', 'pas deux fiches du même nom nées la même année'],
  ['Liens', 'personne sans famille, ni enregistré comme son propre parent'],
]
const PAGE = 50

/** Alertes que l'utilisateur a déclarées exactes. */
export function readIgnored(treeId?: string): Set<string> {
  try {
    return new Set(JSON.parse(getPref(`checksOk:${treeId}`) ?? '[]'))
  } catch {
    return new Set()
  }
}

/** Contrôle de cohérence de l'arbre. */
export function Checks({ treeId }: { treeId?: string }) {
  const db = useDb()
  const [ignored, setIgnored] = useState(() => readIgnored(treeId))
  const [showIgnored, setShowIgnored] = useState(false)
  const [merging, setMerging] = useState<Issue | null>(null)
  const [limits, setLimits] = useState<Record<string, number>>({})
  const issues = useMemo(() => checkTree(db), [db])
  const active = issues.filter((i) => !ignored.has(i.key))
  const hidden = issues.length - active.length
  const shown = showIgnored ? issues : active

  const toggle = (i: Issue) => {
    const next = new Set(ignored)
    if (!next.delete(i.key)) next.add(i.key)
    setIgnored(next)
    setPref(`checksOk:${treeId}`, next.size ? JSON.stringify([...next]) : null)
  }
  const more = (key: string, total: number) =>
    total > (limits[key] ?? PAGE) && (
      <button className="btn small" onClick={() => setLimits({ ...limits, [key]: (limits[key] ?? PAGE) + 200 })}>
        Afficher la suite ({(total - (limits[key] ?? PAGE)).toLocaleString('fr-FR')})
      </button>
    )

  return (
    <div className="index-page checks">
      <div className="toolbar">
        <h1>Vérifier l’arbre</h1>
        <a className="btn" href={href('recherche')}>
          Recherche en archives
        </a>
      </div>

      <>
          {!shown.length && (
            <section className="card">
              <h2>✓ Aucune incohérence trouvée</h2>
              <p className="muted small">
                {db.persons.size.toLocaleString('fr-FR')} personne{db.persons.size > 1 ? 's' : ''} contrôlée{db.persons.size > 1 ? 's' : ''}. Ces points sont revus à chaque modification :
              </p>
              <ul className="checked">
                {CHECKED.map(([title, detail]) => (
                  <li key={title}>
                    <b>{title}</b> <span className="muted small">{detail}</span>
                  </li>
                ))}
              </ul>
              <h3>Pour continuer</h3>
              <div className="next-steps">
                <a className="btn" href={href('recherche')}>
                  Prochains actes à trouver
                </a>
                <a className="btn" href={href('recherche', 'lacunes')}>
                  Informations manquantes
                </a>
                <a className="btn" href={href('statistiques')}>
                  Statistiques
                </a>
              </div>
            </section>
          )}
          {KINDS.map(([kind, title, hint]) => {
            const list = shown.filter((i) => i.kind === kind)
            if (!list.length) return null
            return (
              <section className="card" key={kind}>
                <h2>
                  {title} <span className="count">{list.length}</span>
                </h2>
                <p className="muted small">{hint}</p>
                <ul className="check-list">
                  {list.slice(0, limits[kind] ?? PAGE).map((i) => (
                    <li key={i.key} className={ignored.has(i.key) ? 'ignored' : ''}>
                      <div>
                        <span className="check-text">{i.text}</span>
                        <span className="check-persons">
                          {i.persons.map((p) => (
                            <a key={p.id} href={href('fiche', p.id)}>
                              <SexDot sex={p.sex} /> {fullName(p)} <span className="muted small">{lifespan(p)}</span>
                            </a>
                          ))}
                        </span>
                      </div>
                      {kind === 'doublons' && i.persons.length > 1 && (
                        <button className="btn small primary edit-only" onClick={() => setMerging(i)}>
                          Comparer et fusionner
                        </button>
                      )}
                      <button className="btn small" onClick={() => toggle(i)} title={ignored.has(i.key) ? 'Signaler à nouveau' : 'C’est exact : ne plus signaler'}>
                        {ignored.has(i.key) ? 'Rétablir' : 'C’est exact'}
                      </button>
                    </li>
                  ))}
                </ul>
                {more(kind, list.length)}
              </section>
            )
          })}
          {hidden > 0 && (
            <button className="linklike small" onClick={() => setShowIgnored(!showIgnored)}>
              {showIgnored ? 'Masquer' : 'Afficher'} {hidden > 1 ? `les ${hidden} alertes écartées` : 'l’alerte écartée'}
            </button>
          )}
      </>
      {merging && <MergeDialog a={merging.persons[0]} b={merging.persons[1]} onClose={() => setMerging(null)} />}
    </div>
  )
}
