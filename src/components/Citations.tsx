import type { Citation, Media } from '../gedcom/model'
import { href } from '../router'
import { Notes } from './common'
import { MediaThumb } from './MediaUI'

/** Fiabilité d'une citation (QUAY, de 0 à 3). */
const QUALITY = ['peu fiable', 'fiabilité incertaine', 'preuve indirecte', 'preuve directe']

/**
 * Citations de sources : page, transcription, mais aussi date de l'acte, fiabilité, notes
 * et documents joints à la citation (le scan de l'acte est souvent rattaché ici, surtout en GEDCOM 7).
 */
export function Citations({ list, onMedia }: { list: Citation[]; onMedia?: (m: Media) => void }) {
  if (!list.length) return null
  return (
    <ul className="citations">
      {list.map((c, i) => {
        const title = c.title ?? c.sourceId
        const details = [c.event && `concerne : ${c.event.toLowerCase()}`, c.date && `daté : ${c.date.text}`, c.quality && QUALITY[Number(c.quality)]].filter(Boolean)
        return (
          <li key={i}>
            <span className="cite-icon">📜</span>
            {/* Sans fiche de source (texte libre, ou SOUR @VOID@ en GEDCOM 7) : la référence elle-même sert d'intitulé */}
            {c.sourceId ? <a href={href('sources', c.sourceId)}>{title}</a> : <span>{title ?? c.page ?? 'Source'}</span>}
            {c.page && title && <span className="muted"> — {c.page}</span>}
            {details.length > 0 && <span className="muted cite-details"> · {details.join(' · ')}</span>}
            {c.text && <blockquote>{c.text}</blockquote>}
            <Notes list={c.notes} />
            {c.media.length > 0 && (
              <div className="tl-media">
                {c.media.map((m, k) => (
                  <MediaThumb key={k} media={m} small onClick={() => onMedia?.(m)} />
                ))}
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}
