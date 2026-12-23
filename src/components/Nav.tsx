// Navigation : onglets en haut sur ordinateur, barre du bas sur téléphone.

import { useEffect, useRef, useState } from 'react'
import { href } from '../router'
import { Modal } from './forms'
import { Icon, type IconName } from './Icon'
import { Menu } from './Menu'

type Page = [view: string, label: string]

const PERSON: Page[] = [['fiche', 'Fiche'], ['famille', 'Famille'], ['arbre', 'Ascendance'], ['descendance', 'Descendance']]
const TREE: Page[] = [['parente', 'Parenté'], ['carte', 'Carte'], ['frise', 'Frise'], ['statistiques', 'Statistiques'], ['recherche', 'Recherche'], ['verifier', 'Vérifier']]
const LISTS: Page[] = [['noms', 'Patronymes'], ['lieux', 'Lieux'], ['metiers', 'Métiers'], ['sources', 'Sources'], ['album', 'Album'], ['livre', 'Livre de famille']]

export const PERSON_VIEWS = PERSON.map(([v]) => v)
export const pageTitle = (view: string) => [...PERSON, ...TREE, ...LISTS].find(([v]) => v === view)?.[1]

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
  const links = useRef<HTMLDivElement>(null)
  // Fenêtre étroite : l'onglet actif reste visible dans la barre qui défile
  useEffect(() => {
    links.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'center' })
  }, [props.tab])
  const list = LISTS.find(([v]) => v === props.tab)
  return (
    <nav className="tabs" aria-label="Pages">
      <div className="tabs-links" ref={links}>
        {[['accueil', 'Accueil'] as Page, ...PERSON, ...TREE].map((p) => (
          <PageLink key={p[0]} page={p} {...props} />
        ))}
      </div>
      <Menu className="tabs-more" buttonClass={list ? 'on' : ''} label="Patronymes, lieux, métiers, sources, album, livre de famille" button={<>{list?.[1] ?? 'Plus'} ▾</>}>
        {LISTS.map((p) => (
          <PageLink key={p[0]} page={p} {...props} />
        ))}
      </Menu>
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
            {(
              [
                ['Personne', PERSON],
                ['Arbre', TREE],
                ['Listes et documents', LISTS],
              ] as [string, Page[]][]
            ).map(([title, pages]) => (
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
