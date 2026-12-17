// Apparence choisie par l'utilisateur : mode clair/sombre, palette de couleurs, fond d'écran.
// Tout est enregistré dans les préférences de l'appareil (localStorage).

import { getPref, setPref } from './storage'

export type Mode = 'auto' | 'light' | 'dark'

type Vars = Partial<Record<'--bg' | '--panel' | '--panel-2' | '--line' | '--accent' | '--accent-soft', string>>

export interface Palette {
  id: string
  name: string
  /** couleurs des pastilles du sélecteur : fond, accent */
  swatch: [string, string]
  light: Vars
  dark: Vars
}

/** La première palette reprend les couleurs d'origine (définies dans styles.css). */
export const PALETTES: Palette[] = [
  { id: 'foret', name: 'Forêt', swatch: ['#f6f3ee', '#2f6f5e'], light: {}, dark: {} },
  {
    id: 'ocean',
    name: 'Océan',
    swatch: ['#f2f5f8', '#1f5f8b'],
    light: { '--bg': '#f2f5f8', '--panel': '#ffffff', '--panel-2': '#f7f9fb', '--line': '#dbe3ea', '--accent': '#1f5f8b', '--accent-soft': '#e1edf6' },
    dark: { '--bg': '#141a20', '--panel': '#1d252d', '--panel-2': '#182027', '--line': '#2e3a45', '--accent': '#6fb3e0', '--accent-soft': '#1b3242' },
  },
  {
    id: 'bordeaux',
    name: 'Bordeaux',
    swatch: ['#f7f1f0', '#8a2c3b'],
    light: { '--bg': '#f7f1f0', '--panel': '#ffffff', '--panel-2': '#fbf7f6', '--line': '#e8dad7', '--accent': '#8a2c3b', '--accent-soft': '#f4e2e5' },
    dark: { '--bg': '#1b1617', '--panel': '#251e20', '--panel-2': '#201a1b', '--line': '#3a2f31', '--accent': '#e08a98', '--accent-soft': '#3d2428' },
  },
  {
    id: 'lavande',
    name: 'Lavande',
    swatch: ['#f5f3f9', '#5b4a9e'],
    light: { '--bg': '#f5f3f9', '--panel': '#ffffff', '--panel-2': '#f9f8fc', '--line': '#e2ddef', '--accent': '#5b4a9e', '--accent-soft': '#e9e5f6' },
    dark: { '--bg': '#17161d', '--panel': '#211f29', '--panel-2': '#1c1a23', '--line': '#35323f', '--accent': '#a99be6', '--accent-soft': '#2c2747' },
  },
  {
    id: 'parchemin',
    name: 'Parchemin',
    swatch: ['#f4ead6', '#8a5a1c'],
    light: { '--bg': '#f4ead6', '--panel': '#fffaf0', '--panel-2': '#f9f1e1', '--line': '#e2d3b5', '--accent': '#8a5a1c', '--accent-soft': '#f1e2c6' },
    dark: { '--bg': '#1c1812', '--panel': '#27211a', '--panel-2': '#211c16', '--line': '#3d3427', '--accent': '#e0b070', '--accent-soft': '#3b2e1c' },
  },
  {
    id: 'ardoise',
    name: 'Ardoise',
    swatch: ['#f3f4f6', '#3d4a5c'],
    light: { '--bg': '#f3f4f6', '--panel': '#ffffff', '--panel-2': '#f8f9fa', '--line': '#dfe2e6', '--accent': '#3d4a5c', '--accent-soft': '#e4e8ee' },
    dark: { '--bg': '#121416', '--panel': '#1c1f23', '--panel-2': '#17191c', '--line': '#2f3338', '--accent': '#a7b4c6', '--accent-soft': '#2a3038' },
  },
]

export interface Backdrop {
  id: string
  name: string
  /** image CSS (peut utiliser les couleurs du thème) */
  image: string
  size?: string
}

/** Fonds prédéfinis, dessinés en CSS : ils suivent les couleurs de la palette. */
export const BACKDROPS: Backdrop[] = [
  { id: 'aucun', name: 'Uni', image: 'none' },
  {
    id: 'aurore',
    name: 'Aurore',
    image:
      'radial-gradient(circle at 12% 8%, color-mix(in srgb, var(--accent) 22%, transparent), transparent 45%),' +
      'radial-gradient(circle at 88% 92%, color-mix(in srgb, var(--female) 16%, transparent), transparent 50%),' +
      'radial-gradient(circle at 90% 10%, color-mix(in srgb, var(--male) 12%, transparent), transparent 40%)',
    size: 'cover',
  },
  {
    id: 'cahier',
    name: 'Cahier',
    image: 'repeating-linear-gradient(0deg, transparent 0 27px, color-mix(in srgb, var(--line) 70%, transparent) 27px 28px)',
    size: 'auto',
  },
  {
    id: 'points',
    name: 'Points',
    image: 'radial-gradient(color-mix(in srgb, var(--muted) 35%, transparent) 1px, transparent 1.6px)',
    size: '22px 22px',
  },
  {
    id: 'losanges',
    name: 'Losanges',
    image:
      'linear-gradient(135deg, color-mix(in srgb, var(--accent) 7%, transparent) 25%, transparent 25%),' +
      'linear-gradient(225deg, color-mix(in srgb, var(--accent) 7%, transparent) 25%, transparent 25%),' +
      'linear-gradient(45deg, color-mix(in srgb, var(--accent) 7%, transparent) 25%, transparent 25%),' +
      'linear-gradient(315deg, color-mix(in srgb, var(--accent) 7%, transparent) 25%, transparent 25%)',
    size: '36px 36px',
  },
]

