import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { addMedia, removeMedia, writeMedia } from '../gedcom/edit'
import type { Crop, Database, Media } from '../gedcom/model'
import type { GNode } from '../gedcom/parse'
import { useEditor } from '../editor'
import { baseName, canOpen, displayUrl, formOf, isImage, isPdf, mediaPath, releaseUrl, servedType, storeMedia, useMediaUrl } from '../media'
import { Field, Modal, openOnKey } from './forms'

const titleOf = (m: Media) => m.title || baseName(m.file)

// ——— Types de document ———

export const DOC_TYPES = [
  'Acte de naissance', 'Acte de baptême', 'Acte de mariage', 'Publication des bans', 'Contrat de mariage', 'Acte de divorce',
  'Acte de décès', 'Acte d’inhumation', 'Recensement', 'Fiche matricule', 'Registre paroissial', 'Acte notarié', 'Testament',
  'Succession', 'Naturalisation', 'Livret de famille', 'Document d’identité', 'Faire-part', 'Article de presse', 'Pierre tombale',
  'Photo', 'Portrait', 'Carte postale', 'Lettre', 'Autre document',
]

/** Type proposé par défaut selon l'événement (comme Filae). */
export function defaultDocType(tag?: string): string {
  const map: Record<string, string> = {
    BIRT: 'Acte de naissance', CHR: 'Acte de baptême', BAPM: 'Acte de baptême', MARR: 'Acte de mariage', MARB: 'Publication des bans',
    MARC: 'Contrat de mariage', DIV: 'Acte de divorce', DEAT: 'Acte de décès', BURI: 'Acte d’inhumation', CENS: 'Recensement',
    _MILT: 'Fiche matricule', WILL: 'Testament', PROB: 'Succession', NATU: 'Naturalisation',
  }
  return (tag && map[tag]) || 'Photo'
}

export function DocTypeSelect({ value, onChange, className }: { value: string; onChange: (v: string) => void; className?: string }) {
  const options = value && !DOC_TYPES.includes(value) ? [value, ...DOC_TYPES] : DOC_TYPES
  return (
    <select className={className} value={value} onChange={(e) => onChange(e.target.value)} aria-label="Type de document">
      <option value="">— type de document —</option>
      {options.map((t) => (
        <option key={t} value={t}>
          {t}
        </option>
      ))}
    </select>
  )
}

// ——— Vignette ———

/**
 * Image recadrée sur la zone indiquée par le fichier (lien OBJE > CROP, GEDCOM 7) : visage d'une photo de groupe,
 * acte dans une page de registre. Rend l'image entière sans cadrage, ou si le recadrage est impossible (image distante protégée).
 */
