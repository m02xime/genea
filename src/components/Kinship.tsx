import { useMemo, useState } from 'react'
import { fullName, type Person } from '../gedcom/model'
import { alliancePath, bloodLinks, type BloodLink } from '../gedcom/kinship'
import { sosaRoot } from '../gedcom/sosa'
import { go, href } from '../router'
import { Empty, PersonChip, useDb } from './common'
import { PersonPicker } from './forms'
import { Icon } from './Icon'

const bare = (id: string) => id.replace(/^@(.*)@$/, '$1')
/** Adresse de la page « Parenté » entre deux personnes. */
export const kinshipArg = (a?: string, b?: string) => [a, b].map((x) => (x ? bare(x) : '')).join('/')

function Slot({ label, person, onPick }: { label: string; person?: Person; onPick: (p: Person) => void }) {
  const [picking, setPicking] = useState(false)
  return (
    <section className="card kin-slot">
      <div className="card-head">
        <h2>{label}</h2>
        {person && (
          <button className="linklike small" onClick={() => setPicking(!picking)}>
            {picking ? 'Annuler' : 'Changer'}
          </button>
        )}
      </div>
      {person && !picking ? <PersonChip p={person} /> : <PersonPicker focus={picking} onPick={(p) => (setPicking(false), onPick(p))} />}
    </section>
  )
}

function Branch({ path }: { path: Person[] }) {
  return (
    <ol className="kin-branch">
      {path.map((p) => (
        <li key={p.id}>
          <PersonChip p={p} />
        </li>
      ))}
    </ol>
  )
}

function Blood({ link, b }: { link: BloodLink; b: Person }) {
  const direct = !link.up || !link.down
  if (direct) return <Branch path={link.up ? link.pathA : link.pathB} />
  return (
    <div className="kin-tree">
      <div className="kin-common">
        <span className="muted small">{link.common.length > 1 ? 'Ancêtres communs' : 'Ancêtre commun'}</span>
        <div className="chips">
          {link.common.map((p) => (
            <PersonChip key={p.id} p={p} />
          ))}
        </div>
      </div>
      <div className="kin-branches">
        <Branch path={link.pathA.slice(1)} />
        <Branch path={link.pathB.slice(1)} />
      </div>
      <p className="muted small">
        Degré de parenté civil : {link.up + link.down} ({link.up} génération{link.up > 1 ? 's' : ''} d’un côté, {link.down} de l’autre jusqu’à {fullName(b)}).
      </p>
    </div>
  )
}

/** Lien de parenté entre deux personnes de l'arbre. */
export function Kinship({ arg, currentId }: { arg?: string; currentId?: string }) {
  const db = useDb()
  const [idA, idB] = (arg ?? '').split('/').map((x) => (x ? `@${bare(x)}@` : undefined))
  const root = sosaRoot(db)
  // Sans précision : la personne consultée et le Sosa 1
  const a = db.persons.get(idA ?? root?.id ?? '')
  const b = db.persons.get(idB ?? (currentId !== a?.id ? currentId ?? '' : ''))
  const blood = useMemo(() => (a && b && a !== b ? bloodLinks(db, a, b) : []), [db, a, b])
  const path = useMemo(() => (a && b && a !== b && !blood.length ? alliancePath(db, a, b) : undefined), [db, a, b, blood])
  const open = (x?: Person, y?: Person) => go('parente', kinshipArg(x?.id, y?.id))

  return (
    <div className="index-page">
      <div className="toolbar">
        <h1>Lien de parenté</h1>
        {a && b && (
          <button className="btn" onClick={() => open(b, a)} title="Échanger les deux personnes">
            ⇄ Inverser
          </button>
        )}
      </div>
      <div className="kin-slots">
        <Slot label="Entre" person={a} onPick={(p) => open(p, b)} />
        <Slot label="et" person={b} onPick={(p) => open(a, p)} />
      </div>
      {!a || !b ? (
        <Empty>Choisissez deux personnes pour savoir ce qui les relie.</Empty>
      ) : a === b ? (
        <Empty>C’est la même personne : choisissez-en une autre.</Empty>
      ) : blood.length ? (
        <>
          <p className="kin-result">
            <b>{fullName(b)}</b> est <mark>{blood[0].name}</mark> de <b>{fullName(a)}</b>
          </p>
          <Blood link={blood[0]} b={b} />
          {blood.length > 1 && (
            <details className="kin-more">
              <summary>
                {blood.length - 1} autre{blood.length > 2 ? 's' : ''} lien{blood.length > 2 ? 's' : ''} par le sang
              </summary>
              {blood.slice(1).map((l) => (
                <section key={l.common[0].id}>
                  <h3>{l.name}</h3>
                  <Blood link={l} b={b} />
                </section>
              ))}
            </details>
          )}
        </>
      ) : path ? (
        <>
          <p className="kin-result">
            Pas d’ancêtre commun connu, mais un lien <mark>par alliance</mark>
          </p>
          <ol className="kin-branch alliance">
            {path.map((s) => (
              <li key={s.person.id}>
                <PersonChip p={s.person} hint={s.relation} />
              </li>
            ))}
          </ol>
        </>
      ) : (
        <Empty>
          Aucun lien connu dans cet arbre entre ces deux personnes.
          <br />
          <a href={href('verifier', 'pistes')}>
            <Icon name="check" size={15} /> Voir les pistes de recherche
          </a>
        </Empty>
      )}
    </div>
  )
}
