// Clé phonétique d'un nom français : « Dupont » et « Dupond », « Lefèvre » et « Lefebvre », « Haynaut » et « Hénault »
// donnent la même clé. Sert à proposer des orthographes voisines, jamais à remplacer la recherche exacte.

import { normalize } from './model'

const RULES: [RegExp, string][] = [
  [/[^a-z]/g, ''],
  [/ph/g, 'f'],
  [/sch|sh|ch/g, '9'],
  [/h/g, ''],
  [/ebvr/g, 'evr'],
  [/eaux?|aulx?|ault|aud$|aux?/g, 'o'],
  [/oeu|eu/g, 'e'],
  [/ou/g, 'u'],
  [/o[iy]/g, 'wa'],
  [/y/g, 'i'],
  [/(ai|ei)n(?![aeiou])|[iu]n(?![aeioun])|im(?=[bp])/g, '1'],
  [/ien(?![aeioun])/g, 'i1'],
  [/[ae]n(?![aeioun])|[ae]m(?=[bp])/g, '2'],
  [/on(?![aeioun])|om(?=[bp])/g, '3'],
  [/ai|ei|(et|ez|er)$/g, 'e'],
  [/gu(?=[ei])/g, 'g'],
  [/g(?=[ei])/g, 'j'],
  [/c(?=[ei])/g, 's'],
  [/qu|q|ck|c/g, 'k'],
  [/z/g, 's'],
  [/w/g, 'v'],
  [/x/g, 's'],
  [/(.)\1+/g, '$1'],
  [/[tdspe]+$/g, ''],
  [/(.)\1+/g, '$1'],
]

export function phoneticKey(word: string): string {
  let s = normalize(word.replace(/ç/gi, 'ss'))
  for (const [re, to] of RULES) s = s.replace(re, to)
  return s
}
