import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { unlinkChild, unlinkSpouse } from '../gedcom/edit'
import { ageAt, fullName, halfSiblingVia, inLawsOf, otherParentsOf, parentsOf, roleLabel, siblingsOf, unionsOf, type Citation, type Family, type GEvent, type Media, type Person } from '../gedcom/model'
import { serialize, type GNode } from '../gedcom/parse'
import { yearLabel } from '../gedcom/dates'
import { careerOf, sameAsAncestor } from '../gedcom/occupations'
import { bloodLinks } from '../gedcom/kinship'
import { birthPeriod, deathPeriod, lifeStatus, marriagePeriod, periodText, usefulPeriod, type Period } from '../gedcom/period'
import { setSosaRoot, sosaNumbers, sosaRoot, sosaRootIsDeclared } from '../gedcom/sosa'
import { isStory, storyBody, storyNote } from '../gedcom/story'
import { useEditor } from '../editor'
import { ActDialog } from './ActDialog'
import { FavoriteStar } from '../favorites'
import { href } from '../router'
import { Empty, EventLine, Notes, PersonChip, PersonLink, useDb } from './common'
import { Citations } from './Citations'
import { Icon } from './Icon'
import { kinshipArg } from './Kinship'
import { Menu } from './Menu'
import { MergeDialog } from './MergeDialog'
import { StoryDialog } from './StoryDialog'
import { MediaDialog, MediaThumb, MediaViewer, Portrait } from './MediaUI'
import { AddPersonDialog, CitationsDialog, confirmDeletePerson, EventDialog, IdentityDialog, NotesDialog, type Relation } from './EditDialogs'

interface TimelineItem {
  e: GEvent
  kind: 'self' | 'family' | 'relative'
  who?: Person
  relation?: string
  family?: Family
}

type Dialog =
  | { type: 'identity' }
  | { type: 'event'; owner: GNode; kind: 'INDI' | 'FAM'; event?: GEvent; defaultTag?: string }
  | { type: 'notes' }
  | { type: 'story' }
  | { type: 'merge' }
  | { type: 'act' }
  | { type: 'citations' }
  | { type: 'add'; relation: Relation; familyId?: string }
  | { type: 'media'; media?: Media; files?: File[]; owner?: GNode }

const relLabel = (p: Person, m: string, f: string, u: string) => (p.sex === 'M' ? m : p.sex === 'F' ? f : u)

/** Carte de personne avec bouton « détacher » au survol. */
function RelChip({ p, onUnlink, title, hint }: { p: Person; onUnlink: () => void; title: string; hint?: string }) {
  return (
    <div className="relchip">
      <PersonChip p={p} hint={hint} />
      <button type="button" className="unlink" title={title} aria-label={`${title} : ${fullName(p)}`} onClick={onUnlink}>
        <Icon name="close" size={11} />
      </button>
    </div>
  )
}

function AddButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button type="button" className="chip chip-add" onClick={onClick}>
      + {children}
    </button>
  )
}

function EditIcon({ onClick, title }: { onClick: () => void; title: string }) {
  return (
    <button type="button" className="editbtn" onClick={onClick} title={title} aria-label={title}>
      <Icon name="edit" size={15} />
    </button>
  )
}

