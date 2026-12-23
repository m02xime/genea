import { useEffect, useMemo, useState } from 'react'
import { useEditor } from '../editor'
import { bySite, SITES_CHECKED } from '../gedcom/archives'
import { ACT_KINDS, readJournal, type Reading } from '../gedcom/journal'
import { fullName, parseGedcom, type Database } from '../gedcom/model'
import { periodText } from '../gedcom/period'
import { missingActs, type Act } from '../gedcom/research'
import { lineageMembers, type Lineage } from '../gedcom/sosa'
import { getLocalTree, listLocalTrees } from '../storage'
import { Empty, useDb } from './common'
import { LineageSeg, useLineage } from './Lineage'
import { ActLine, downloadCsv, matches, readGapsIgnored, type Common } from './Research'

interface Row {
  act: Act
  /** autre arbre de la bibliothèque */
  tree?: string
}

/** Actes à chercher, une seule fois par couple pour un mariage. */
export function actsOf(db: Database, ignored: Set<string>, journal: Reading[], lineage: Lineage): Act[] {
  const members = lineageMembers(db, lineage)
  const seen = new Set<string>()
  return db.personList
    .filter((p) => !members || members.has(p.id))
    .flatMap((p) => missingActs(db, p, ignored, journal))
    .filter((a) => !seen.has(a.key) && !!seen.add(a.key))
}

/** Actes à chercher, rangés par site d'archives puis par commune : la liste à emporter devant un site. */
export function Sites({ treeId, ignored, journal, onRead, onEnter, q }: Common & { treeId?: string }) {
  const db = useDb()
  const editor = useEditor()
  const [lineage, setLineage] = useLineage()
  const [kind, setKind] = useState('')
  const [all, setAll] = useState(false)
  const [others, setOthers] = useState<{ lineage: Lineage; rows: Row[] }>()
  const own = useMemo(() => actsOf(db, ignored, journal, lineage).map((act): Row => ({ act })), [db, ignored, journal, lineage])

  useEffect(() => {
    if (!all) return
    let alive = true
    const load = async () => {
      const rows: Row[] = []
      let failed = 0
      for (const info of await listLocalTrees()) {
        if (info.id === treeId) continue
        try {
          const text = (await getLocalTree(info.id))?.text
          if (!text) continue
          const other = parseGedcom(text)
          rows.push(...actsOf(other, readGapsIgnored(info.id), readJournal(other), lineage).map((act) => ({ act, tree: info.name })))
        } catch {
          failed++
        }
        // La page reste utilisable entre deux arbres
        await new Promise((r) => setTimeout(r))
        if (!alive) return
      }
      if (!alive) return
      setOthers({ lineage, rows })
      if (failed) editor.toast(`${failed} arbre${failed > 1 ? 's' : ''} illisible${failed > 1 ? 's' : ''}, laissé${failed > 1 ? 's' : ''} de côté`, { error: true })
    }
    load()
    return () => {
      alive = false
    }
  }, [all, treeId, lineage]) // eslint-disable-line react-hooks/exhaustive-deps

  const waiting = all && others?.lineage !== lineage
  const rows = all && !waiting && others ? [...own, ...others.rows] : own
  const groups = useMemo(() => bySite(rows.filter((r) => (!kind || r.act.kind === kind) && matches(q, r.act.place, r.tree, ...r.act.about.map(fullName)))), [rows, kind, q])
  const total = groups.reduce((n, g) => n + g.count, 0)

  const exportCsv = () => {
    const lines = groups.flatMap((g) =>
      g.towns.flatMap((t) => t.rows.map(({ act, tree }) => [g.site.title, g.site.url ?? '', t.name, ACT_KINDS[act.kind], act.about.map(fullName).join(' et '), periodText(act.when), act.placeWhy ?? '', tree ?? ''])),
    )
    downloadCsv('actes-par-site.csv', [['Site', 'Adresse', 'Commune', 'Acte', 'Personne', 'Période', 'Lieu supposé', 'Arbre'], ...lines])
    editor.toast(`Liste exportée : ${total.toLocaleString('fr-FR')} acte${total > 1 ? 's' : ''}`)
  }

  return (
    <>
      <div className="filters">
        <LineageSeg value={lineage} onChange={setLineage} label="Branche" />
        <select aria-label="Sorte d’acte" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">Tous les actes</option>
          <option value="naissance">Naissances</option>
          <option value="mariage">Mariages</option>
          <option value="deces">Décès</option>
        </select>
        <label className="small">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Tous mes arbres de ce navigateur
        </label>
        <button className="btn small export-only" onClick={exportCsv} disabled={!total}>
          Exporter en CSV
        </button>
        <button className="btn small export-only" onClick={() => window.print()} disabled={!total}>
          Imprimer
        </button>
      </div>
      <p className="muted small" role="status">
        {total.toLocaleString('fr-FR')} acte{total > 1 ? 's' : ''} à chercher. Adresses vérifiées le {SITES_CHECKED}.{waiting && ' Lecture des autres arbres…'}
      </p>
      {!total && <Empty>Aucun acte à chercher ici.</Empty>}
      {groups.map(({ site, count, towns }, i) => (
        <details className="card site" key={site.key} open={i === 0 || !!q}>
          <summary>
            <b>{site.title}</b> <span className="count">{count.toLocaleString('fr-FR')}</span>
          </summary>
          {(site.url || site.note) && (
            <p className="small">
              {site.url && (
                <a href={site.url} target="_blank" rel="noreferrer">
                  Ouvrir le site
                </a>
              )}
              {site.url && site.note && ' · '}
              {site.note && <span className="muted">{site.note}</span>}
            </p>
          )}
          {towns.map((t) => (
            <Town key={t.name} name={t.name} rows={t.rows} onRead={onRead} onEnter={onEnter} />
          ))}
        </details>
      ))}
    </>
  )
}

function Town({ name, rows, onRead, onEnter }: { name: string; rows: Row[] } & Pick<Common, 'onRead' | 'onEnter'>) {
  const [limit, setLimit] = useState(15)
  return (
    <div className="site-town">
      <h3>
        {name || 'Commune inconnue'} <span className="count">{rows.length.toLocaleString('fr-FR')}</span>
      </h3>
      {rows.slice(0, limit).map(({ act, tree }) => (
        <ActLine key={`${tree ?? ''}${act.key}`} act={act} onRead={onRead} onEnter={onEnter} named tree={tree} />
      ))}
      {rows.length > limit && (
        <button className="btn small" onClick={() => setLimit(limit + 100)}>
          Afficher la suite ({(rows.length - limit).toLocaleString('fr-FR')})
        </button>
      )}
    </div>
  )
}
