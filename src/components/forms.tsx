import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { gregorianToRepublican, MONTH_NAMES_FR, parseDate, unwrapDate, REP_LAST_YEAR, REP_MONTH_NAMES, republicanToGregorian, roman } from '../gedcom/dates'
import { dateValueToGedcom, emptyDate, isRange, parseDateValue, QUALIFIERS, type Calendar, type DatePart, type DateValue, type Qualifier } from '../gedcom/dateParts'
import { toGedcomDate } from '../gedcom/dateInput'
import type { CitationInput } from '../gedcom/edit'
import { lifespan, normalize, splitPlace, type LatLon, type Person } from '../gedcom/model'
import { rememberCoords, suggestFrance, suggestWorld, type PlaceSuggestion } from '../geo'
import { searchPersons } from '../search'
import { SexDot, useDb } from './common'
import { Icon } from './Icon'

// ——— Fenêtre modale ———

interface ModalProps {
  title: string
  onClose: () => void
  onSubmit?: () => void
  children: ReactNode
  submitLabel?: string
  submitDanger?: boolean
  danger?: ReactNode
  wide?: boolean
  /** demande confirmation avant de fermer si quelque chose a été saisi (par défaut) */
  guard?: boolean
}

// Fenêtres ouvertes, de la plus ancienne à la plus récente : seule celle du dessus répond au clavier
const openModals: object[] = []
const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled):not([hidden]), textarea:not(:disabled), select:not(:disabled), [tabindex="0"]'