export function PersonPage({ id }: { id: string }) {
  const db = useDb()
  const editor = useEditor()
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [viewer, setViewer] = useState<number | null>(null)
  const [dropping, setDropping] = useState(false)
  const p = db.persons.get(id)
  useKey('e', useCallback(() => setDialog({ type: 'identity' }), []), !dialog && viewer === null && !!p && !editor.readOnly)

  const data = useMemo(() => {
    if (!p) return null
    const parents = parentsOf(db, p)
    const siblings = siblingsOf(db, p)
    const unions = unionsOf(db, p)

    // Chronologie : événements propres + mariages, naissances des enfants, décès des proches
    const items: TimelineItem[] = p.events.map((e) => ({ e, kind: 'self' }))
    for (const u of unions) {
      for (const e of u.family.events) items.push({ e, kind: 'family', who: u.spouse, relation: 'avec', family: u.family })
      for (const c of u.children) {
        if (c.birth) items.push({ e: c.birth, kind: 'relative', who: c, relation: relLabel(c, 'de son fils', 'de sa fille', 'de son enfant') })
      }
      if (u.spouse?.death?.date) items.push({ e: u.spouse.death, kind: 'relative', who: u.spouse, relation: relLabel(u.spouse, 'de son époux', 'de son épouse', 'de son conjoint') })
    }
    for (const [par, rel] of [[parents.father, 'de son père'], [parents.mother, 'de sa mère']] as const) {
      if (par?.death?.date) items.push({ e: par.death, kind: 'relative', who: par, relation: rel })
    }
    const birthSort = p.birth?.date?.sort ?? 0
    const deathSort = p.death?.date?.sort ?? Infinity
    // La naissance ouvre la chronologie, même quand un autre événement n'est connu que par la même année
    const order = (e: GEvent) => (e === p.birth && e.date ? 0 : e.date?.sort || 9e9)
    const timeline = items
      .filter((it) => it.kind !== 'relative' || ((it.e.date?.sort ?? 0) >= birthSort && (it.e.date?.sort ?? 0) <= deathSort))
      .map((it, i) => ({ ...it, i }))
      .sort((a, b) => order(a.e) - order(b.e) || a.i - b.i)

    const events = [...p.events, ...unions.flatMap((u) => u.family.events)]
    const eventContext = (e: GEvent) => [e.label, yearLabel(e.date)].filter(Boolean).join(' ')
    const gallery: { m: Media; owner: GNode; context?: string }[] = [
      ...p.media.filter((m) => !m.face).map((m) => ({ m, owner: p.node })),
      ...events.flatMap((e) => e.media.map((m) => ({ m, owner: e.node, context: eventContext(e) }))),
    ]
    // Photos où la personne est désignée
    for (const m of p.media) if (m.face && !gallery.some((x) => x.m.file === m.file)) gallery.push({ m, owner: p.node })
    // Documents joints aux citations de sources (scan de l'acte…) ; un fichier déjà présent n'est pas répété
    const cited = (list: Citation[], context?: string) =>
      list.flatMap((c) => (c.node ? c.media.map((m) => ({ m, owner: c.node!, context: [context, c.title ?? 'Source'].filter(Boolean).join(' · ') })) : []))
    for (const g of [...cited(p.citations), ...events.flatMap((e) => cited(e.citations, eventContext(e)))]) {
      if (!gallery.some((x) => x.m.file === g.m.file)) gallery.push(g)
    }

    // Lien avec la famille de parents principale quand il n'est pas de naissance (seule une famille adoptive est connue…)
    const mainKind = p.parentLinks.find((l) => l.family === parents.family?.id)?.kind
    // Relations avec une personne de l'arbre, ou seulement nommée (témoin sans fiche : ASSO @VOID@ en GEDCOM 7)
    const associations = p.associations
      .map((a) => ({ ...a, person: a.personId ? db.persons.get(a.personId) : undefined }))
      .filter((a) => a.person || a.name)
    return {
      parents,
      parentKind: mainKind && !/^(birth|natural|biological)$/i.test(mainKind) ? roleLabel(mainKind) : undefined,
      otherParents: otherParentsOf(db, p),
      siblings,
      unions,
      inLaws: inLawsOf(db, p),
      associations,
      timeline,
      gallery,
    }
  }, [db, p])

  // Ce que les dates de la famille disent d'une naissance, d'un mariage ou d'un décès manquant ou imprécis
  const periods = useMemo(() => {
    if (!p) return []
    const out: [string, Period | undefined, string][] = [['Naissance', usefulPeriod(p.birth, birthPeriod(db, p)), 'naissance']]
    for (const u of unionsOf(db, p)) if (u.spouse) out.push([`Mariage avec ${fullName(u.spouse)}`, usefulPeriod(u.family.marriage, marriagePeriod(db, u.family)), u.family.id])
    if (lifeStatus(db, p) !== 'vivant') out.push(['Décès', usefulPeriod(p.death, deathPeriod(db, p)), 'deces'])
    return out.filter((x): x is [string, Period, string] => !!x[1])
  }, [db, p])

  // Lien avec le Sosa 1 de l'arbre, affiché sous le nom
  const root = sosaRoot(db)
  const { kin, sosa } = useMemo(() => {
    if (!p || !root || p === root) return {}
    const link = bloodLinks(db, root, p)[0]
    return { kin: link, sosa: link && !link.down ? sosaNumbers(db, root).get(p.id) : undefined }
  }, [db, p, root])

  if (!p || !data) return <Empty>Personne introuvable ({id}).</Empty>
  const { parents, parentKind, otherParents, siblings, unions, inLaws, associations, timeline, gallery } = data
  const openMedia = (m: Media) => {
    const exact = gallery.findIndex((g) => g.m === m)
    const i = exact >= 0 ? exact : gallery.findIndex((g) => g.m.file === m.file)
    if (i >= 0) setViewer(i)
  }
  const deathAge = p.death?.tag === 'DEAT' ? ageAt(p, p.death.date) : undefined
  const career = careerOf(p)
  const story = storyNote(p)
  const notes = p.notes.filter((n) => !isStory(n))
  const close = () => setDialog(null)
  const parentFam = parents.family
  // Après une suppression, on reste dans la famille
  const relative = unions.find((u) => u.spouse)?.spouse ?? parents.father ?? parents.mother ?? siblings[0] ?? unions[0]?.children[0]

  const unlinkParent = (parent: Person) =>
    parentFam && editor.apply(`${fullName(parent)} détaché(e) comme parent`, (d) => unlinkSpouse(d, parentFam.id, parent.id))

  return (
    <article className="person">
      <header className={`person-head head-${p.sex}`}>
        <Portrait media={p.media} />
        <div className="person-head-text">
          <h1>
            {p.title && <span className="person-title">{p.title} </span>}
            {p.given} <span className="surname">{p.surname}</span>
            <EditIcon onClick={() => setDialog({ type: 'identity' })} title="Modifier l’identité (E)" />
            <FavoriteStar personId={p.id} name={fullName(p)} className="big" />
          </h1>
          {kin && root && (
            <a className="kin-badge" href={href('parente', kinshipArg(root.id, p.id))} title="Voir le chemin entre les deux personnes">
              {kin.name.charAt(0).toUpperCase() + kin.name.slice(1)} de {fullName(root)}
              {sosa !== undefined && ` · Sosa ${sosa.toLocaleString('fr-FR')}`}
            </a>
          )}
          {p.nickname && <div className="muted">dit « {p.nickname} »</div>}
          <div className="person-vitals">
            {p.birth ? (
              <div>
                <span className="vital-sym">{p.birth.tag === 'BIRT' ? '✶' : '≈'}</span> {p.birth.tag === 'BIRT' ? 'Né' : 'Baptisé'}
                {p.sex === 'F' ? 'e' : ''} <EventLine e={p.birth} sentence />
                <EditIcon onClick={() => setDialog({ type: 'event', owner: p.node, kind: 'INDI', event: p.birth })} title="Modifier" />
              </div>
            ) : (
              <button type="button" className="linklike small edit-only" onClick={() => setDialog({ type: 'event', owner: p.node, kind: 'INDI', defaultTag: 'BIRT' })}>
                + Ajouter la naissance
              </button>
            )}
            {p.death ? (
              <div>
                <span className="vital-sym">✝</span> {p.death.tag === 'DEAT' ? 'Décédé' : 'Inhumé'}
                {p.sex === 'F' ? 'e' : ''} <EventLine e={p.death} sentence />
                {deathAge !== undefined && <span className="muted"> — à {deathAge} ans</span>}
                <EditIcon onClick={() => setDialog({ type: 'event', owner: p.node, kind: 'INDI', event: p.death })} title="Modifier" />
              </div>
            ) : (
              <button type="button" className="linklike small edit-only" onClick={() => setDialog({ type: 'event', owner: p.node, kind: 'INDI', defaultTag: 'DEAT' })}>
                + Ajouter le décès
              </button>
            )}
          </div>
          {career.length > 0 && (
            <div className="occupations">
              {[...new Map(career.map((c) => [c.key, c])).values()].map((c, i) => (
                <span key={c.key}>
                  {i > 0 && ' · '}
                  <a href={href('metiers', c.key)} title={`${c.sector.name} — voir toutes les personnes de ce métier`}>
                    {c.label}
                  </a>
                </span>
              ))}
            </div>
          )}
        </div>
        <nav className="person-actions">
          <a className="btn" href={href('famille', p.id)} title="Sa famille sur un plan (raccourci : V)">
            <Icon name="person" size={16} /> Famille
          </a>
          <a className="btn" href={href('arbre', p.id)} title="Raccourci : A">
            <Icon name="up" size={16} /> Ascendance
          </a>
          <a className="btn" href={href('descendance', p.id)} title="Raccourci : D">
            <Icon name="down" size={16} /> Descendance
          </a>
          <a className="btn" href={href('parente', kinshipArg(root?.id === p.id ? undefined : root?.id, p.id))} title="Lien de parenté avec une autre personne">
            <Icon name="link" size={16} /> Parenté
          </a>
          {sosaRoot(db)?.id === p.id ? (
            <span
              className="btn sosa1"
              title={
                sosaRootIsDeclared(db)
                  ? 'Sosa 1 de l’arbre : la numérotation Sosa part de cette personne'
                  : 'Sosa 1 de l’arbre par défaut (première personne du fichier) : la numérotation Sosa part de cette personne'
              }
            >
              ★ Sosa 1
            </span>
          ) : null}
          <button type="button" className="btn edit-only" onClick={() => setDialog({ type: 'act' })} title="Naissance, mariage ou décès : l’événement, les parents, les témoins, la source et l’image en une fois">
            <Icon name="edit" size={16} /> Saisir un acte
          </button>
          <Menu button={<Icon name="more" size={16} />} buttonClass="btn" label="Autres actions sur cette personne">
            {p.events.some((e) => e.place) && <a href={href('trajet', p.id)}>Son parcours sur la carte</a>}
            {root?.id !== p.id && (
              <button
                type="button"
                className="edit-only direct-only"
                onClick={() => editor.apply(`${fullName(p)} défini(e) comme Sosa 1`, (d) => setSosaRoot(d, p.id))}
                title="Faire partir de cette personne la numérotation Sosa (ascendance, carte). Le choix est enregistré dans l’arbre."
              >
                Définir comme Sosa 1
              </button>
            )}
            <button type="button" className="edit-only" onClick={() => setDialog({ type: 'merge' })} title="Une autre fiche désigne la même personne">
              Fusionner avec une autre fiche…
            </button>
            <button type="button" className="edit-only danger" onClick={() => confirmDeletePerson(editor, p, relative?.id)}>
              Supprimer cette personne…
            </button>
          </Menu>
        </nav>
      </header>

      <div className="person-grid">
        <div className="person-col">
          <section className="card family o1">
            <h2>Famille</h2>
            <h3>Parents</h3>
            <div className="chips two">
              {parents.father ? (
                <RelChip p={parents.father} hint={parentKind} title="Détacher ce père" onUnlink={() => unlinkParent(parents.father!)} />
              ) : editor.readOnly ? (
                <div className="chip chip-empty">Père inconnu</div>
              ) : (
                <AddButton onClick={() => setDialog({ type: 'add', relation: 'father' })}>Ajouter le père</AddButton>
              )}
              {parents.mother ? (
                <RelChip p={parents.mother} hint={parentKind} title="Détacher cette mère" onUnlink={() => unlinkParent(parents.mother!)} />
              ) : editor.readOnly ? (
                <div className="chip chip-empty">Mère inconnue</div>
              ) : (
                <AddButton onClick={() => setDialog({ type: 'add', relation: 'mother' })}>Ajouter la mère</AddButton>
              )}
            </div>
            {parentFam && (parents.father || parents.mother) && (
              <div className="small muted">
                {parentFam.marriage ? (
                  <>
                    Mariés <EventLine e={parentFam.marriage} sentence />{' '}
                  </>
                ) : null}
                <button
                  type="button"
                  className="linklike edit-only"
                  onClick={() =>
                    setDialog({ type: 'event', owner: parentFam.node, kind: 'FAM', event: parentFam.marriage, defaultTag: 'MARR' })
                  }
                >
                  {parentFam.marriage ? 'modifier' : '+ mariage des parents'}
                </button>
              </div>
            )}

            {otherParents.map((o) => (
              <div key={o.family.id}>
                <h3>Autres parents ({o.kind})</h3>
                <div className="chips two">
                  <PersonChip p={o.father} hint={o.father ? o.kind : 'Père inconnu'} />
                  <PersonChip p={o.mother} hint={o.mother ? o.kind : 'Mère inconnue'} />
                </div>
              </div>
            ))}

            <h3>
              Frères et sœurs {siblings.length > 0 && `(${siblings.length})`}
            </h3>
            <div className="chips">
              {siblings.map((s) => {
                const via = halfSiblingVia(db, p, s)
                return (
                  <PersonChip
                    key={s.id}
                    p={s}
                    hint={via && `${relLabel(s, 'demi-frère', 'demi-sœur', 'demi-frère ou sœur')} · par ${via === 'father' ? 'le père' : 'la mère'}`}
                  />
                )
              })}
              {editor.readOnly && !siblings.length && <span className="muted small">Aucun connu.</span>}
              <AddButton onClick={() => setDialog({ type: 'add', relation: 'sibling' })}>Frère / sœur</AddButton>
            </div>

            {unions.map((u, i) => (
              <div className="union" key={u.family.id}>
                <h3>
                  {unions.length > 1 ? `Union ${i + 1}` : 'Union'}
                  {u.family.marriage && (
                    <span className="union-date">
                      {' '}
                      — <EventLine e={u.family.marriage} />
                    </span>
                  )}
                  <EditIcon
                    onClick={() => setDialog({ type: 'event', owner: u.family.node, kind: 'FAM', event: u.family.marriage, defaultTag: 'MARR' })}
                    title={u.family.marriage ? 'Modifier le mariage' : 'Ajouter le mariage'}
                  />
                </h3>
                {u.spouse ? (
                  <RelChip p={u.spouse} title="Détacher ce conjoint" onUnlink={() => editor.apply(`${fullName(u.spouse!)} détaché(e)`, (d) => unlinkSpouse(d, u.family.id, u.spouse!.id))} />
                ) : (
                  <div className="chip chip-empty">Conjoint inconnu</div>
                )}
                <h4>Enfants {u.children.length > 0 && `(${u.children.length})`}</h4>
                <div className="chips">
                  {u.children.map((c) => (
                    <RelChip key={c.id} p={c} title="Détacher cet enfant" onUnlink={() => editor.apply(`${fullName(c)} détaché(e)`, (d) => unlinkChild(d, u.family.id, c.id))} />
                  ))}
                  <AddButton onClick={() => setDialog({ type: 'add', relation: 'child', familyId: u.family.id })}>Enfant</AddButton>
                </div>
                <Notes list={u.family.notes} />
              </div>
            ))}
            <div className="chips union-add">
              <AddButton onClick={() => setDialog({ type: 'add', relation: 'spouse' })}>{unions.length ? 'Autre union' : 'Conjoint'}</AddButton>
              {!unions.length && <AddButton onClick={() => setDialog({ type: 'add', relation: 'child' })}>Enfant (conjoint inconnu)</AddButton>}
            </div>

            {associations.length > 0 && (
              <div className="inlaws">
                <h3 className="inlaws-title">Autres relations ({associations.length})</h3>
                <div className="chips">
                  {associations.map((a, i) =>
                    a.person ? (
                      <PersonChip key={i} p={a.person} hint={[a.role, a.context].filter(Boolean).join(' · ')} />
                    ) : (
                      <div key={i} className="chip chip-U" title="Personne citée dans le fichier, sans fiche dans l’arbre">
                        <span className="chip-name">{a.name}</span>
                        <span className="chip-meta">
                          <span className="chip-hint">{[a.role, a.context].filter(Boolean).join(' · ')}</span>
                        </span>
                      </div>
                    ),
                  )}
                </div>
              </div>
            )}

            {inLaws.length > 0 && (
              <div className="inlaws">
                <h3 className="inlaws-title">Belle-famille</h3>
                {inLaws.map((g) => (
                  <div key={g.title}>
                    <h4>
                      {g.title} ({g.items.length})
                    </h4>
                    <div className="chips">
                      {g.items.map(({ person, hint }) => (
                        <PersonChip key={person.id} p={person} hint={hint} />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {periods.length > 0 && (
            <section className="card o4">
              <h2>Périodes probables</h2>
              <p className="muted small">Déduites des dates de la famille : où chercher les actes manquants.</p>
              <dl className="periods">
                {periods.map(([label, period, key]) => (
                  <div key={key}>
                    <dt>
                      {label} : <b>{periodText(period)}</b>
                    </dt>
                    {[period.from, period.to].map(
                      (c, i) =>
                        c && (
                          <dd key={i} className="muted small">
                            {c.text}
                            {c.person && (
                              <>
                                {' '}
                                (<PersonLink p={c.person} />)
                              </>
                            )}
                          </dd>
                        ),
                    )}
                  </div>
                ))}
              </dl>
            </section>
          )}

          {(story || !editor.readOnly) && (
            <section className="card o6">
              <div className="card-head">
                <h2>Récit de vie</h2>
                <button type="button" className="btn small edit-only" onClick={() => setDialog({ type: 'story' })}>
                  {story ? 'Modifier' : 'Écrire un brouillon'}
                </button>
              </div>
              {story ? <div className="story">{storyBody(story)}</div> : <p className="muted small">Un premier texte peut être rédigé d’après les dates, les métiers et les événements de la fiche.</p>}
            </section>
          )}

          <section className="card o6">
            <div className="card-head">
              <h2>Notes</h2>
              <button type="button" className="btn small edit-only" onClick={() => setDialog({ type: 'notes' })}>
                {notes.length ? 'Modifier' : '+ Note'}
              </button>
            </div>
            {p.altNames.length > 0 && <p className="muted">Autres noms : {p.altNames.join(', ')}</p>}
            {notes.length ? <Notes list={notes} /> : <p className="muted small">Aucune note.</p>}
          </section>

          <section className="card o7">
            <div className="card-head">
              <h2>Sources</h2>
              <button type="button" className="btn small edit-only" onClick={() => setDialog({ type: 'citations' })}>
                {p.citations.length ? 'Modifier' : '+ Source'}
              </button>
            </div>
            {p.citations.length ? <Citations list={p.citations} onMedia={openMedia} /> : <p className="muted small">Aucune source attachée à la personne.</p>}
          </section>
        </div>
        <div className="person-col">
          {career.length > 0 && (
            <section className="card o2">
              <div className="card-head">
                <h2>Parcours professionnel</h2>
                <button type="button" className="btn small edit-only" onClick={() => setDialog({ type: 'event', owner: p.node, kind: 'INDI', defaultTag: 'OCCU' })}>
                  + Profession
                </button>
              </div>
              <ol className="career">
                {career.map((c, i) => {
                  const heir = sameAsAncestor(db, p, c.key)
                  return (
                    <li key={i}>
                      <span className="career-date">{c.event.date?.text ?? 'date inconnue'}</span>
                      <span className="career-what">
                        <span className="occ-icon" title={c.sector.name}>
                          {c.sector.icon}
                        </span>{' '}
                        <a href={href('metiers', c.key)}>{c.label}</a>
                        {c.age !== undefined && <span className="muted"> · à {c.age} ans</span>}
                        {c.event.place && (
                          <>
                            {' '}
                            · <a href={href('lieux', c.event.place)}>{c.event.place.split(',')[0]}</a>
                          </>
                        )}
                        {heir && (
                          <span className="chip-hint">
                            {' '}
                            · comme{' '}
                            <a href={href('fiche', heir.person.id)} title={fullName(heir.person)}>
                              {heir.relation}
                            </a>
                          </span>
                        )}
                        <EditIcon onClick={() => setDialog({ type: 'event', owner: p.node, kind: 'INDI', event: c.event })} title="Modifier" />
                      </span>
                    </li>
                  )
                })}
              </ol>
            </section>
          )}

          <section className="card o3">
            <div className="card-head">
              <h2>Chronologie</h2>
              <button type="button" className="btn small edit-only" onClick={() => setDialog({ type: 'event', owner: p.node, kind: 'INDI' })}>
                + Événement
              </button>
            </div>
            {timeline.length ? (
              <ol className="timeline">
                {timeline.map(({ e, kind, who, relation, family, i }) => {
                  const age = e === p.birth ? undefined : ageAt(p, e.date)
                  const editable = kind === 'self' || kind === 'family'
                  return (
                    <li key={i} className={`tl-${kind} tl-${e.tag} ${editable ? 'editable' : ''}`}>
                      <div className="tl-date">
                        {yearLabel(e.date) ?? '—'}
                        {age !== undefined && <span className="tl-age">{age} ans</span>}
                      </div>
                      <div className="tl-body">
                        <div className="tl-title">
                          {e.label}
                          {kind === 'relative' && who && (
                            <>
                              {' '}
                              {relation} <PersonLink p={who} />
                            </>
                          )}
                          {kind === 'family' && who && (
                            <>
                              {' '}
                              avec <PersonLink p={who} />
                            </>
                          )}
                          {e.value && kind === 'self' && <span className="tl-value"> : {e.value}</span>}
                          {editable && (
                            <EditIcon
                              title="Modifier"
                              onClick={() =>
                                setDialog(kind === 'self' ? { type: 'event', owner: p.node, kind: 'INDI', event: e } : { type: 'event', owner: family!.node, kind: 'FAM', event: e })
                              }
                            />
                          )}
                        </div>
                        <div className="tl-detail">
                          <EventLine e={e} />
                          {e.age && <span className="muted"> (âge indiqué : {e.age})</span>}
                          {e.cause && <div className="muted">Cause : {e.cause}</div>}
                          {e.address && <div className="muted">{e.address}</div>}
                        </div>
                        {editable && (
                          <>
                            {e.witnesses.length > 0 && (
                              <div className="small muted">
                                {e.witnesses.map((w, k) => {
                                  const who = w.personId ? db.persons.get(w.personId) : undefined
                                  return (
                                    <span key={k}>
                                      {k > 0 && ' · '}
                                      {w.role} : {who ? <PersonLink p={who} /> : w.name ?? 'fiche supprimée'}
                                    </span>
                                  )
                                })}
                              </div>
                            )}
                            <Notes list={e.notes} />
                            <Citations list={e.citations} onMedia={openMedia} />
                            {e.media.length > 0 && (
                              <div className="tl-media">
                                {e.media.map((m, k) => (
                                  <MediaThumb key={k} media={m} small onClick={() => openMedia(m)} />
                                ))}
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    </li>
                  )
                })}
              </ol>
            ) : (
              <p className="muted">Aucun événement.</p>
            )}
          </section>

          <section
            className={`card media-card o5 ${dropping ? 'dropping' : ''}`}
            onDragOver={(e) => {
              if (!editor.readOnly && e.dataTransfer.types.includes('Files')) {
                e.preventDefault()
                setDropping(true)
              }
            }}
            onDragLeave={() => setDropping(false)}
            onDrop={(e) => {
              e.preventDefault()
              setDropping(false)
              if (e.dataTransfer.files.length && !editor.readOnly) setDialog({ type: 'media', files: [...e.dataTransfer.files] })
            }}
          >
            <div className="card-head">
              <h2>Médias {gallery.length > 0 && <span className="muted">({gallery.length})</span>}</h2>
              <button type="button" className="btn small edit-only" onClick={() => setDialog({ type: 'media' })}>
                + Photo / document
              </button>
            </div>
            {gallery.length ? (
              <div className="media-grid">
                {gallery.map((g, i) => (
                  <MediaThumb key={i} media={g.m} context={g.context} onClick={() => setViewer(i)} />
                ))}
              </div>
            ) : (
              <p className="muted small">{editor.readOnly ? 'Aucun média.' : 'Glissez ici des photos, scans d’actes ou PDF.'}</p>
            )}
          </section>
        </div>
      </div>

      <details className="raw">
        <summary>Données GEDCOM brutes de {fullName(p)}</summary>
        <pre>{serialize(p.node).join('\n')}</pre>
      </details>

      {viewer !== null && (
        <MediaViewer
          items={gallery.map((g) => g.m)}
          start={viewer}
          onClose={() => setViewer(null)}
          onEdit={(m) => {
            setViewer(null)
            setDialog({ type: 'media', media: m, owner: gallery.find((g) => g.m === m)?.owner })
          }}
        />
      )}
      {dialog?.type === 'media' && <MediaDialog owner={dialog.owner ?? p.node} media={dialog.media} initialFiles={dialog.files} onClose={close} />}
      {dialog?.type === 'identity' && <IdentityDialog person={p} onClose={close} />}
      {dialog?.type === 'event' && <EventDialog owner={dialog.owner} kind={dialog.kind} event={dialog.event} defaultTag={dialog.defaultTag} onClose={close} />}
      {dialog?.type === 'story' && <StoryDialog person={p} onClose={close} />}
      {dialog?.type === 'notes' && <NotesDialog owner={p.node} notes={p.notes} onClose={close} />}
      {dialog?.type === 'citations' && <CitationsDialog owner={p.node} citations={p.citations} onClose={close} />}
      {dialog?.type === 'act' && <ActDialog start={{ kind: !p.birth ? 'naissance' : undefined, personId: p.id }} onClose={close} />}
      {dialog?.type === 'merge' && <MergeDialog a={p} onClose={close} open />}
      {dialog?.type === 'add' && <AddPersonDialog person={p} relation={dialog.relation} familyId={dialog.familyId} onClose={close} />}
    </article>
  )
}

function useKey(key: string, fn: () => void, active: boolean) {
  useEffect(() => {
    if (!active) return
    const on = (e: KeyboardEvent) => {
      if (e.key !== key || e.ctrlKey || e.metaKey || e.altKey) return
      if (e.target instanceof Element && e.target.closest('input, textarea, select')) return
      e.preventDefault()
      fn()
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [key, fn, active])
}
