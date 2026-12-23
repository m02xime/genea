import { useEffect, useRef, useState } from 'react'
import {
  BACKDROPS,
  PALETTES,
  applyAppearance,
  customImage,
  isDarkMode,
  removeCustomImage,
  setCustomImage,
  storeImage,
  type Appearance,
  type Mode,
} from '../theme'
import { Modal } from './forms'

const MODES: [Mode, string][] = [
  ['auto', '🌓 Automatique'],
  ['light', '☀️ Clair'],
  ['dark', '🌙 Sombre'],
]

/** Fenêtre « Apparence » : les choix s'appliquent en direct ; « Annuler » revient à l'état d'avant. */
export function ThemeDialog({
  value,
  signedIn,
  onSave,
  onClose,
}: {
  value: Appearance
  signedIn: boolean
  onSave: (a: Appearance) => void
  onClose: () => void
}) {
  const [draft, setDraft] = useState(value)
  const [image, setImage] = useState(customImage)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const file = useRef<HTMLInputElement>(null)
  const set = (patch: Partial<Appearance>) => setDraft((d) => ({ ...d, ...patch }))

  useEffect(() => applyAppearance(draft), [draft, image])

  // Image d'avant l'ouverture, remise en place si l'on annule
  const initialImage = useRef(customImage())
  const cancel = () => {
    if (customImage() !== initialImage.current) {
      if (initialImage.current) storeImage(initialImage.current)
      else removeCustomImage()
    }
    applyAppearance(value)
    onClose()
  }

  const pick = async (f?: File) => {
    if (!f) return
    setBusy(true)
    setError(undefined)
    try {
      const imageId = await setCustomImage(f)
      setImage(customImage())
      set({ backdrop: 'image', imageId })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
      if (file.current) file.current.value = ''
    }
  }

  const dark = isDarkMode(draft.mode)

  return (
    <Modal title="Apparence" onClose={cancel} onSubmit={() => onSave(draft)} submitLabel="Appliquer" wide guard={false}>
      <section className="appearance">
        <h3>Mode</h3>
        <div className="seg">
          {MODES.map(([m, label]) => (
            <button type="button" key={m} className={draft.mode === m ? 'on' : ''} onClick={() => set({ mode: m })}>
              {label}
            </button>
          ))}
        </div>

        <h3>Couleurs</h3>
        <div className="theme-grid">
          {PALETTES.map((p) => {
            const bg = (dark ? p.dark['--bg'] : p.light['--bg']) ?? (dark ? '#17191b' : p.swatch[0])
            const accent = (dark ? p.dark['--accent'] : p.light['--accent']) ?? (dark ? '#6cc3a6' : p.swatch[1])
            return (
              <button
                type="button"
                key={p.id}
                className={`theme-card ${draft.palette === p.id ? 'on' : ''}`}
                onClick={() => set({ palette: p.id })}
                aria-pressed={draft.palette === p.id}
              >
                <span className="theme-swatch" style={{ background: bg }}>
                  <i style={{ background: accent }} />
                  <i style={{ background: accent, opacity: 0.45 }} />
                </span>
                {p.name}
              </button>
            )
          })}
        </div>

        <h3>Fond</h3>
        <div className="theme-grid">
          {BACKDROPS.map((b) => (
            <button
              type="button"
              key={b.id}
              className={`theme-card ${draft.backdrop === b.id ? 'on' : ''}`}
              onClick={() => set({ backdrop: b.id })}
              aria-pressed={draft.backdrop === b.id}
            >
              <span className="theme-swatch" style={{ backgroundColor: 'var(--bg)', backgroundImage: b.image === 'none' ? undefined : b.image, backgroundSize: b.size === 'cover' ? '100% 100%' : b.size }} />
              {b.name}
            </button>
          ))}
          <button
            type="button"
            className={`theme-card ${draft.backdrop === 'image' ? 'on' : ''}`}
            onClick={() => (image ? set({ backdrop: 'image' }) : file.current?.click())}
            aria-pressed={draft.backdrop === 'image'}
            disabled={busy}
          >
            <span className="theme-swatch theme-photo" style={image ? { backgroundImage: `url("${image}")` } : undefined}>
              {!image && '＋'}
            </span>
            {busy ? 'Chargement…' : 'Mon image'}
          </button>
        </div>
        <input ref={file} type="file" accept="image/*" hidden onChange={(e) => pick(e.target.files?.[0])} />

        {image && (
          <div className="theme-image-tools">
            <button type="button" className="btn small" onClick={() => file.current?.click()} disabled={busy}>
              Changer d’image…
            </button>
            <button
              type="button"
              className="linklike small"
              onClick={() => {
                removeCustomImage()
                setImage(null)
                set(draft.backdrop === 'image' ? { backdrop: 'aucun', imageId: undefined } : { imageId: undefined })
              }}
            >
              Retirer l’image
            </button>
          </div>
        )}
        {draft.backdrop === 'image' && image && (
          <label className="theme-veil">
            Voile pour la lisibilité : {draft.veil} %
            <input type="range" min={0} max={90} step={5} value={draft.veil} onChange={(e) => set({ veil: Number(e.target.value) })} />
          </label>
        )}
        {error && <p className="error small">{error}</p>}
        <p className="muted small">
          {signedIn
            ? 'L’apparence est enregistrée dans votre compte : vous la retrouvez sur tous vos appareils (image comprise, réduite avant envoi).'
            : 'L’apparence est enregistrée sur cet appareil. Connectez-vous pour la retrouver sur tous vos appareils.'}
        </p>
      </section>
    </Modal>
  )
}