export function useCropped(url: string | null | undefined, crop?: Crop): string | null | undefined {
  const [done, setDone] = useState<{ key: string; url?: string }>()
  const key = url && crop ? `${url}|${crop.left},${crop.top},${crop.width},${crop.height}` : ''
  useEffect(() => {
    if (!url || !crop) return
    let alive = true
    let made: string | undefined
    const fail = () => alive && setDone({ key })
    const img = new Image()
    if (!/^(blob:|data:)/.test(url)) img.crossOrigin = 'anonymous'
    img.onerror = fail
    img.onload = () => {
      const w = Math.min(crop.width ?? Infinity, img.naturalWidth - crop.left)
      const h = Math.min(crop.height ?? Infinity, img.naturalHeight - crop.top)
      if (!(w > 0 && h > 0)) return fail()
      try {
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        canvas.getContext('2d')!.drawImage(img, crop.left, crop.top, w, h, 0, 0, w, h)
        canvas.toBlob((b) => {
          if (!b || !alive) return fail()
          made = URL.createObjectURL(b)
          setDone({ key, url: made })
        })
      } catch {
        fail()
      }
    }
    img.src = url
    return () => {
      alive = false
      if (made) URL.revokeObjectURL(made)
    }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!key) return url
  // tant que le recadrage n'est pas prêt, rien n'est affiché (évite de montrer l'image entière un instant)
  return done?.key === key ? done.url ?? url : undefined
}

export function MediaThumb({ media, onClick, context, small }: { media: Media; onClick: () => void; context?: string; small?: boolean }) {
  const img = isImage(media.file, media.form)
  const url = useCropped(useMediaUrl(media.file), img ? media.crop : undefined)
  return (
    <button
      type="button"
      className={`media-thumb ${media.primary ? 'primary' : ''} ${small ? 'small' : ''}`}
      onClick={onClick}
      title={[media.type, titleOf(media), context].filter(Boolean).join(' · ')}
    >
      {url && img ? (
        <img src={url} alt={titleOf(media)} loading="lazy" />
      ) : (
        <span className="media-icon">{url === null ? '⚠' : isPdf(media.file, media.form) ? '📄' : img ? '🖼' : '📎'}</span>
      )}
      {media.type && <span className="media-type">{media.type}</span>}
      {!small && (
        <span className="media-caption">
          {media.primary && <span title="Photo principale">★ </span>}
          {titleOf(media)}
          {context && <span className="media-context">{context}</span>}
        </span>
      )}
    </button>
  )
}

/** Portrait de l'en-tête : photo principale, sinon première image disponible. */
export function Portrait({ media }: { media: Media[] }) {
  const images = media.filter((m) => isImage(m.file, m.form))
  const pick = images.find((m) => m.primary) ?? images[0]
  const url = useCropped(useMediaUrl(pick?.file), pick?.crop)
  return url ? <img className="portrait" src={url} alt="" /> : null
}

// ——— Visionneuse plein écran ———

interface View {
  /** agrandissement par rapport à l'image entière ajustée à l'écran (1 = entière) */
  s: number
  x: number
  y: number
}
const FIT: View = { s: 1, x: 0, y: 0 }
const STEP = 1.5

/**
 * Zoom et déplacement de l'image dans la visionneuse : molette, pincement, double-clic, glisser, touches + − 0.
 * Le CSS ajuste l'image entière à l'écran ; l'agrandissement n'est qu'une transformation ajoutée par-dessus.
 * @param key change à chaque nouvelle image : l'affichage revient alors à l'image entière
 */
function useZoom(key: unknown) {
  const stage = useRef<HTMLDivElement | null>(null)
  const image = useRef<HTMLImageElement | null>(null)
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const [mounted, setMounted] = useState(false)
  const [view, setView] = useState(FIT)
  /** taille de l'image ajustée, rapportée à sa taille réelle (pour afficher le pourcentage) */
  const [fit, setFit] = useState(1)

  // Ces fonctions ne lisent que des références : elles restent les mêmes d'un rendu à l'autre
  const api = useMemo(() => {
    /** taille réelle de l'image, en multiple de sa taille ajustée */
    const real = () => {
      const el = image.current
      return el && el.offsetWidth && el.naturalWidth ? el.naturalWidth / el.offsetWidth : 1
    }
    // Jusqu'à 4 fois la taille réelle, pour lire une écriture fine
    const limit = (scale: number) => Math.min(Math.max(8, real() * 4), Math.max(1, scale))
    /** L'image agrandie ne peut pas être poussée hors de l'écran ; entière, elle reste centrée. */
    const clamp = (v: View): View => {
      const el = image.current
      const box = stage.current
      const scale = limit(v.s)
      if (!el || !box || scale <= 1) return FIT
      const mx = Math.max(0, (el.offsetWidth * scale - box.clientWidth) / 2)
      const my = Math.max(0, (el.offsetHeight * scale - box.clientHeight) / 2)
      return { s: scale, x: Math.min(mx, Math.max(-mx, v.x)), y: Math.min(my, Math.max(-my, v.y)) }
    }
    /** Agrandit ou réduit en gardant sous le pointeur le point visé (à défaut : le centre de l'écran). */
    const zoomAt = (factor: number, clientX?: number, clientY?: number) =>
      setView((v) => {
        const box = stage.current
        if (!box) return v
        const r = box.getBoundingClientRect()
        // position visée par rapport au centre de la scène, où l'image est centrée
        const px = clientX === undefined ? 0 : clientX - (r.left + r.width / 2)
        const py = clientY === undefined ? 0 : clientY - (r.top + r.height / 2)
        const k = limit(v.s * factor) / v.s
        return clamp({ s: v.s * k, x: px - (px - v.x) * k, y: py - (py - v.y) * k })
      })
    const move = (dx: number, dy: number) => setView((v) => clamp({ ...v, x: v.x + dx, y: v.y + dy }))
    const measure = () => setFit(1 / real())
    return { real, clamp, zoomAt, move, measure, reset: () => setView(FIT) }
  }, [])

  useEffect(() => {
    setView(FIT)
    pointers.current.clear()
  }, [key])

  useEffect(() => {
    const box = stage.current
    if (!box) return
    // Écouteur non passif : la molette agrandit l'image au lieu de faire défiler la page
    const onWheel = (e: WheelEvent) => {
      if (!image.current) return
      e.preventDefault()
      const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY
      // ctrlKey : pincement sur un pavé tactile, aux déplacements bien plus petits
      api.zoomAt(Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX, e.clientY)
    }
    const onResize = () => {
      setView(api.clamp)
      api.measure()
    }
    box.addEventListener('wheel', onWheel, { passive: false })
    window.addEventListener('resize', onResize)
    return () => {
      box.removeEventListener('wheel', onWheel)
      window.removeEventListener('resize', onResize)
    }
  }, [api, mounted])

  const handlers = {
    onPointerDown: (e: React.PointerEvent<HTMLImageElement>) => {
      e.currentTarget.setPointerCapture(e.pointerId)
      pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    },
    onPointerMove: (e: React.PointerEvent<HTMLImageElement>) => {
      const pts = pointers.current
      const prev = pts.get(e.pointerId)
      if (!prev) return
      const dx = e.clientX - prev.x
      const dy = e.clientY - prev.y
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (pts.size === 1) return api.move(dx, dy)
      if (pts.size !== 2) return
      // Pincement à deux doigts : agrandissement autour de leur milieu, qui entraîne aussi l'image
      const other = [...pts].find(([id]) => id !== e.pointerId)![1]
      const before = Math.hypot(prev.x - other.x, prev.y - other.y)
      const after = Math.hypot(e.clientX - other.x, e.clientY - other.y)
      if (before > 0) api.zoomAt(after / before, (e.clientX + other.x) / 2, (e.clientY + other.y) / 2)
      api.move(dx / 2, dy / 2)
    },
    onPointerUp: (e: React.PointerEvent) => void pointers.current.delete(e.pointerId),
    onPointerCancel: (e: React.PointerEvent) => void pointers.current.delete(e.pointerId),
    // Double-clic : taille réelle (au moins le double), puis retour à l'image entière
    onDoubleClick: (e: React.MouseEvent) => (view.s > 1 ? api.reset() : api.zoomAt(Math.max(2, api.real()), e.clientX, e.clientY)),
    onLoad: api.measure,
  }
  const stageRef = useCallback((el: HTMLDivElement | null) => {
    stage.current = el
    setMounted(!!el)
  }, [])
  return { view, fit, stageRef, image, handlers, zoomAt: api.zoomAt, reset: api.reset }
}

export function MediaViewer({ items, start, onClose, onEdit }: { items: Media[]; start: number; onClose: () => void; onEdit: (m: Media) => void }) {
  const [i, setI] = useState(start)
  const m = items[i]
  const url = useMediaUrl(m?.file)
  const zoom = useZoom(`${i}|${url}`)
  const { zoomAt, reset } = zoom

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return onClose()
      // Saisie en cours dans une fenêtre ouverte par-dessus : les touches lui reviennent
      if ((e.target as HTMLElement | null)?.closest?.('input, textarea, select')) return
      if (e.key === 'ArrowRight') setI((x) => (x + 1) % items.length)
      else if (e.key === 'ArrowLeft') setI((x) => (x - 1 + items.length) % items.length)
      else if (e.key === '+' || e.key === '=') zoomAt(STEP)
      else if (e.key === '-') zoomAt(1 / STEP)
      else if (e.key === '0') reset()
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [items.length, onClose, zoomAt, reset])

  if (!m) return null
  // Fichier local : son contenu réel décide de l'affichage (un cadre ne reçoit qu'un vrai PDF), pas l'étiquette du GEDCOM.
  // Adresse web : seule l'étiquette est connue ; une URL data: n'est jamais chargée dans un cadre.
  const type = url ? servedType(url) : undefined
  const pdf = type ? type === 'application/pdf' : !!url && /^https?:/i.test(url) && isPdf(m.file, m.form)
  const img = !pdf && (!!type?.startsWith('image/') || isImage(m.file, m.form))
  const name = baseName(m.file)
  return (
    <div className="viewer" onMouseDown={onClose}>
      <div className="viewer-stage" ref={zoom.stageRef} onMouseDown={(e) => e.stopPropagation()}>
        {url === null ? (
          <div className="viewer-missing">
            ⚠ Fichier introuvable : <code>{m.file}</code>
            <p className="muted small">Importez l’archive .zip ou .gdz contenant les médias, ou ajoutez à nouveau le fichier.</p>
          </div>
        ) : url && img ? (
          <img
            ref={zoom.image}
            src={url}
            alt={titleOf(m)}
            draggable={false}
            className={zoom.view.s > 1 ? 'zoomed' : undefined}
            style={{ transform: `translate(${zoom.view.x}px, ${zoom.view.y}px) scale(${zoom.view.s})` }}
            {...zoom.handlers}
          />
        ) : url && pdf ? (
          <iframe src={url} title={titleOf(m)} />
        ) : (
          // « download » ne vaut que pour un fichier local ; une adresse web s'ouvre dans un nouvel onglet
          <a className="btn" href={url ?? undefined} target="_blank" rel="noreferrer" download={name}>
            📎 {url && /^https?:/i.test(url) ? 'Ouvrir' : 'Télécharger'} {name}
          </a>
        )}
      </div>
      <div className="viewer-bar" onMouseDown={(e) => e.stopPropagation()}>
        {items.length > 1 && (
          <button className="iconbtn" onClick={() => setI((i - 1 + items.length) % items.length)} title="Précédent (←)">
            ‹
          </button>
        )}
        <span className="viewer-title">
          {m.primary && '★ '}
          {m.type && <span className="media-type inline">{m.type}</span>} {titleOf(m)} {items.length > 1 && <span className="muted">· {i + 1} / {items.length}</span>}
        </span>
        {items.length > 1 && (
          <button className="iconbtn" onClick={() => setI((i + 1) % items.length)} title="Suivant (→)">
            ›
          </button>
        )}
        {url && img && (
          <span className="viewer-zoom">
            <button className="iconbtn" onClick={() => zoomAt(1 / STEP)} disabled={zoom.view.s <= 1} title="Réduire (touche −)">
              −
            </button>
            <button className="viewer-zoom-level" onClick={reset} disabled={zoom.view.s <= 1} title="Pourcentage de la taille réelle — cliquer pour revoir l’image entière (touche 0)">
              {Math.round(zoom.view.s * zoom.fit * 100)} %
            </button>
            <button className="iconbtn" onClick={() => zoomAt(STEP)} title="Agrandir (touche +, molette, pincement ou double-clic)">
              +
            </button>
          </span>
        )}
        {url &&
          (canOpen(url) ? (
            <a className="btn small" href={url} target="_blank" rel="noreferrer">
              Ouvrir
            </a>
          ) : (
            // SVG, page web enregistrée, format inconnu : jamais ouvert comme une page dans l'application
            <a className="btn small" href={url} target="_blank" rel="noreferrer" download={name} title="Ce type de fichier ne s’ouvre pas dans l’application">
              Télécharger
            </a>
          ))}
        <button className="btn small edit-only" onClick={() => onEdit(m)}>
          ✎ Modifier
        </button>
        <button className="iconbtn" onClick={onClose} title="Fermer (Échap)">
          ✕
        </button>
      </div>
    </div>
  )
}

