// Qui est sur la photo : les visages désignés, retrouvés à partir du fichier.

import type { Crop, Database, Media, Person } from './model'

export interface Face {
  p: Person
  m: Media
  crop: Required<Crop>
}

const cache = new WeakMap<Database, Map<string, Face[]>>()

/** Visages désignés sur chaque photo de l'arbre. */
function allFaces(db: Database): Map<string, Face[]> {
  const known = cache.get(db)
  if (known) return known
  const out = new Map<string, Face[]>()
  for (const p of db.persons.values())
    for (const m of p.media) {
      if (!m.face || !m.crop?.width || !m.crop.height) continue
      const list = out.get(m.file) ?? []
      list.push({ p, m, crop: m.crop as Required<Crop> })
      out.set(m.file, list)
    }
  // De gauche à droite, comme on lit une photo de groupe
  for (const list of out.values()) list.sort((a, b) => a.crop.left - b.crop.left)
  cache.set(db, out)
  return out
}

export const facesOn = (db: Database, file: string) => allFaces(db).get(file) ?? []
