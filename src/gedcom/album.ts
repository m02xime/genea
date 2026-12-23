// Tous les documents de l'arbre, réunis : photos et actes des personnes, des couples, des événements et des sources.

import { yearLabel } from './dates'
import { fullName, normalize, type Citation, type Database, type GEvent, type Media, type Person } from './model'
import type { GNode } from './parse'

export interface AlbumItem {
  m: Media
  /** nœud auquel le document est rattaché (pour le modifier) */
  owner: GNode
  persons: Person[]
  /** « Naissance 1850 », titre de la source… */
  context?: string
  year?: number
  search: string
}

export function albumOf(db: Database): AlbumItem[] {
  // Un même fichier rattaché à plusieurs endroits n'apparaît qu'une fois, avec toutes les personnes concernées
  const items = new Map<string, AlbumItem>()
  const add = (list: Media[], owner: GNode | undefined, persons: Person[], context?: string, year?: number) => {
    if (!owner) return
    for (const m of list) {
      const known = items.get(m.file)
      if (!known) {
        items.set(m.file, { m, owner, persons: [...persons], context, year, search: '' })
        continue
      }
      // La description du document lui-même passe avant celle qui ne sert qu'à désigner un visage
      if (known.m.face && !m.face) Object.assign(known, { m, owner })
      for (const p of persons) if (!known.persons.includes(p)) known.persons.push(p)
      known.context ??= context
      known.year ??= year
    }
  }
  const cited = (list: Citation[], persons: Person[], context?: string, year?: number) => {
    for (const c of list) add(c.media, c.node, persons, [context, c.title].filter(Boolean).join(' · ') || undefined, year ?? c.date?.year)
  }
  const event = (e: GEvent, persons: Person[]) => {
    const context = [e.label, yearLabel(e.date)].filter(Boolean).join(' ')
    add(e.media, e.node, persons, context, e.date?.year)
    cited(e.citations, persons, context, e.date?.year)
  }
  for (const p of db.persons.values()) {
    add(p.media, p.node, [p])
    p.events.forEach((e) => event(e, [p]))
    cited(p.citations, [p])
  }
  for (const f of db.families.values()) {
    const couple = [f.husb, f.wife].map((id) => db.persons.get(id ?? '')).filter((p): p is Person => !!p)
    f.events.forEach((e) => event(e, couple))
    cited(f.citations, couple)
  }
  for (const s of db.sources.values()) add(s.media, s.node, [], s.title)
  const list = [...items.values()]
  for (const i of list) i.search = normalize([i.m.title, i.m.type, i.m.file, i.context, ...i.persons.map(fullName)].filter(Boolean).join(' '))
  return list
}