// ——— Ajout / modification ———

interface MediaDialogProps {
  owner: GNode
  media?: Media
  /** fichiers déposés directement sur la fiche */
  initialFiles?: File[]
  /** type de document proposé pour un nouvel ajout */
  defaultType?: string
  onClose: () => void
}

export function MediaDialog({ owner, media, initialFiles, defaultType, onClose }: MediaDialogProps) {
  const editor = useEditor()
  const [files, setFiles] = useState<File[]>(initialFiles ?? [])
  const [url, setUrl] = useState('')
  const [title, setTitle] = useState(media?.title ?? (initialFiles?.length === 1 ? initialFiles[0].name.replace(/\.[^.]+$/, '') : ''))
  const [primary, setPrimary] = useState(media?.primary ?? false)
  const [type, setType] = useState(media ? media.type ?? '' : defaultType ?? 'Photo')
  const [over, setOver] = useState(false)
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const preview = useMediaUrl(media?.file)
  const single = files.length + (url.trim() ? 1 : 0) <= 1

  const pick = (list: FileList | null) => {
    if (!list?.length) return
    const arr = [...list]
    setFiles(arr)
    if (arr.length === 1 && !title) setTitle(arr[0].name.replace(/\.[^.]+$/, ''))
  }

  const save = async () => {
    if (media) {
      editor.apply('Média modifié', (db) => writeMedia(db, owner, media, { title, primary, type }))
      onClose()
      return
    }
    if (!files.length && !url.trim()) return
    setBusy(true)
    try {
      // Les fichiers sont d'abord enregistrés dans le navigateur, puis référencés dans le GEDCOM
      const stored: { path: string; file: File }[] = []
      for (const f of files) {
        const path = mediaPath(f.name)
        await storeMedia(path, f)
        stored.push({ path, file: f })
      }
      const n = stored.length + (url.trim() ? 1 : 0)
      editor.apply(n > 1 ? `${n} médias ajoutés` : 'Média ajouté', (db) => {
        stored.forEach(({ path, file }, i) =>
          addMedia(db, owner, {
            file: path,
            form: formOf(file.name, file.type),
            mime: file.type,
            title: single ? title : file.name.replace(/\.[^.]+$/, ''),
            primary: primary && i === 0,
            type,
          }),
        )
        if (url.trim()) addMedia(db, owner, { file: url.trim(), form: formOf(baseName(url.trim())), title, type, primary: primary && !stored.length })
      })
      onClose()
    } catch (e) {
      editor.toast(`Impossible d’enregistrer le fichier : ${e instanceof Error ? e.message : e}`, { error: true })
      setBusy(false)
    }
  }

  const remove = () => {
    if (!media?.node) return
    editor.apply('Média retiré', (db) => removeMedia(db, owner, media.node!))
    onClose()
  }

  return (
    <Modal
      title={media ? 'Modifier le média' : 'Ajouter des photos ou documents'}
      onClose={onClose}
      onSubmit={busy ? undefined : save}
      submitLabel={media ? 'Enregistrer' : 'Ajouter'}
      wide
      danger={
        media && (
          <button type="button" className="btn danger" onClick={remove}>
            Retirer
          </button>
        )
      }
    >
      {media ? (
        <div className="media-edit-preview">
          {preview && isImage(media.file, media.form) ? <img src={preview} alt="" /> : <code>{media.file}</code>}
        </div>
      ) : (
        <>
          <div
            className={`dropzone small ${over ? 'over' : ''}`}
            onDragOver={(e) => (e.preventDefault(), setOver(true))}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              e.preventDefault()
              setOver(false)
              pick(e.dataTransfer.files)
            }}
            onClick={() => input.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={openOnKey}
          >
            {files.length ? (
              <span>
                {files.length} fichier{files.length > 1 ? 's' : ''} : {files.map((f) => f.name).join(', ')}
              </span>
            ) : (
              <span>
                📷 Glissez des photos, scans d’actes ou PDF ici, ou <u>cliquez pour choisir</u>
              </span>
            )}
            <input ref={input} type="file" multiple accept="image/*,application/pdf" hidden onChange={(e) => pick(e.target.files)} />
          </div>
          <Field label="Ou adresse web (URL) d’une image">
            <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" type="url" />
          </Field>
        </>
      )}
      <div className="grid2">
        <Field label="Type de document">
          <DocTypeSelect value={type} onChange={setType} />
        </Field>
        {single && (
          <Field label="Titre">
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="ex. Acte n°412, Portrait vers 1900" />
          </Field>
        )}
      </div>
      <label className="check">
        <input type="checkbox" checked={primary} onChange={(e) => setPrimary(e.target.checked)} />
        Photo principale (affichée comme portrait sur la fiche)
      </label>
      {!media && <p className="muted small">Les fichiers sont gardés sur cet appareil, et en ligne si l’arbre est enregistré dans votre compte. L’export .zip les emporte avec l’arbre.</p>}
    </Modal>
  )
}

