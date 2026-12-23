import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'

interface Props {
  /** contenu du bouton */
  button: ReactNode
  /** nom du bouton pour l'infobulle et les lecteurs d'écran */
  label: string
  buttonClass?: string
  className?: string
  menuClass?: string
  disabled?: boolean
  children: ReactNode
}

/** Bouton qui ouvre un menu. Le menu se ferme au choix d'une entrée, au clic ailleurs ou avec Échap ; flèches pour s'y déplacer. */
export function Menu({ button, label, buttonClass = 'iconbtn', className = '', menuClass = '', disabled, children }: Props) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)

  // Bouton près d'un bord de l'écran : le menu est décalé pour rester entier
  useLayoutEffect(() => {
    const el = list.current
    if (!open || !el) return
    const { left, right } = el.getBoundingClientRect()
    const shift = left < 8 ? 8 - left : Math.min(0, window.innerWidth - 8 - right)
    if (shift) el.style.transform = `translateX(${Math.round(shift)}px)`
  }, [open])

  useEffect(() => {
    if (!open) return
    const outside = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false)
    // Écouteur en capture : Échap ferme le menu sans atteindre les autres raccourcis de la page
    const onKey = (e: KeyboardEvent) => {
      const items = [...(box.current?.querySelectorAll<HTMLElement>('.account-menu a, .account-menu button:not(:disabled)') ?? [])]
      if (e.key === 'Escape') {
        setOpen(false)
        trigger.current?.focus()
      } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && items.length) {
        const i = items.indexOf(document.activeElement as HTMLElement)
        items[(i + (e.key === 'ArrowDown' ? 1 : i < 0 ? 0 : -1) + items.length) % items.length].focus()
      } else return
      e.preventDefault()
      e.stopPropagation()
    }
    document.addEventListener('pointerdown', outside)
    window.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointerdown', outside)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  return (
    <div className={`menu ${className}`} ref={box}>
      <button ref={trigger} type="button" className={buttonClass} onClick={() => setOpen(!open)} title={label} aria-label={label} aria-haspopup="true" aria-expanded={open} disabled={disabled}>
        {button}
      </button>
      {open && (
        <div ref={list} className={`account-menu ${menuClass}`} onClick={(e) => (e.target as Element).closest('a, button') && setOpen(false)}>
          {children}
        </div>
      )}
    </div>
  )
}
