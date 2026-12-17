// Lecture ligne à ligne d'un GEDCOM en arbre de nœuds (CONC/CONT fusionnés).

export interface GNode {
  level: number
  tag: string
  value: string
  xref?: string
  pointer?: string
  children: GNode[]
}

const LINE_RE = /^\s*(\d+)\s+(?:(@[^@]+@)\s+)?(\S+)(?:[ \t](.*))?$/
const POINTER_RE = /^@[^@#][^@]*@$/

/** GEDCOM 7 : pointeur « vide » — la personne, la source ou le média existe mais n'a pas d'enregistrement dans le fichier. */
export const VOID = '@VOID@'

/** Identifiant visé par une valeur (« @I12@ »), ou undefined pour un texte ou pour @VOID@. */
export function asPointer(value: string): string | undefined {
  const v = value.trim()
  return POINTER_RE.test(v) && v.toUpperCase() !== VOID ? v : undefined
}
export const isVoid = (n: GNode | undefined) => n?.value.trim().toUpperCase() === VOID

export function parseLines(text: string): GNode[] {
  const roots: GNode[] = []
  const stack: GNode[] = []

  for (const rawLine of text.split(/\r\n|\r|\n/)) {
    if (!rawLine.trim()) continue
    const m = LINE_RE.exec(rawLine)
    if (!m) {
      // Ligne mal formée (retour à la ligne dans une valeur) : on la rattache au dernier nœud
      const last = stack[stack.length - 1]
      if (last) last.value += '\n' + rawLine
      continue
    }
    const level = Number(m[1])
    const tag = m[3].toUpperCase()
    const value = m[4] ?? ''

    if (tag === 'CONC' || tag === 'CONT') {
      const parent = stack[level - 1]
      if (parent) parent.value += (tag === 'CONT' ? '\n' : '') + value
      continue
    }

    const node: GNode = { level, tag, value, children: [] }
    if (m[2]) node.xref = m[2]
    const pointer = asPointer(value)
    if (pointer) node.pointer = pointer

    stack.length = level
    if (level === 0) roots.push(node)
    else stack[level - 1]?.children.push(node)
    stack[level] = node
  }
  return roots
}

export const child = (n: GNode | undefined, tag: string) => n?.children.find((c) => c.tag === tag)
export const children = (n: GNode | undefined, tag: string) => n?.children.filter((c) => c.tag === tag) ?? []
export const val = (n: GNode | undefined, tag: string) => child(n, tag)?.value.trim() || undefined

/** Version déclarée dans l'en-tête (HEAD > GEDC > VERS) : « 5.5.1 », « 7.0 »… */
export function gedcomVersion(roots: GNode[]): string | undefined {
  return val(child(roots.find((r) => r.tag === 'HEAD'), 'GEDC'), 'VERS')
}
/** GEDCOM 7 : pas de CONC ni de CHAR, médias en enregistrements, chemins en URL, MIME, @VOID@… */
export const isV7 = (roots: GNode[]) => /^7\b/.test(gedcomVersion(roots) ?? '')

const MAX_VALUE = 200

/** Découpe une valeur trop longue pour CONC, sans couper juste avant ou après une espace. */
function chunk(line: string): string[] {
  const parts: string[] = []
  let rest = line
  while (rest.length > MAX_VALUE) {
    let cut = MAX_VALUE
    while (cut > 1 && (rest[cut - 1] === ' ' || rest[cut] === ' ')) cut--
    parts.push(rest.slice(0, cut))
    rest = rest.slice(cut)
  }
  parts.push(rest)
  return parts
}

/**
 * Resérialise un nœud en lignes GEDCOM (CONT pour les retours à la ligne, CONC pour les lignes longues).
 * @param v7 GEDCOM 7 : les lignes n'ont plus de longueur maximale et CONC n'existe plus
 */
export function serialize(node: GNode, out: string[] = [], v7 = false): string[] {
  const lines = node.value.split('\n')
  lines.forEach((line, i) => {
    const [first, ...more] = v7 ? [line] : chunk(line)
    if (i === 0) out.push([node.level, node.xref, node.tag, first].filter((x) => x !== undefined && x !== '').join(' '))
    else out.push(`${node.level + 1} CONT${first ? ' ' + first : ''}`)
    for (const m of more) out.push(`${node.level + 1} CONC ${m}`)
  })
  for (const c of node.children) serialize(c, out, v7)
  return out
}

export function serializeAll(roots: GNode[]): string {
  const out: string[] = []
  const v7 = isV7(roots)
  for (const r of roots) serialize(r, out, v7)
  return out.join('\r\n') + '\r\n'
}

export function makeNode(level: number, tag: string, value = '', kids: GNode[] = [], xref?: string): GNode {
  const n: GNode = { level, tag, value, children: kids }
  if (xref) n.xref = xref
  const pointer = asPointer(value)
  if (pointer) n.pointer = pointer
  return n
}

/** Recale les niveaux d'un nœud et de ses descendants. */
export function relevel(n: GNode, level: number): GNode {
  n.level = level
  n.children.forEach((c) => relevel(c, level + 1))
  return n
}
