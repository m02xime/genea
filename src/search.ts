import { normalize, type Person } from './gedcom/model'

/**
 * Recherche multi-mots insensible aux accents : « dupont jean 1850 ».
 * Chaque mot doit apparaître ; les correspondances en début de nom remontent.
 */
export function searchPersons(list: Person[], query: string, limit = Infinity): Person[] {
  const tokens = normalize(query).split(/\s+/).filter(Boolean)
  if (!tokens.length) return limit === Infinity ? list : list.slice(0, limit)

  const scored: { p: Person; score: number }[] = []
  for (const p of list) {
    let score = 0
    let ok = true
    for (const t of tokens) {
      const i = p.searchKey.indexOf(t)
      if (i < 0) { ok = false; break }
      score += i === 0 || p.searchKey[i - 1] === ' ' || p.searchKey[i - 1] === '-' ? 2 : 1
      if (normalize(p.surname).startsWith(t)) score += 2
    }
    if (ok) scored.push({ p, score })
  }
  scored.sort((a, b) => b.score - a.score || a.p.sortKey.localeCompare(b.p.sortKey))
  return scored.slice(0, limit).map((s) => s.p)
}
