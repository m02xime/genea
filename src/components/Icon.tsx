// Icônes au trait, dessinées en SVG : même rendu sur tous les systèmes (les emojis varient) et couleur du texte.

const PATHS = {
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14M16 16l4.5 4.5',
  undo: 'M8 5 4 9l4 4M4 9h10a6 6 0 0 1 0 12h-3',
  redo: 'm16 5 4 4-4 4M20 9H10a6 6 0 0 0 0 12h3',
  plus: 'M12 5v14M5 12h14',
  download: 'M12 4v11M7.5 11 12 15.5 16.5 11M5 20h14',
  palette: 'M12 3a9 9 0 1 0 0 18c1.4 0 2-1 1.600-2.200C13 17 14 16 15.500 16H18a3 3 0 0 0 3-3c0-5.600-4-10-9-10M7.500 11h.01M10 7.200h.01M14.500 7.200h.01',
  help: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M9.500 9.300a2.600 2.600 0 1 1 3.700 2.400c-.8.400-1.200.9-1.200 1.800M12 16.700h.01',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  close: 'M6 6l12 12M18 6 6 18',
  edit: 'M4 20l1-4.500L16 4.500a2.100 2.100 0 0 1 3 0l.5.500a2.100 2.100 0 0 1 0 3L8.500 19zM14.500 6l3.500 3.500',
  trash: 'M4 7h16M9 7V4.500h6V7M6.500 7l.8 13h9.400l.8-13M10 11v5.500M14 11v5.500',
  up: 'M12 20v-8M12 12H6V6M12 12h6V6M4 4h4v2H4zM16 4h4v2h-4zM10 20h4',
  down: 'M12 4v8M12 12H6v6M12 12h6v6M4 18h4v2H4zM16 18h4v2h-4zM10 4h4',
  link: 'M8.500 8a3 3 0 1 0 0 6M15.500 10a3 3 0 1 1 0 6M8.500 8c4 0 3 8 7 8',
  print: 'M7 9V4h10v5M7 17H4.500V9h15v8H17M7 14h10v6H7z',
  home: 'M4 11 12 4l8 7M6 9.500V20h4.500v-5.500h3V20H18V9.500',
  person: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8M4.500 20.500c.8-4 3.700-6 7.500-6s6.700 2 7.500 6',
  check: 'm5 12.500 4.500 4.500L19 7.500',
} as const

export type IconName = keyof typeof PATHS

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={name === 'more' ? 3 : 1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  )
}
