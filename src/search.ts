import { normalize, type Person } from './gedcom/model'
import { phoneticKey } from './gedcom/phonetic'

/** En dessous de ce nombre de résultats exacts, on ajoute les noms qui se prononcent pareil. */
const FEW = 5
const phonetics = new WeakMap<Person, Set<string>>()
function phoneticsOf(p: Person) {
  let keys = phonetics.get(p)
  if (!keys) {
    keys = new Set([p.given, p.surname, ...p.altNames].flatMap((s) => s.split(/[\s,/-]+/)).filter((w) => w.length > 2).map(phoneticKey))
    phonetics.set(p, keys)
  }
  return keys
}

/**
 * Recherche multi-mots insensible aux accents : « dupont jean 1850 ».
 * Chaque mot doit apparaître ; les correspondances en début de nom remontent.
 * S'il y a peu de réponses, les orthographes voisines suivent : « dupond » trouve aussi « Dupont ».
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
  const exact = scored.slice(0, limit).map((s) => s.p)
  if (exact.length >= Math.min(FEW, limit) || !tokens.some((t) => /^[a-z]{3,}$/.test(t))) return exact
  // Années et mots courts : toujours recherchés tels quels
  const wanted = tokens.map((t) => ({ t, key: /^[a-z]{3,}$/.test(t) ? phoneticKey(t) : '' }))
  const found = new Set(exact)
  const close = list.filter((p) => !found.has(p) && wanted.every(({ t, key }) => p.searchKey.includes(t) || (key.length > 1 && phoneticsOf(p).has(key))))
  return [...exact, ...close].slice(0, limit)
}
