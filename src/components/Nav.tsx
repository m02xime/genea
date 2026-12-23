// Navigation : onglets en haut sur ordinateur, barre du bas sur téléphone.

import { useState } from 'react'
import { href } from '../router'
import { Modal } from './forms'
import { Icon, type IconName } from './Icon'
import { Menu } from './Menu'

type Page = [view: string, label: string]

const PERSON: Page[] = [['fiche', 'Fiche'], ['famille', 'Famille'], ['arbre', 'Ascendance'], ['descendance', 'Descendance']]
const GROUPS: [title: string, pages: Page[]][] = [
  ['Personne', PERSON],
  ['Arbre', [['parente', 'Parenté'], ['carte', 'Carte'], ['frise', 'Frise'], ['noms', 'Patronymes'], ['lieux', 'Lieux'], ['metiers', 'Métiers'], ['statistiques', 'Statistiques']]],
  ['Recherches', [['recherche', 'Recherche en archives'], ['verifier', 'Vérifier l’arbre'], ['sources', 'Sources']]],
  ['Documents', [['album', 'Album'], ['livre', 'Livre de famille']]],
]

export const PERSON_VIEWS = PERSON.map(([v]) => v)
export const pageTitle = (view: string) => GROUPS.flatMap(([, pages]) => pages).find(([v]) => v === view)?.[1]

interface Props {
  /** page affichée */
  tab: string
  /** personne sur laquelle ouvrir la fiche et les arbres */
  personId?: string
}

function PageLink({ page: [view, label], tab, personId, icon }: Props & { page: Page; icon?: IconName }) {
  return (
    <a className={tab === view ? 'on' : ''} aria-current={tab === view ? 'page' : undefined} href={href(view, PERSON_VIEWS.includes(view) ? personId : undefined)}>
      {icon && <Icon name={icon} size={22} />}
      {label}
    </a>
  )
}

export function Tabs(props: Props) {
  return (
    <nav className="tabs" aria-label="Pages">
      <PageLink page={['accueil', 'Accueil']} {...props} />
      {GROUPS.map(([title, pages]) => {
        const here = pages.find(([v]) => v === props.tab)
        return (
          <Menu key={title} className="tabs-group" buttonClass={here ? 'on' : ''} label={`${title} : ${pages.map(([, label]) => label.toLowerCase()).join(', ')}`} button={<>{title} ▾</>}>
            {pages.map((p) => (
              <PageLink key={p[0]} page={p} {...props} />
            ))}
          </Menu>
        )
      })}
    </nav>
  )
}

/** Téléphone : les pages les plus utiles sous le pouce, les autres derrière « Plus ». */
export function BottomNav({ onList, ...props }: Props & { onList: () => void }) {
  const [more, setMore] = useState(false)
  const main = ['accueil', 'fiche', 'arbre']
  return (
    <>
      <nav className="bottomnav" aria-label="Pages">
        <PageLink page={['accueil', 'Accueil']} icon="home" {...props} />
        <PageLink page={['fiche', 'Fiche']} icon="person" {...props} />
        <PageLink page={['arbre', 'Arbre']} icon="up" {...props} />
        <button type="button" onClick={onList}>
          <Icon name="list" size={22} />
          Personnes
        </button>
        <button type="button" className={main.includes(props.tab) ? '' : 'on'} onClick={() => setMore(true)} aria-haspopup="dialog">
          <Icon name="more" size={22} />
          Plus
        </button>
      </nav>
      {more && (
        <Modal title="Toutes les pages" onClose={() => setMore(false)}>
          <div className="pages" onClick={(e) => (e.target as Element).closest('a') && setMore(false)}>
            {GROUPS.map(([title, pages]) => (
              <section key={title}>
                <h3>{title}</h3>
                <div className="pages-grid">
                  {pages.map((p) => (
                    <PageLink key={p[0]} page={p} {...props} />
                  ))}
                </div>
              </section>
            ))}
          </div>
        </Modal>
      )}
    </>
  )
}
