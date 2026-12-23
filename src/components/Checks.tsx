import { useMemo, useState } from 'react'
import { checkTree, researchLeads, type CheckKind, type Issue } from '../gedcom/checks'
import { fullName, lifespan } from '../gedcom/model'
import { go, href } from '../router'
import { getPref, setPref } from '../storage'
import { Empty, SexDot, useDb } from './common'

const KINDS: [CheckKind, string, string][] = [
  ['dates', 'Dates incohérentes', 'Un événement ne peut pas avoir eu lieu à cette date.'],
  ['ages', 'Âges surprenants', 'Possible, mais rare : à vérifier sur l’acte.'],
  ['doublons', 'Doublons probables', 'Peut-être la même personne saisie deux fois.'],
  ['liens', 'Liens à revoir', 'Personnes isolées ou mal reliées.'],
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

/** Contrôle de cohérence et pistes de recherche. */
export function Checks({ treeId, tab }: { treeId?: string; tab: 'issues' | 'leads' }) {
  const db = useDb()
  const [ignored, setIgnored] = useState(() => readIgnored(treeId))
  const [showIgnored, setShowIgnored] = useState(false)
  const [limits, setLimits] = useState<Record<string, number>>({})
  const issues = useMemo(() => checkTree(db), [db])
  const leads = useMemo(() => researchLeads(db), [db])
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
        <div className="seg">
          <button className={tab === 'issues' ? 'on' : ''} aria-pressed={tab === 'issues'} onClick={() => go('verifier')}>
            Incohérences ({active.length.toLocaleString('fr-FR')})
          </button>
          <button className={tab === 'leads' ? 'on' : ''} aria-pressed={tab === 'leads'} onClick={() => go('verifier', 'pistes')}>
            Pistes de recherche ({leads.length.toLocaleString('fr-FR')})
          </button>
        </div>
      </div>

      {tab === 'issues' ? (
        <>
          {!shown.length && <Empty>Aucune incohérence trouvée.</Empty>}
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
      ) : (
        <section className="card">
          <p className="muted small">Ascendants directs du Sosa 1 auxquels il manque une information, les plus proches d’abord.</p>
          {!leads.length && <Empty>Rien à compléter.</Empty>}
          <ul className="check-list">
            {leads.slice(0, limits.leads ?? PAGE).map((l) => (
              <li key={l.person.id}>
                <div>
                  <span className="check-persons">
                    <a href={href('fiche', l.person.id)}>
                      <span className="sosa">{l.sosa.toLocaleString('fr-FR')}</span> {fullName(l.person)} <span className="muted small">{lifespan(l.person)}</span>
                    </a>
                  </span>
                  <span className="muted small">Manque : {l.missing.join(', ')}</span>
                </div>
                <a className="btn small" href={href('fiche', l.person.id)}>
                  Compléter
                </a>
              </li>
            ))}
          </ul>
          {more('leads', leads.length)}
        </section>
      )}
    </div>
  )
}