export function Modal({ title, onClose, onSubmit, children, submitLabel = 'Enregistrer', submitDanger, danger, wide, guard = true }: ModalProps) {
  const box = useRef<HTMLFormElement>(null)
  const titleId = useId()
  /** une saisie a eu lieu : un clic à côté ou Échap ne doit pas la faire perdre */
  const touched = useRef(false)
  const [leaving, setLeaving] = useState(false)
  const leavingRef = useRef(leaving)
  leavingRef.current = leaving

  const tryClose = () => (guard && onSubmit && touched.current ? setLeaving(true) : onClose())
  const closeRef = useRef(tryClose)
  closeRef.current = tryClose

  useEffect(() => {
    const me = {}
    openModals.push(me)
    const before = document.activeElement as HTMLElement | null
    if (!box.current?.contains(before)) {
      const first = box.current?.querySelector<HTMLElement>('.modal-body input:not([type=radio]):not([hidden]), .modal-body textarea, .modal-body select')
      ;(first ?? box.current?.querySelector<HTMLElement>('[type=submit]') ?? box.current)?.focus()
    }
    const onKey = (e: KeyboardEvent) => {
      if (openModals[openModals.length - 1] !== me) return
      if (e.key === 'Escape') {
        if (leavingRef.current) setLeaving(false)
        else closeRef.current()
      } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault()
        box.current?.requestSubmit()
      } else if (e.key === 'Tab') {
        // La tabulation reste dans la fenêtre
        const items = [...(box.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].filter((x) => x.offsetParent !== null)
        const [first, last] = [items[0], items[items.length - 1]]
        if (!first) return
        const at = document.activeElement
        if (e.shiftKey ? at === first || at === box.current : at === last) {
          e.preventDefault()
          ;(e.shiftKey ? last : first).focus()
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      openModals.splice(openModals.indexOf(me), 1)
      if (before?.isConnected) before.focus()
    }
  }, [])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    // Une fenêtre peut en contenir une autre (portée React) : seul son propre formulaire compte
    e.stopPropagation()
    onSubmit?.()
  }
  const touch = () => {
    touched.current = true
  }

  return (
    <div className="palette-backdrop" onMouseDown={(e) => e.target === e.currentTarget && tryClose()}>
      <form
        ref={box}
        className={`modal ${wide ? 'wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onSubmit={submit}
        onInput={touch}
        onDrop={touch}
        onClick={(e) => (e.target as Element).closest('.modal-body .seg:not(.tabs-seg) button') && touch()}
      >
        <header className="modal-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="iconbtn" onClick={tryClose} aria-label="Fermer" title="Fermer (Échap)">
            <Icon name="close" />
          </button>
        </header>
        <div className="modal-body">{children}</div>
        {leaving ? (
          <footer className="modal-foot leaving" role="alert">
            <span className="spacer">Abandonner les modifications ?</span>
            <button type="button" className="btn danger" onClick={onClose}>
              Abandonner
            </button>
            <button type="button" className="btn primary" autoFocus onClick={() => setLeaving(false)}>
              Continuer la saisie
            </button>
          </footer>
        ) : (
          <footer className="modal-foot">
            {danger}
            <span className="spacer" />
            <button type="button" className="btn" onClick={onClose}>
              {onSubmit ? 'Annuler' : 'Fermer'}
            </button>
            {onSubmit && (
              <button type="submit" className={`btn primary ${submitDanger ? 'destructive' : ''}`}>
                {submitLabel}
              </button>
            )}
          </footer>
        )}
      </form>
    </div>
  )
}

/** Zone cliquable (role="button") : Entrée et Espace valent un clic. */
export const openOnKey = (e: ReactKeyboardEvent<HTMLElement>) => {
  if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return
  e.preventDefault()
  e.currentTarget.click()
}

export function Field({ label, children, hint, className }: { label: string; children: ReactNode; hint?: ReactNode; className?: string }) {
  return (
    <label className={className ? `field ${className}` : 'field'}>
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  )
}

// ——— Dates ———

/** Valeur à afficher dans le champ : la forme française si elle redonne exactement la même date GEDCOM. */
export function dateForInput(raw?: string): string {
  if (!raw) return ''
  const text = parseDate(raw)?.text
  if (text && toGedcomDate(text).gedcom === raw.trim().toUpperCase()) return text
  return raw
}

type PartPatch = Partial<DatePart>

/** Jour / mois / année d'une borne de date. Coller « 12/03/1850 » dans le jour remplit les trois champs. */
function PartInputs({ part, cal, onChange, onPasteDate }: { part: DatePart; cal: Calendar; onChange: (p: PartPatch) => void; onPasteDate: (text: string) => boolean }) {
  const months = cal === 'R' ? REP_MONTH_NAMES : MONTH_NAMES_FR
  return (
    <>
      <input
        className="d-day"
        inputMode="numeric"
        placeholder="jj"
        aria-label="Jour"
        value={part.day}
        onChange={(e) => {
          const t = e.target.value
          if (/\D/.test(t) && t.length > 2 && onPasteDate(t)) return
          onChange({ day: t.replace(/\D/g, '').slice(0, 2) })
        }}
      />
      <select className="d-month" aria-label="Mois" value={part.month} onChange={(e) => onChange({ month: e.target.value })}>
        <option value="">— mois —</option>
        {months.map((m, i) => (
          <option key={m} value={String(i + 1)}>
            {m}
          </option>
        ))}
      </select>
      {cal === 'R' ? (
        <select className="d-year" aria-label="Année républicaine" value={part.year} onChange={(e) => onChange({ year: e.target.value })}>
          <option value="">an…</option>
          {Array.from({ length: REP_LAST_YEAR }, (_, i) => i + 1).map((n) => (
            <option key={n} value={String(n)}>
              an {roman(n)}
            </option>
          ))}
        </select>
      ) : (
        <input
          className="d-year"
          inputMode="numeric"
          placeholder="aaaa"
          aria-label="Année"
          value={part.year}
          onChange={(e) => onChange({ year: e.target.value.replace(/\D/g, '').slice(0, 4) })}
        />
      )}
    </>
  )
}

const isFull = (p: DatePart) => !!(p.day && p.month && p.year)

/** Convertit les bornes d'une date d'un calendrier à l'autre (null si une borne est incomplète ou hors période). */
function convert(v: DateValue, to: Calendar): DateValue | null {
  const parts = [v.a, ...(isRange(v.q) && v.b.year ? [v.b] : [])]
  if (!parts.every(isFull)) return null
  const out = parts.map((p) => {
    const [y, m, d] = [Number(p.year), Number(p.month), Number(p.day)]
    const r = to === 'R' ? gregorianToRepublican(y, m, d) : republicanToGregorian(y, m, d)
    return r && { year: String(r[0]), month: String(r[1]), day: String(r[2]) }
  })
  if (out.some((x) => !x)) return null
  return { ...v, cal: to, a: out[0]!, b: out[1] ?? v.b }
}

function partWarning(p: DatePart, cal: Calendar): string | undefined {
  if (p.day && !p.month) return 'Indiquez le mois, sinon le jour sera ignoré.'
  const max = cal === 'R' ? (p.month === '13' ? 6 : 30) : 31
  if (p.day && Number(p.day) > max) return `Jour invalide (maximum ${max}).`
  if (cal !== 'R' && p.year.length === 4 && Number(p.year) > new Date().getFullYear() + 1) return 'Année dans le futur : vérifiez-la.'
}

/**
 * Saisie guidée d'une date : précision (le, vers, avant, après, entre…), jour / mois / année,
 * calendrier grégorien, républicain ou julien, avec convertisseur républicain ⇄ grégorien.
 * La valeur échangée est la date au format GEDCOM.
 */
export function DateField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const [initial] = useState(() => parseDateValue(unwrapDate(value)))
  const [free, setFree] = useState(initial === null)
  const [v, setV] = useState<DateValue>(initial ?? emptyDate())
  const [text, setText] = useState(() => (initial === null ? dateForInput(unwrapDate(value)) : ''))
  const [freeError, setFreeError] = useState(false)

  const update = (next: DateValue) => {
    setV(next)
    onChange(dateValueToGedcom(next))
  }
  const setPart = (k: 'a' | 'b', patch: PartPatch) => update({ ...v, [k]: { ...v[k], ...patch } })
  const pasteInto = (k: 'a' | 'b') => (t: string) => {
    const parsed = parseDateValue(toGedcomDate(t).gedcom)
    if (!parsed) return false
    update(k === 'a' ? parsed : { ...v, b: parsed.a })
    return true
  }

  const setCal = (cal: Calendar) => {
    // Changer de calendrier réinterprète la saisie (le convertisseur, lui, recalcule) ; les valeurs impossibles sont effacées
    const fix = (p: DatePart): DatePart => ({
      day: p.day,
      month: cal !== 'R' && p.month === '13' ? '' : p.month,
      year: cal === 'R' ? (Number(p.year) >= 1 && Number(p.year) <= REP_LAST_YEAR ? p.year : '') : v.cal === 'R' ? '' : p.year,
    })
    update({ ...v, cal, a: fix(v.a), b: fix(v.b) })
  }

  const toggleFree = () => {
    if (free) {
      const parsed = parseDateValue(unwrapDate(toGedcomDate(text).gedcom))
      if (!parsed) return setFreeError(true)
      setFreeError(false)
      setFree(false)
      update(parsed)
    } else {
      setText(dateForInput(dateValueToGedcom(v)))
      setFree(true)
    }
  }

  const freeConv = toGedcomDate(text)
  const gedcom = free ? freeConv.gedcom : dateValueToGedcom(v)
  const preview = gedcom ? parseDate(gedcom)?.text : undefined
  const second = QUALIFIERS.find((x) => x.q === v.q)?.second
  const warning = free ? undefined : partWarning(v.a, v.cal) ?? (second ? partWarning(v.b, v.cal) : undefined)

  // Convertisseur : équivalent dans l'autre calendrier
  let equivalent: { text: string; target: DateValue; label: string } | undefined
  if (!free && v.cal !== 'J') {
    const target = convert(v, v.cal === 'R' ? 'G' : 'R')
    const t = target && parseDate(dateValueToGedcom(target))?.text
    if (target && t) {
      equivalent =
        v.cal === 'R'
          ? { text: t, target, label: 'Saisir en grégorien' }
          : { text: t.replace(/ \([^)]*\)/g, ''), target, label: 'Saisir en républicain' }
    }
  }

  return (
    <div className="field date-field" role="group" aria-label={label}>
      <span className="field-label">{label}</span>
      {free ? (
        <input
          value={text}
          placeholder="ex. vers 1850, 12/03/1850, 18 brumaire an VIII"
          onChange={(e) => {
            setText(e.target.value)
            setFreeError(false)
            onChange(toGedcomDate(e.target.value).gedcom)
          }}
        />
      ) : (
        <>
          <div className="date-row">
            <select className="d-qual" aria-label="Précision" value={v.q} onChange={(e) => update({ ...v, q: e.target.value as Qualifier })}>
              {QUALIFIERS.slice(0, 6).map((x) => (
                <option key={x.q} value={x.q}>
                  {x.label}
                </option>
              ))}
              <optgroup label="Autres">
                {QUALIFIERS.slice(6).map((x) => (
                  <option key={x.q} value={x.q}>
                    {x.label}
                  </option>
                ))}
              </optgroup>
            </select>
            <PartInputs part={v.a} cal={v.cal} onChange={(p) => setPart('a', p)} onPasteDate={pasteInto('a')} />
          </div>
          {second && (
            <div className="date-row">
              <span className="d-sep">{second}</span>
              <PartInputs part={v.b} cal={v.cal} onChange={(p) => setPart('b', p)} onPasteDate={pasteInto('b')} />
            </div>
          )}
        </>
      )}
      <div className="date-tools">
        {!free && (
          <select className="d-cal" aria-label="Calendrier" value={v.cal} onChange={(e) => setCal(e.target.value as Calendar)}>
            <option value="G">Calendrier grégorien</option>
            <option value="R">Calendrier républicain</option>
            <option value="J">Calendrier julien</option>
          </select>
        )}
        <button type="button" className="linklike small" onClick={toggleFree}>
          {free ? '← saisie guidée' : 'saisie libre'}
        </button>
      </div>
      <span className="field-hint">
        {freeError ? (
          <span className="warn">Cette date ne peut pas être décomposée : gardez la saisie libre.</span>
        ) : warning ? (
          <span className="warn">{warning}</span>
        ) : free && text.trim() && !freeConv.recognized ? (
          <span className="warn">Non reconnue : sera enregistrée comme texte libre</span>
        ) : preview ? (
          // l'équivalent grégorien est déjà donné par le convertisseur juste après
          <span className="ok">✓ {equivalent && v.cal === 'R' ? preview.replace(/ \([^)]*\)/, '') : preview}</span>
        ) : free ? (
          'ex. 12/03/1850, vers 1850, avant 1700, entre 1850 et 1860, 18 brumaire an VIII'
        ) : null}
        {equivalent && !warning && (
          <span className="date-equiv">
            {' '}
            ⇄ {v.cal === 'R' ? 'soit le' : 'en républicain :'} <b>{equivalent.text}</b>{' '}
            <button type="button" className="linklike small" onClick={() => update(equivalent!.target)}>
              {equivalent.label}
            </button>
          </span>
        )}
      </span>
    </div>
  )
}

// ——— Lieux ———

interface PlaceOption {
  value: string
  name: string
  detail?: string
  coords?: LatLon
  remote: boolean
}

/**
 * Saisie d'un lieu : propose d'abord les lieux de l'arbre, puis de nouveaux lieux trouvés en ligne
 * (communes françaises avec code INSEE, ou lieux du monde entier).
 */
export function PlaceField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const db = useDb()
  const [open, setOpen] = useState(false)
  const [cursor, setCursor] = useState(-1)
  const [fr, setFr] = useState<PlaceSuggestion[]>([])
  const [world, setWorld] = useState<(PlaceSuggestion & { france: boolean })[]>([])
  const [loading, setLoading] = useState(0)
  const [rect, setRect] = useState<DOMRect>()
  const input = useRef<HTMLInputElement>(null)
  const listId = useId()

  const existing = useMemo(() => [...db.places.values()].map((refs) => refs[0].event.place!), [db])
  // Le fichier utilise-t-il le format Filae à positions fixes (« Ville, code, département, région, pays, ») ?
  const positional = useMemo(() => existing.filter((p) => p.split(',').length >= 5).length > existing.length / 2, [existing])

  const local = useMemo(() => {
    const tokens = normalize(value).split(/[\s,]+/).filter(Boolean)
    if (!tokens.length) return []
    return existing
      .filter((p) => {
        const n = normalize(p)
        return tokens.every((t) => n.includes(t))
      })
      .sort((a, b) => Number(!normalize(a).startsWith(tokens[0])) - Number(!normalize(b).startsWith(tokens[0])) || a.length - b.length)
      .slice(0, 6)
  }, [existing, value])

  // Recherche en ligne, avec un délai pour ne pas interroger les services à chaque touche
  useEffect(() => {
    const q = value.trim()
    if (!open || q.length < 3 || existing.includes(value)) {
      setFr([])
      setWorld([])
      setLoading(0)
      return
    }
    const ctrl = new AbortController()
    const t = setTimeout(() => {
      setLoading(2)
      const done = () => !ctrl.signal.aborted && setLoading((n) => n - 1)
      suggestFrance(q, positional, ctrl.signal)
        .then((r) => !ctrl.signal.aborted && setFr(r))
        .finally(done)
      suggestWorld(q, positional, ctrl.signal)
        .then((r) => !ctrl.signal.aborted && setWorld(r))
        .finally(done)
    }, 300)
    return () => {
      clearTimeout(t)
      ctrl.abort()
    }
  }, [value, open, positional, existing])

  const options: PlaceOption[] = [
    ...local.map((p) => {
      const pp = splitPlace(p)
      return { value: p, name: pp.name, detail: pp.full.slice(pp.name.length + 2), remote: false }
    }),
    ...[
      ...fr,
      // Les communes françaises viennent déjà de l'API Géo, avec leur code INSEE
      ...world.filter((w) => !(w.france && fr.length)),
    ]
      .filter((r, i, all) => !local.includes(r.value) && all.findIndex((x) => x.value === r.value) === i)
      .map((r) => ({ ...r, remote: true })),
  ]

  const place = () => setRect(input.current?.getBoundingClientRect())
  useEffect(() => {
    if (!open) return
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open])

  const choose = (o: PlaceOption) => {
    onChange(o.value)
    if (o.coords) rememberCoords(splitPlace(o.value).full, o.coords)
    setOpen(false)
    setCursor(-1)
  }

  const firstRemote = options.findIndex((o) => o.remote)

  return (
    <Field className="place-field" label={label} hint={open && value.trim().length >= 3 ? 'Suggestions en ligne : geo.api.gouv.fr et OpenStreetMap (seul le texte saisi est envoyé)' : 'Tapez une ville : lieux de l’arbre, puis communes et lieux du monde'}>
      <input
        ref={input}
        value={value}
        role="combobox"
        aria-expanded={open && options.length > 0}
        aria-controls={listId}
        autoComplete="off"
        placeholder="Ville, code, département, région, pays"
        onChange={(e) => {
          onChange(e.target.value)
          setOpen(true)
          setCursor(-1)
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (!open || !options.length) return
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            setCursor((c) => Math.min(options.length - 1, c + 1))
          } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            setCursor((c) => Math.max(-1, c - 1))
          } else if (e.key === 'Enter' && cursor >= 0) {
            e.preventDefault()
            choose(options[cursor])
          } else if (e.key === 'Escape') {
            // ferme la liste sans fermer la fenêtre
            e.stopPropagation()
            setOpen(false)
          }
        }}
      />
      {open && rect && (options.length > 0 || loading > 0) && (
        <div className="place-list" id={listId} role="listbox" style={{ top: rect.bottom + 4, left: rect.left, width: Math.max(rect.width, 320) }}>
          {options.map((o, i) => (
            <div key={o.value}>
              {i === 0 && !o.remote && <div className="place-group">Dans votre arbre</div>}
              {i === firstRemote && <div className="place-group">Nouveaux lieux</div>}
              <div
                role="option"
                aria-selected={i === cursor}
                className={`place-option ${i === cursor ? 'cursor' : ''}`}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setCursor(i)}
                onClick={() => choose(o)}
              >
                <span className="place-icon">{o.remote ? '📍' : '🏠'}</span>
                <span className="place-name">{o.name}</span>
                {o.detail && <span className="muted place-detail">{o.detail}</span>}
              </div>
            </div>
          ))}
          {loading > 0 && <div className="place-group">Recherche en ligne…</div>}
        </div>
      )}
    </Field>
  )
}

// ——— Choix d'une personne existante ———

export function PersonPicker({ onPick, exclude = [], focus = true }: { onPick: (p: Person) => void; exclude?: string[]; focus?: boolean }) {
  const db = useDb()
  const [q, setQ] = useState('')
  const [picked, setPicked] = useState<string>()
  const found = useMemo(() => (q.trim() ? searchPersons(db.personList, q, 30) : []), [db, q])
  const results = found.filter((p) => !exclude.includes(p.id))
  return (
    <div className="picker">
      <input
        type="search"
        placeholder="Rechercher par nom, prénom, année…"
        aria-label="Rechercher une personne"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        autoFocus={focus}
        onKeyDown={(e) => {
          // Entrée choisit la première personne trouvée (au lieu de valider la fenêtre sans choix)
          if (e.key !== 'Enter' || e.ctrlKey || e.metaKey || !results.length || results.some((p) => p.id === picked)) return
          e.preventDefault()
          setPicked(results[0].id)
          onPick(results[0])
        }}
      />
      <div className="picker-results">
        {results.map((p) => (
          <button
            type="button"
            key={p.id}
            className={`palette-item ${picked === p.id ? 'cursor' : ''}`}
            onClick={() => {
              setPicked(p.id)
              onPick(p)
            }}
          >
            <SexDot sex={p.sex} />
            <span className="palette-name">
              {p.given} <b>{p.surname}</b>
            </span>
            <span className="muted">{lifespan(p)}</span>
          </button>
        ))}
        {q.trim() && !results.length && <div className="palette-empty">Aucun résultat</div>}
      </div>
    </div>
  )
}

// ——— Citations de sources ———

/** Préfixe d'une source à créer lors de l'enregistrement */
export const NEW_SOURCE = 'new:'

export function CitationsEditor({ value, onChange }: { value: CitationInput[]; onChange: (v: CitationInput[]) => void }) {
  const db = useDb()
  const sources = useMemo(() => [...db.sources.values()].sort((a, b) => a.title.localeCompare(b.title)), [db])
  const [newTitle, setNewTitle] = useState('')
  const [adding, setAdding] = useState(false)
  const update = (i: number, patch: Partial<CitationInput>) => onChange(value.map((c, k) => (k === i ? { ...c, ...patch } : c)))

  return (
    <div className="citations-editor">
      {value.map((c, i) => (
        <div className="citation-row" key={i}>
          {c.sourceId.startsWith(NEW_SOURCE) ? (
            <span className="new-source">📜 {c.sourceId.slice(NEW_SOURCE.length)} <span className="muted">(nouvelle)</span></span>
          ) : !c.sourceId ? (
            // Citation en texte libre ou sans fiche de source (SOUR @VOID@) : conservée telle quelle
            <span className="new-source" title="Citation sans fiche de source">
              📜 {c.label}
            </span>
          ) : (
            <select value={c.sourceId} onChange={(e) => update(i, { sourceId: e.target.value })}>
              {sources.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title}
                </option>
              ))}
            </select>
          )}
          <input placeholder="Page, n° d’acte, cote…" value={c.page ?? ''} onChange={(e) => update(i, { page: e.target.value })} />
          <button type="button" className="iconbtn" title="Retirer cette citation" onClick={() => onChange(value.filter((_, k) => k !== i))}>
            ✕
          </button>
          <textarea
            className="citation-text"
            rows={1}
            placeholder="Transcription ou extrait (facultatif)"
            value={c.text ?? ''}
            onChange={(e) => update(i, { text: e.target.value })}
          />
        </div>
      ))}
      {adding ? (
        <div className="citation-new">
          <input
            placeholder="Titre de la nouvelle source (ex. État civil de Lyon, naissances 1921)"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            autoFocus
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                if (newTitle.trim()) {
                  onChange([...value, { sourceId: NEW_SOURCE + newTitle.trim() }])
                  setNewTitle('')
                  setAdding(false)
                }
              }
            }}
          />
          <button
            type="button"
            className="btn"
            disabled={!newTitle.trim()}
            onClick={() => {
              onChange([...value, { sourceId: NEW_SOURCE + newTitle.trim() }])
              setNewTitle('')
              setAdding(false)
            }}
          >
            Ajouter
          </button>
          <button type="button" className="linklike" onClick={() => setAdding(false)}>
            annuler
          </button>
        </div>
      ) : (
        <div className="citation-actions">
          {sources.length > 0 && (
            <button type="button" className="btn small" onClick={() => onChange([...value, { sourceId: sources[0].id }])}>
              + Citer une source existante
            </button>
          )}
          <button type="button" className="btn small" onClick={() => setAdding(true)}>
            + Nouvelle source
          </button>
        </div>
      )}
    </div>
  )
}