export interface Appearance {
  mode: Mode
  palette: string
  /** id d'un fond prédéfini, ou « image » pour l'image personnelle */
  backdrop: string
  /** voile de la couleur de fond posé sur l'image (0 à 90 %), pour garder le texte lisible */
  veil: number
  /** date du dernier changement (ms), pour savoir quel appareil a la version la plus récente */
  updatedAt: number
  /** identifiant de l'image personnelle (change à chaque nouvelle image) */
  imageId?: string
}

const IMAGE_KEY = 'bgImage'

export function loadAppearance(): Appearance {
  const mode = getPref('theme')
  const veil = Number(getPref('veil'))
  return {
    mode: mode === 'light' || mode === 'dark' ? mode : 'auto',
    palette: PALETTES.some((p) => p.id === getPref('palette')) ? getPref('palette')! : PALETTES[0].id,
    backdrop: getPref('backdrop') ?? 'aucun',
    veil: Number.isFinite(veil) && getPref('veil') !== null ? Math.min(90, Math.max(0, veil)) : 45,
    updatedAt: Number(getPref('appearanceAt')) || 0,
    imageId: getPref('bgImageId') ?? undefined,
  }
}

/** Deux apparences identiques (hors date) : rien à enregistrer ni à envoyer. */
export const sameAppearance = (a: Appearance, b: Appearance) =>
  a.mode === b.mode && a.palette === b.palette && a.backdrop === b.backdrop && a.veil === b.veil && (a.imageId ?? '') === (b.imageId ?? '')

export function saveAppearance(a: Appearance) {
  setPref('theme', a.mode)
  setPref('palette', a.palette === PALETTES[0].id ? null : a.palette)
  setPref('backdrop', a.backdrop === 'aucun' ? null : a.backdrop)
  setPref('veil', String(a.veil))
  setPref('appearanceAt', a.updatedAt ? String(a.updatedAt) : null)
  setPref('bgImageId', a.imageId ?? null)
}

export const customImage = () => getPref(IMAGE_KEY)

export function isDarkMode(mode: Mode) {
  return mode === 'dark' || (mode === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches)
}

const VAR_NAMES = ['--bg', '--panel', '--panel-2', '--line', '--accent', '--accent-soft'] as const

/** Applique l'apparence à la page (variables CSS sur <html>, fond sur <body>). */
export function applyAppearance(a: Appearance) {
  const root = document.documentElement
  root.dataset.theme = a.mode === 'auto' ? '' : a.mode
  const pal = PALETTES.find((p) => p.id === a.palette) ?? PALETTES[0]
  const vars = isDarkMode(a.mode) ? pal.dark : pal.light
  for (const name of VAR_NAMES) {
    if (vars[name]) root.style.setProperty(name, vars[name]!)
    else root.style.removeProperty(name)
  }

  const body = document.body.style
  const img = a.backdrop === 'image' ? customImage() : null
  if (img) {
    // Voile uni de la couleur de fond au-dessus de la photo
    const v = `color-mix(in srgb, var(--bg) ${a.veil}%, transparent)`
    body.backgroundImage = `linear-gradient(${v}, ${v}), url("${img}")`
    body.backgroundSize = 'cover'
    body.backgroundPosition = 'center'
    body.backgroundAttachment = 'fixed'
    root.dataset.backdrop = 'image'
  } else {
    const b = BACKDROPS.find((x) => x.id === a.backdrop) ?? BACKDROPS[0]
    body.backgroundImage = b.image === 'none' ? '' : b.image
    body.backgroundSize = b.size ?? ''
    body.backgroundPosition = ''
    body.backgroundAttachment = b.image === 'none' ? '' : 'fixed'
    if (b.image === 'none') delete root.dataset.backdrop
    else root.dataset.backdrop = b.id
  }
}

/**
 * Réduit une image choisie par l'utilisateur (1920 px de large au plus, JPEG)
 * pour qu'elle tienne dans les préférences de l'appareil, puis l'enregistre.
 */
export async function setCustomImage(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('Ce fichier n’est pas une image.')
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image()
      i.onload = () => resolve(i)
      i.onerror = () => reject(new Error('Image illisible.'))
      i.src = url
    })
    const scale = Math.min(1, 1920 / img.naturalWidth, 1200 / img.naturalHeight)
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(img.naturalWidth * scale)
    canvas.height = Math.round(img.naturalHeight * scale)
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
    let data = ''
    for (const q of [0.82, 0.7, 0.55]) {
      data = canvas.toDataURL('image/jpeg', q)
      if (data.length < 1_500_000) break
    }
    storeImage(data)
    return newImageId()
  } finally {
    URL.revokeObjectURL(url)
  }
}

export const removeCustomImage = () => setPref(IMAGE_KEY, null)

const newImageId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

/** Enregistre l'image (data URL JPEG) sur l'appareil. */
export function storeImage(data: string) {
  try {
    localStorage.setItem('genea.' + IMAGE_KEY, data)
  } catch {
    throw new Error('Image trop lourde pour être enregistrée sur cet appareil.')
  }
}