// ——— Documents d'un événement (édités dans la fenêtre de l'événement) ———

export interface MediaDraft {
  key: string
  /** média existant (absent pour un nouvel ajout) */
  media?: Media
  file?: File
  title: string
  type: string
  removed?: boolean
}

let draftKey = 0
export const draftsFrom = (list: Media[]): MediaDraft[] =>
  list.map((m) => ({ key: `m${draftKey++}`, media: m, title: m.title ?? '', type: m.type ?? '' }))

/** Étape 1 (hors historique) : enregistre les nouveaux fichiers dans le navigateur. */
export async function storeDrafts(drafts: MediaDraft[]): Promise<(MediaDraft & { path?: string })[]> {
  const out: (MediaDraft & { path?: string })[] = []
  for (const d of drafts) {
    if (d.file && !d.removed) {
      const path = mediaPath(d.file.name)
      await storeMedia(path, d.file)
      out.push({ ...d, path })
    } else out.push(d)
  }
  return out
}

/** Étape 2 (dans la modification) : ajoute, modifie ou retire les médias sous l'événement. */
export function applyDrafts(db: Database, owner: GNode, drafts: (MediaDraft & { path?: string })[]) {
  for (const d of drafts) {
    if (d.media?.node) {
      // Un même OBJE peut regrouper plusieurs fichiers : le lien n'est retiré qu'une fois
      if (d.removed) {
        if (owner.children.includes(d.media.node)) removeMedia(db, owner, d.media.node)
      } else if (d.title !== (d.media.title ?? '') || d.type !== (d.media.type ?? ''))
        writeMedia(db, owner, d.media, { title: d.title, type: d.type, primary: d.media.primary })
    } else if (d.path && d.file) {
      addMedia(db, owner, { file: d.path, form: formOf(d.file.name, d.file.type), mime: d.file.type, title: d.title, type: d.type })
    }
  }
}

function DraftThumb({ draft }: { draft: MediaDraft }) {
  const stored = useMediaUrl(draft.media?.file)
  const [local, setLocal] = useState<string>()
  useEffect(() => {
    const file = draft.file
    if (!file) return
    let alive = true
    let made: string | undefined
    displayUrl(file, file.name).then(
      (u) => {
        made = u
        if (alive) setLocal(u)
        else releaseUrl(u)
      },
      () => undefined, // fichier illisible : pas d'aperçu
    )
    return () => {
      alive = false
      if (made) releaseUrl(made)
    }
  }, [draft.file])
  const url = local ?? stored
  const name = draft.file?.name ?? draft.media?.file ?? ''
  const img = draft.file ? draft.file.type.startsWith('image/') : isImage(name, draft.media?.form)
  const pdf = draft.file ? draft.file.type === 'application/pdf' : isPdf(name, draft.media?.form)
  return <span className="draft-thumb">{url && img ? <img src={url} alt="" /> : pdf ? '📄' : '📎'}</span>
}

export function EventMediaEditor({ value, onChange, defaultType }: { value: MediaDraft[]; onChange: (v: MediaDraft[]) => void; defaultType: string }) {
  const [over, setOver] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const update = (key: string, patch: Partial<MediaDraft>) => onChange(value.map((d) => (d.key === key ? { ...d, ...patch } : d)))
  const add = (list: FileList | null) => {
    if (!list?.length) return
    const added = [...list].map((f) => ({ key: `n${draftKey++}`, file: f, title: f.name.replace(/\.[^.]+$/, ''), type: defaultType }))
    onChange([...value, ...added])
  }
  return (
    <div className="event-media">
      {value.map((d) => (
        <div className={`draft-row ${d.removed ? 'removed' : ''}`} key={d.key}>
          <DraftThumb draft={d} />
          <DocTypeSelect value={d.type} onChange={(type) => update(d.key, { type })} />
          <input value={d.title} placeholder="Titre (ex. acte n°412)" onChange={(e) => update(d.key, { title: e.target.value })} disabled={d.removed} />
          {d.removed ? (
            <button type="button" className="linklike small" onClick={() => update(d.key, { removed: false })}>
              rétablir
            </button>
          ) : (
            <button
              type="button"
              className="iconbtn"
              title="Retirer ce document"
              onClick={() => (d.media ? update(d.key, { removed: true }) : onChange(value.filter((x) => x.key !== d.key)))}
            >
              ✕
            </button>
          )}
        </div>
      ))}
      <div
        className={`dropzone small ${over ? 'over' : ''}`}
        onDragOver={(e) => {
          e.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setOver(false)
          add(e.dataTransfer.files)
        }}
        onClick={() => input.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={openOnKey}
      >
        📎 Glissez le scan de l’acte, une photo ou un PDF, ou <u>cliquez pour choisir</u>
        <input ref={input} type="file" multiple accept="image/*,application/pdf" hidden onChange={(e) => add(e.target.files)} />
      </div>
    </div>
  )
}
